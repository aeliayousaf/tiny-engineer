# Launch global-ptt (system-wide F8 / "Hey Jarvis" wake word).
param(
  [ValidateSet("F8", "CtrlShiftSpace")]
  [string]$Hotkey = "F8",

  [switch]$NoEyes,

  [string]$AudioDevice = "",

  [string]$VideoDevice = "",

  [switch]$NoWakeWord,

  [string]$WakeWord = "Hey Jarvis",

  # Kept for callers; console is hidden by default and restored from the tray.
  [switch]$Minimized,

  # Show the PowerShell console instead of hiding it.
  [switch]$ShowConsole,

  # Kill any existing global-ptt and start a fresh one (picks up script edits).
  [switch]$Restart
)

$script = Join-Path $PSScriptRoot "global-ptt.ps1"
if (-not (Test-Path -LiteralPath $script)) {
  throw "global-ptt.ps1 not found"
}

function Get-GlobalPttProcs {
  Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object {
      $_.CommandLine -and
      ($_.CommandLine -match '(?i)[\\/ ]global-ptt\.ps1(\s|$|")') -and
      ($_.CommandLine -notmatch '(?i)start-global-ptt|watch-robot-ptt')
    }
}

# Single instance: if already running, do nothing (unless -Restart).
$existing = @(Get-GlobalPttProcs)
if ($existing.Count -gt 0 -and -not $Restart) {
  Write-Host "Global PTT already running (PID $(($existing | Select-Object -First 1).ProcessId))."
  Write-Host "Use -Restart to reload the script."
  exit 0
}
if ($Restart -and $existing.Count -gt 0) {
  foreach ($p in $existing) {
    Write-Host "Stopping PID $($p.ProcessId)"
    Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
  }
  Start-Sleep -Milliseconds 800
}

$argList = @(
  "-NoProfile",
  "-ExecutionPolicy", "Bypass",
  "-File", $script,
  "-Hotkey", $Hotkey,
  "-WakeWord", $WakeWord
)
if ($NoEyes) { $argList += "-NoEyes" }
if ($NoWakeWord) { $argList += "-NoWakeWord" }
if ($ShowConsole) { $argList += "-ShowConsole" }
if ($AudioDevice) { $argList += @("-AudioDevice", $AudioDevice) }
if ($VideoDevice) { $argList += @("-VideoDevice", $VideoDevice) }

# Hidden launch — global-ptt hides the console and exposes Show/Hide on the tray icon.
$style = if ($ShowConsole) { "Normal" } else { "Hidden" }
Start-Process -FilePath "powershell.exe" -ArgumentList $argList -WindowStyle $style | Out-Null
$hint = if ($Hotkey -eq "CtrlShiftSpace") { "Ctrl+Shift+Space" } else { "F8" }
if ($NoWakeWord) {
  Write-Host "Global PTT started. Press $hint to talk, press again to send."
} else {
  Write-Host "Global PTT started. Say '$WakeWord' — or press $hint — then talk."
}
Write-Host "Tray icon (notification area) → Show window / Hide window / Quit."
Write-Host "Laptop: try Fn+$hint if needed, or -Hotkey CtrlShiftSpace."
