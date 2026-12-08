# Play a WAV clip on the Tiny Engineer speaker (22050 Hz mono s16le).
# Usage: play-wav.ps1 <path-to.wav> [talking|thinking|reading|waiting|none]
param(
  [Parameter(Mandatory = $true, Position = 0)]
  [string]$WavPath,

  [Parameter(Position = 1)]
  [string]$Animation = "thinking"
)

$ErrorActionPreference = "Stop"
$allowed = @("talking", "typing", "reading", "thinking", "waiting", "none")
if ($allowed -notcontains $Animation) {
  [Console]::Error.WriteLine("animation must be one of: $($allowed -join ', ')")
  exit 1
}
if ($Animation -eq "typing") { $Animation = "thinking" }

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

function Resolve-RobotToken {
  if ($env:TINY_ENGINEER_TOKEN) { return $env:TINY_ENGINEER_TOKEN }
  $map = Read-UserEnvFile
  if ($map.ContainsKey("TINY_ENGINEER_TOKEN") -and $map["TINY_ENGINEER_TOKEN"]) {
    return $map["TINY_ENGINEER_TOKEN"]
  }
  return $null
}

if (-not (Test-Path -LiteralPath $WavPath)) {
  [Console]::Error.WriteLine("WAV not found: $WavPath")
  exit 1
}

$robotUrl = Resolve-RobotUrl
$token = Resolve-RobotToken
$playUrl = "$robotUrl/play/$Animation"
$curlArgs = @(
  "--silent", "--show-error",
  "--connect-timeout", "5",
  "--max-time", "60",
  "-X", "POST",
  "-H", "Content-Type: audio/wav",
  "--data-binary", "@$WavPath",
  "-w", "`n%{http_code}"
)
if ($token) {
  $curlArgs += @("-H", "Authorization: Bearer $token")
}
$curlArgs += $playUrl

$reply = & curl.exe @curlArgs
if ($LASTEXITCODE -ne 0) {
  [Console]::Error.WriteLine("robot unreachable at $playUrl")
  exit 1
}

$lines = @($reply)
$status = $lines[-1]
$body = if ($lines.Count -gt 1) { ($lines[0..($lines.Count - 2)] -join "`n") } else { "" }
if ($status -notmatch '^2\d\d$') {
  [Console]::Error.WriteLine($body)
  exit 1
}
Write-Output $body
exit 0
