# Start the Tiny Engineer live debug dashboard (localhost:8766)
# and open it in a borderless window (no browser chrome).
param(
  [switch]$NoBrowser,
  [switch]$Browser,  # open default browser instead of borderless window
  [switch]$Restart   # kill and relaunch even if the hub is already up
)

$ErrorActionPreference = "Stop"
$hub = Join-Path (Split-Path -Parent $PSScriptRoot) "brain\debug-hub\server.mjs"
$openWin = Join-Path $PSScriptRoot "open-debug-window.ps1"
if (-not (Test-Path -LiteralPath $hub)) {
  throw "debug-hub server not found: $hub"
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "node.exe required"
}

function Test-DebugHubUp {
  try {
    $code = & curl.exe -s -o NUL -w "%{http_code}" --connect-timeout 1 --max-time 2 "http://127.0.0.1:8766/"
    return ($code -match '^2\d\d$')
  } catch {
    return $false
  }
}

# Stale hubs (started before a code update) miss new routes.
function Test-DebugHubCurrent {
  try {
    $talk = & curl.exe -s -o NUL -w "%{http_code}" --connect-timeout 1 --max-time 2 "http://127.0.0.1:8766/talk-mode"
    if ($talk -ne "200") { return $false }
    $tts = & curl.exe -s -o NUL -w "%{http_code}" --connect-timeout 1 --max-time 2 "http://127.0.0.1:8766/tts-provider"
    if ($tts -ne "200") { return $false }
    $dance = & curl.exe -s -o NUL -w "%{http_code}" --connect-timeout 1 --max-time 2 "http://127.0.0.1:8766/music-dance"
    if ($dance -ne "200") { return $false }
    # Gemini Live / overlay / actions routes.
    foreach ($route in @("voice-mode", "actions", "overlay", "live-status")) {
      $code = & curl.exe -s -o NUL -w "%{http_code}" --connect-timeout 1 --max-time 2 "http://127.0.0.1:8766/$route"
      if ($code -ne "200") { return $false }
    }
    # Yellow Listening glow: POST /mic-live.
    $mic = & curl.exe -s -o NUL -w "%{http_code}" --connect-timeout 1 --max-time 2 `
      -X POST "http://127.0.0.1:8766/mic-live" -H "Content-Type: application/json" -d '{"on":false}'
    if ($mic -ne "200") { return $false }
    # Live TTS speaker picker (liveSpeaker on /voice-mode).
    $vm = & curl.exe -s --connect-timeout 1 --max-time 2 "http://127.0.0.1:8766/voice-mode"
    if ("$vm" -notmatch '"liveSpeaker"') { return $false }
    # New: POST /eyes-frame exists (200/400). Old hubs answer 405.
    $eyes = & curl.exe -s -o NUL -w "%{http_code}" --connect-timeout 1 --max-time 2 `
      -X POST "http://127.0.0.1:8766/eyes-frame" -H "Content-Type: image/jpeg" -d "x"
    if (-not ($eyes -eq "400" -or $eyes -eq "200")) { return $false }
    # New: GET /camera desired-state for voice "turn on my camera".
    $cam = & curl.exe -s -o NUL -w "%{http_code}" --connect-timeout 1 --max-time 2 `
      "http://127.0.0.1:8766/camera"
    if ($cam -ne "200") { return $false }
    # New: /system-stats includes SMBIOS board I/O (boardPorts).
    $stats = & curl.exe -s --connect-timeout 1 --max-time 2 `
      "http://127.0.0.1:8766/system-stats" 2>$null
    if (-not $stats -or $stats -notmatch '"boardPorts"') { return $false }
    return $true
  } catch {
    return $false
  }
}

function Get-DebugWindowProcesses {
  Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object {
      $_.CommandLine -and
      ($_.CommandLine -match '(?i)[\\/ ]open-debug-window\.ps1(\s|$|")')
    }
}

function Restart-DebugWindow([string]$DashboardUrl) {
  # Must fully kill the old STA host — a second launch only raises the stale window
  # (mutex) and never loads the camera poll bridge.
  Get-DebugWindowProcesses | ForEach-Object {
    try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
  }
  Start-Sleep -Milliseconds 900
  if (-not (Test-Path -LiteralPath $openWin)) { return }
  Start-Process -FilePath "powershell.exe" -ArgumentList @(
    "-STA",
    "-NoProfile",
    "-ExecutionPolicy", "Bypass",
    "-WindowStyle", "Hidden",
    "-File", $openWin,
    "-Url", $DashboardUrl
  ) -WindowStyle Hidden | Out-Null
}

function Get-DebugHubProcesses {
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and ($_.CommandLine -match 'debug-hub[\\/]server\.mjs') }
}

function Stop-DebugHub {
  Get-DebugHubProcesses | ForEach-Object {
    try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
  }
  # Fallback: anything still bound to the hub port (stale / unmatched cmdline).
  try {
    Get-NetTCPConnection -LocalPort 8766 -State Listen -ErrorAction SilentlyContinue |
      Select-Object -ExpandProperty OwningProcess -Unique |
      ForEach-Object {
        try { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue } catch {}
      }
  } catch {}
  Start-Sleep -Milliseconds 400
}

function Start-DebugHub {
  Start-Process -FilePath "node.exe" -ArgumentList $hub -WindowStyle Hidden | Out-Null
  $deadline = (Get-Date).AddSeconds(8)
  do {
    Start-Sleep -Milliseconds 250
    if (Test-DebugHubUp) { break }
  } while ((Get-Date) -lt $deadline)
}

# Reuse a current hub; restart when missing, forced, or stale (old routes).
$running = @(Get-DebugHubProcesses)
$up = Test-DebugHubUp
$current = if ($up) { Test-DebugHubCurrent } else { $false }

if ($Restart -or -not $running -or -not $up -or -not $current) {
  if ($running) { Stop-DebugHub }
  Start-DebugHub
}

$url = "http://127.0.0.1:8766"
Write-Host "Debug dashboard: $url"
Write-Host "Keep this running alongside global-ptt to see live stages."

if ($NoBrowser) { exit 0 }

if ($Browser) {
  Start-Process $url | Out-Null
  exit 0
}

if (Test-Path -LiteralPath $openWin) {
  if ($Restart) {
    Restart-DebugWindow $url
  } else {
    Start-Process -FilePath "powershell.exe" -ArgumentList @(
      "-STA",
      "-NoProfile",
      "-ExecutionPolicy", "Bypass",
      "-WindowStyle", "Hidden",
      "-File", $openWin,
      "-Url", $url
    ) -WindowStyle Hidden | Out-Null
  }
} else {
  Start-Process $url | Out-Null
}
