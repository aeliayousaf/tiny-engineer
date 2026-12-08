# Speak text through the Tiny Engineer robot speaker (Windows).
# Uses OpenAI TTS → ffmpeg → POST /play.
# Usage: speak.ps1 "Hello human" [talking|typing|reading|thinking|waiting|none]
#
# Env / %APPDATA%\tiny-engineer\env:
#   OPENAI_API_KEY          (required)
#   OPENAI_TTS_MODEL        (default tts-1 — fastest; use gpt-4o-mini-tts for style)
#   OPENAI_TTS_VOICE        (default fable — cartoon-y)
#   OPENAI_TTS_SPEED        (default 1.0 — normal pace; latency opts are separate)
#   OPENAI_TTS_INSTRUCTIONS (optional style prompt for gpt-4o-mini-tts)
param(
  [Parameter(Mandatory = $true, Position = 0)]
  [string]$Text,

  [Parameter(Position = 1)]
  [string]$Animation = "talking"
)

$ErrorActionPreference = "Stop"
$allowed = @("talking", "typing", "reading", "thinking", "waiting", "none")
if ($allowed -notcontains $Animation) {
  [Console]::Error.WriteLine("animation must be one of: $($allowed -join ', ')")
  exit 1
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

function Resolve-EnvValue([string]$Name, [string]$Fallback = "") {
  $direct = [Environment]::GetEnvironmentVariable($Name)
  if (-not [string]::IsNullOrWhiteSpace($direct)) { return $direct }
  $map = Read-UserEnvFile
  if ($map.ContainsKey($Name) -and $map[$Name]) { return $map[$Name] }
  return $Fallback
}

function Resolve-RobotUrl {
  $u = Resolve-EnvValue "TINY_ENGINEER_URL" "http://tiny-engineer.local"
  return $u.TrimEnd("/")
}

function Resolve-RobotToken {
  $t = Resolve-EnvValue "TINY_ENGINEER_TOKEN" ""
  if ([string]::IsNullOrWhiteSpace($t)) { return $null }
  return $t
}

function Resolve-Ffmpeg {
  $fromPath = Get-Command ffmpeg.exe -ErrorAction SilentlyContinue
  if ($null -ne $fromPath) { return $fromPath.Source }

  $packages = Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Packages"
  if (Test-Path -LiteralPath $packages) {
    $found = Get-ChildItem -LiteralPath $packages -Directory -Filter "Gyan.FFmpeg*" -ErrorAction SilentlyContinue |
      ForEach-Object {
        Get-ChildItem -LiteralPath $_.FullName -Recurse -Filter ffmpeg.exe -ErrorAction SilentlyContinue
      } |
      Select-Object -First 1
    if ($null -ne $found) { return $found.FullName }
  }
  throw "ffmpeg not found. Install with: winget install Gyan.FFmpeg"
}

$rawWav = $null
$clipWav = $null
$bodyJson = $null
try {
  $apiKey = Resolve-EnvValue "OPENAI_API_KEY" ""
  if ([string]::IsNullOrWhiteSpace($apiKey)) {
    throw "OPENAI_API_KEY missing. Set it in the environment or %APPDATA%\tiny-engineer\env"
  }

  # tts-1 is much faster to first audio than gpt-4o-mini-tts (style instructions).
  $ttsModel = Resolve-EnvValue "OPENAI_TTS_MODEL" "tts-1"
  $ttsVoice = Resolve-EnvValue "OPENAI_TTS_VOICE" "fable"
  $ttsSpeedRaw = Resolve-EnvValue "OPENAI_TTS_SPEED" "1.0"
  $ttsInstructions = Resolve-EnvValue "OPENAI_TTS_INSTRUCTIONS" (
    "Speak like a playful cartoon character: bright, bouncy, slightly exaggerated, friendly, and a little silly — like a fun animated sidekick, not a newsreader."
  )
  $robotUrl = Resolve-RobotUrl
  $token = Resolve-RobotToken
  $ffmpeg = Resolve-Ffmpeg

  $speakText = [string]$Text
  if ($speakText.Length -gt 4096) {
    $speakText = $speakText.Substring(0, 4096)
  }

  $tmpId = [guid]::NewGuid().ToString("N")
  $rawWav = Join-Path $env:TEMP "te-speak-$tmpId-raw.wav"
  $clipWav = Join-Path $env:TEMP "te-speak-$tmpId-clip.wav"
  $bodyJson = Join-Path $env:TEMP "te-speak-$tmpId-body.json"

  $payload = @{
    model = $ttsModel
    voice = $ttsVoice
    input = $speakText
    response_format = "wav"
  }
  # Style prompts are supported on gpt-4o-mini-tts (ignored/rejected on tts-1).
  if ($ttsModel -like "gpt-4o-mini-tts*" -and -not [string]::IsNullOrWhiteSpace($ttsInstructions)) {
    $payload.instructions = $ttsInstructions
  }
  # Optional pace override (default 1.0 = normal). Do not use this for latency.
  if ($ttsModel -match '^tts-1') {
    $spd = 1.0
    $parsed = 0.0
    if ([double]::TryParse($ttsSpeedRaw, [ref]$parsed)) { $spd = $parsed }
    if ($spd -lt 0.85) { $spd = 0.85 }
    if ($spd -gt 1.35) { $spd = 1.35 }
    if ([math]::Abs($spd - 1.0) -gt 0.01) { $payload.speed = $spd }
  }
  # No BOM — curl would send it as part of the JSON body.
  $json = $payload | ConvertTo-Json -Compress -Depth 5
  [System.IO.File]::WriteAllText(
    $bodyJson,
    $json,
    [System.Text.UTF8Encoding]::new($false)
  )

  $ttsArgs = @(
    "--silent", "--show-error",
    "--connect-timeout", "15",
    "--max-time", "120",
    "-X", "POST",
    "https://api.openai.com/v1/audio/speech",
    "-H", "Authorization: Bearer $apiKey",
    "-H", "Content-Type: application/json",
    "--data-binary", "@$bodyJson",
    "-o", $rawWav,
    "-w", "%{http_code}"
  )
  $ttsStatus = & curl.exe @ttsArgs
  if ($LASTEXITCODE -ne 0) {
    throw "OpenAI TTS request failed (curl exit $LASTEXITCODE)"
  }
  if ($ttsStatus -notmatch '^2\d\d$') {
    $errBody = ""
    if (Test-Path -LiteralPath $rawWav) {
      $errBody = (Get-Content -LiteralPath $rawWav -Raw -ErrorAction SilentlyContinue)
    }
    throw "OpenAI TTS HTTP $ttsStatus$(if ($errBody) { ": $errBody" })"
  }
  if (-not (Test-Path -LiteralPath $rawWav) -or (Get-Item -LiteralPath $rawWav).Length -lt 64) {
    throw "OpenAI TTS returned empty audio"
  }

  # Fast resample for the robot (16-bit mono @ 22050).
  & $ffmpeg -y -hide_banner -loglevel error -threads 1 `
    -i $rawWav -ar 22050 -ac 1 -c:a pcm_s16le $clipWav
  if ($LASTEXITCODE -ne 0) { throw "ffmpeg conversion failed (exit $LASTEXITCODE)" }
  if (-not (Test-Path -LiteralPath $clipWav)) { throw "ffmpeg did not write $clipWav" }

  # Typing owns click WAV playback; speaking through /play/typing clashes and breaks up.
  if ($Animation -eq "typing") { $Animation = "talking" }

  $playUrl = "$robotUrl/play/$Animation"
  $curlArgs = @(
    "--silent", "--show-error",
    "--connect-timeout", "5",
    "--max-time", "120",
    "-X", "POST",
    "-H", "Content-Type: audio/wav",
    "--data-binary", "@$clipWav",
    "-w", "`n%{http_code}"
  )
  if ($token) {
    $curlArgs += @("-H", "Authorization: Bearer $token")
  }
  $curlArgs += $playUrl

  $reply = & curl.exe @curlArgs
  if ($LASTEXITCODE -ne 0) { throw "robot unreachable at $playUrl" }

  $lines = @($reply)
  $status = $lines[-1]
  $body = if ($lines.Count -gt 1) { ($lines[0..($lines.Count - 2)] -join "`n") } else { "" }

  if ($status -notmatch '^2\d\d$') {
    [Console]::Error.WriteLine($body)
    exit 1
  }

  Write-Output $body
  exit 0
}
catch {
  $msg = [string]$_
  if ($_.Exception -and $_.Exception.Message) { $msg = $_.Exception.Message }
  [Console]::Error.WriteLine($msg)
  exit 1
}
finally {
  if ($rawWav) { Remove-Item -LiteralPath $rawWav -Force -ErrorAction SilentlyContinue }
  if ($clipWav) { Remove-Item -LiteralPath $clipWav -Force -ErrorAction SilentlyContinue }
  if ($bodyJson) { Remove-Item -LiteralPath $bodyJson -Force -ErrorAction SilentlyContinue }
}
