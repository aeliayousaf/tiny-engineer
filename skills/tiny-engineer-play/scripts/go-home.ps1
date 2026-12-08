# Daily quitting-time announcement for Tiny Engineer.
# Registered as a Windows Scheduled Task (default 17:00 local).
$ErrorActionPreference = "Continue"

$speak = Join-Path $PSScriptRoot "speak.ps1"
if (-not (Test-Path -LiteralPath $speak)) {
  exit 1
}

# Soft attention pose, then the line.
try {
  $envFile = Join-Path $env:APPDATA "tiny-engineer\env"
  $url = $env:TINY_ENGINEER_URL
  if (-not $url -and (Test-Path -LiteralPath $envFile)) {
    foreach ($line in Get-Content -LiteralPath $envFile) {
      if ($line -match '^\s*TINY_ENGINEER_URL\s*=\s*(.*)\s*$') {
        $url = $Matches[1].Trim().Trim('"')
        break
      }
    }
  }
  if (-not $url) { $url = "http://tiny-engineer.local" }
  $url = $url.TrimEnd("/")
  & curl.exe -s --connect-timeout 2 --max-time 5 -X POST `
    "$url/anim?name=talking" -H "Content-Type: application/json" -d "{}" | Out-Null
}
catch {}

& $speak "Okay, time to go home. Log off." talking
exit $LASTEXITCODE
