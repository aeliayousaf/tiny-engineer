# Wait until Tiny Engineer is reachable, then start global-ptt minimized.
# Designed to run at Windows logon (see install-global-ptt-autostart.ps1).
param(
  [ValidateSet("F8", "CtrlShiftSpace")]
  [string]$Hotkey = "F8",

  # Default: ChatGPT + webcam eyes (see-ui parity). Pass -NoEyes to skip vision.
  [switch]$NoEyes,

  [string]$AudioDevice = "",

  [string]$VideoDevice = "",

  [switch]$NoWakeWord,

  [string]$WakeWord = "Hey Jarvis",

  [int]$PollSeconds = 8,

  # If the robot stays unreachable this long after PTT was started, stop PTT.
  [int]$StopAfterOfflineSeconds = 120
)

$ErrorActionPreference = "Continue"
$scriptDir = $PSScriptRoot
$startScript = Join-Path $scriptDir "start-global-ptt.ps1"
$mutexName = "Local\TinyEngineerWatchRobotPtt"

$created = $false
$mutex = New-Object System.Threading.Mutex($true, $mutexName, [ref]$created)
if (-not $created) {
  # Another watcher already running.
  exit 0
}

function Read-UserEnvFile {
  $map = @{}
  $envFile = Join-Path $env:APPDATA "tiny-engineer\env"
  if (-not (Test-Path -LiteralPath $envFile)) { return $map }
  foreach ($line in Get-Content -LiteralPath $envFile) {
    if ($line -match '^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$') {
      $map[$Matches[1]] = $Matches[2].Trim().Trim('"')
    }
  }
  return $map
}

function Resolve-RobotUrl {
  if ($env:TINY_ENGINEER_URL) { return $env:TINY_ENGINEER_URL.TrimEnd("/") }
  $map = Read-UserEnvFile
  if ($map.ContainsKey("TINY_ENGINEER_URL") -and $map["TINY_ENGINEER_URL"]) {
    return $map["TINY_ENGINEER_URL"].TrimEnd("/")
  }
  return "http://tiny-engineer.local"
}

function Test-RobotLive([string]$Url) {
  try {
    $code = & curl.exe -s -o NUL -w "%{http_code}" --connect-timeout 2 --max-time 4 "$Url/health"
    if ($code -match '^2\d\d$') { return $true }
  } catch {}
  try {
    $code = & curl.exe -s -o NUL -w "%{http_code}" --connect-timeout 2 --max-time 4 "$Url/anim"
    if ($code -match '^2\d\d$') { return $true }
  } catch {}
  return $false
}

function Write-WatchLog([string]$Message) {
  try {
    $dir = Join-Path $env:APPDATA "tiny-engineer"
    if (-not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    $line = "{0:yyyy-MM-dd HH:mm:ss} {1}" -f (Get-Date), $Message
    Add-Content -LiteralPath (Join-Path $dir "ptt-watch.log") -Value $line -Encoding utf8
  } catch {}
}

function Get-GlobalPttProcesses {
  # Match only global-ptt.ps1 — not start-global-ptt.ps1 / watch-robot-ptt.ps1.
  Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object {
      $_.CommandLine -and
      ($_.CommandLine -match '(?i)[\\/ ]global-ptt\.ps1(\s|$|")') -and
      ($_.CommandLine -notmatch '(?i)start-global-ptt|watch-robot-ptt')
    }
}

function Start-DebugDashboardWindow {
  $dash = Join-Path $scriptDir "start-debug-dashboard.ps1"
  if (-not (Test-Path -LiteralPath $dash)) {
    Write-WatchLog "debug dashboard script missing: $dash"
    return
  }
  Write-WatchLog "starting borderless debug dashboard"
  Start-Process -FilePath "powershell.exe" -ArgumentList @(
    "-NoProfile",
    "-ExecutionPolicy", "Bypass",
    "-WindowStyle", "Hidden",
    "-File", $dash
  ) -WindowStyle Hidden | Out-Null
}

function Start-GlobalPttMinimized {
  if (-not (Test-Path -LiteralPath $startScript)) {
    Write-WatchLog "start script missing: $startScript"
    return
  }
  $argLine = "-NoProfile -ExecutionPolicy Bypass -File `"$startScript`" -Hotkey $Hotkey -WakeWord `"$WakeWord`" -Minimized"
  if ($NoEyes) { $argLine += " -NoEyes" }
  if ($NoWakeWord) { $argLine += " -NoWakeWord" }
  if ($AudioDevice) { $argLine += " -AudioDevice `"$AudioDevice`"" }
  if ($VideoDevice) { $argLine += " -VideoDevice `"$VideoDevice`"" }
  Write-WatchLog "starting PTT: $argLine"
  Start-Process -FilePath "powershell.exe" -ArgumentList $argLine -WindowStyle Hidden | Out-Null
  Start-DebugDashboardWindow
}

function Stop-GlobalPtt {
  Get-GlobalPttProcesses | ForEach-Object {
    try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
  }
}

$robotUrl = Resolve-RobotUrl
$offlineSince = $null
Write-WatchLog "watcher started; robotUrl=$robotUrl hotkey=$Hotkey eyes=$(-not $NoEyes)"

# Bring up the debug hub + borderless window at logon (does not need the robot).
Start-DebugDashboardWindow

try {
  while ($true) {
    $live = Test-RobotLive $robotUrl
    $running = @(Get-GlobalPttProcesses)

    if ($live) {
      $offlineSince = $null
      if ($running.Count -eq 0) {
        Write-WatchLog "robot live; launching minimized PTT"
        Start-GlobalPttMinimized
        Start-Sleep -Seconds 2
      }
    } else {
      if ($null -eq $offlineSince) {
        $offlineSince = Get-Date
        Write-WatchLog "robot offline"
      }
      $offlineFor = ((Get-Date) - $offlineSince).TotalSeconds
      if ($running.Count -gt 0 -and $offlineFor -ge $StopAfterOfflineSeconds) {
        Write-WatchLog "robot offline ${offlineFor}s; stopping PTT"
        Stop-GlobalPtt
      }
    }

    Start-Sleep -Seconds ([Math]::Max(3, $PollSeconds))
  }
} finally {
  try { $mutex.ReleaseMutex() } catch {}
  $mutex.Dispose()
}
