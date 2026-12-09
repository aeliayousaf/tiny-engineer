# Start the Tiny Engineer live debug dashboard (localhost:8766)
# and open it in a borderless window (no browser chrome).
param(
  [switch]$NoBrowser,
  [switch]$Browser  # open default browser instead of borderless window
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

# Reuse an already-running hub; otherwise (re)start one.
$running = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -and ($_.CommandLine -match 'debug-hub[\\/]server\.mjs') }

if (-not $running -or -not (Test-DebugHubUp)) {
  if ($running) {
    $running | ForEach-Object {
      try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
    }
    Start-Sleep -Milliseconds 300
  }
  Start-Process -FilePath "node.exe" -ArgumentList $hub -WindowStyle Hidden | Out-Null
  $deadline = (Get-Date).AddSeconds(8)
  do {
    Start-Sleep -Milliseconds 250
    if (Test-DebugHubUp) { break }
  } while ((Get-Date) -lt $deadline)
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
  Start-Process -FilePath "powershell.exe" -ArgumentList @(
    "-STA",
    "-NoProfile",
    "-ExecutionPolicy", "Bypass",
    "-File", $openWin,
    "-Url", $url
  ) -WindowStyle Normal | Out-Null
} else {
  Start-Process $url | Out-Null
}
