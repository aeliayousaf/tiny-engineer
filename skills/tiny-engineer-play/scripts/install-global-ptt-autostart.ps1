# Install / uninstall logon autostart for robot-aware global PTT.
# Usage:
#   install-global-ptt-autostart.ps1
#   install-global-ptt-autostart.ps1 -Hotkey CtrlShiftSpace
#   install-global-ptt-autostart.ps1 -Uninstall
param(
  [ValidateSet("F8", "CtrlShiftSpace")]
  [string]$Hotkey = "F8",

  # Default includes webcam eyes. Pass -NoEyes for voice-only.
  [switch]$NoEyes,

  [switch]$NoWakeWord,

  [string]$WakeWord = "Hey Jarvis",

  [switch]$Uninstall
)

$ErrorActionPreference = "Stop"
$watch = Join-Path $PSScriptRoot "watch-robot-ptt.ps1"
if (-not (Test-Path -LiteralPath $watch)) {
  throw "watch-robot-ptt.ps1 not found"
}

$startup = [Environment]::GetFolderPath("Startup")
$lnkPath = Join-Path $startup "TinyEngineer-GlobalPTT.lnk"

if ($Uninstall) {
  if (Test-Path -LiteralPath $lnkPath) {
    Remove-Item -LiteralPath $lnkPath -Force
    Write-Host "Removed autostart: $lnkPath"
  } else {
    Write-Host "No autostart shortcut found."
  }
  exit 0
}

$argParts = @(
  "-NoProfile",
  "-ExecutionPolicy Bypass",
  "-WindowStyle Hidden",
  "-File `"$watch`"",
  "-Hotkey $Hotkey",
  "-WakeWord `"$WakeWord`""
)
if ($NoEyes) { $argParts += "-NoEyes" }
if ($NoWakeWord) { $argParts += "-NoWakeWord" }
$arguments = $argParts -join " "

$w = New-Object -ComObject WScript.Shell
$sc = $w.CreateShortcut($lnkPath)
$sc.TargetPath = (Join-Path $env:WINDIR "System32\WindowsPowerShell\v1.0\powershell.exe")
$sc.Arguments = $arguments
$sc.WorkingDirectory = $PSScriptRoot
$sc.WindowStyle = 7  # minimized
$sc.Description = "Tiny Engineer global PTT — starts when the robot is online"
$sc.Save()

Write-Host "Installed autostart: $lnkPath"
Write-Host "At logon, a watcher starts the borderless debug dashboard, waits for the robot, then starts global PTT minimized."
Write-Host "Hotkey: $Hotkey · wake: $(if ($NoWakeWord) { 'off' } else { $WakeWord }) · eyes: $(if ($NoEyes) { 'off' } else { 'on (ChatGPT vision)' })"
Write-Host "Uninstall: install-global-ptt-autostart.ps1 -Uninstall"

# Restart watcher so new flags apply without re-login.
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and ($_.CommandLine -match 'watch-robot-ptt\.ps1|global-ptt\.ps1|start-global-ptt') } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 500

$watchArgs = @(
  "-NoProfile",
  "-ExecutionPolicy", "Bypass",
  "-WindowStyle", "Hidden",
  "-File", $watch,
  "-Hotkey", $Hotkey,
  "-WakeWord", $WakeWord
)
if ($NoEyes) { $watchArgs += "-NoEyes" }
if ($NoWakeWord) { $watchArgs += "-NoWakeWord" }
Start-Process -FilePath "powershell.exe" -ArgumentList $watchArgs -WindowStyle Hidden | Out-Null
Write-Host "Watcher restarted (hidden)."
