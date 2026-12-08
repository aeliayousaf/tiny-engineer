# Listen to Tiny Engineer Extension-port mic (PTT), STT, speak ack.
# Usage: listen.ps1
# Hold the robot PTT button, speak, release. Transcript prints; robot speaks a short ack.
# Time/day questions ("what time is it?", "what day is it?") answer from the PC clock.
# Requires: Node.js (for tiny-engineer record), Windows Speech Recognition.
$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Speech | Out-Null

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$speakScript = Join-Path $scriptDir "speak.ps1"
$brainJs = Join-Path (Split-Path -Parent $scriptDir) "brain\chat.mjs"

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

function Resolve-CliEntry {
  $candidates = @(
    (Join-Path $env:USERPROFILE "My-Apps\TinyEngineer\tiny-engineer\packages\tiny-engineer-cli\bin\tiny-engineer.js"),
    "e:\My-Apps\TinyEngineer\tiny-engineer\packages\tiny-engineer-cli\bin\tiny-engineer.js",
    (Join-Path $PSScriptRoot "..\..\..\..\My-Apps\TinyEngineer\tiny-engineer\packages\tiny-engineer-cli\bin\tiny-engineer.js")
  )
  foreach ($c in $candidates) {
    if ($c -and (Test-Path -LiteralPath $c)) { return (Resolve-Path -LiteralPath $c).Path }
  }
  $fromCmd = Get-Command tiny-engineer -ErrorAction SilentlyContinue
  if ($null -ne $fromCmd) { return $fromCmd.Source }
  throw "tiny-engineer CLI not found. Expected packages/tiny-engineer-cli next to the firmware clone."
}

function Enable-RobotMic([string]$RobotUrl, [string]$Token) {
  $curlArgs = @(
    "--silent", "--show-error",
    "--connect-timeout", "5",
    "--max-time", "15",
    "-X", "POST",
    "-H", "Content-Type: application/json",
    "-d", '{"mic":true,"mic_data_pin":6,"mic_ptt_pin":7}',
    "$RobotUrl/settings"
  )
  if ($Token) {
    $curlArgs = @(
      "--silent", "--show-error",
      "--connect-timeout", "5",
      "--max-time", "15",
      "-X", "POST",
      "-H", "Content-Type: application/json",
      "-H", "Authorization: Bearer $Token",
      "-d", '{"mic":true,"mic_data_pin":6,"mic_ptt_pin":7}',
      "$RobotUrl/settings"
    )
  }
  $body = & curl.exe @curlArgs
  if ($LASTEXITCODE -ne 0) { throw "POST /settings failed (curl exit $LASTEXITCODE)" }
  if ($body -notmatch '"ok"\s*:\s*true') {
    throw "POST /settings failed: $body"
  }
  if ($body -notmatch '"mic"\s*:\s*true') {
    Write-Warning "settings reply did not confirm mic:true — check Extensions UI"
  }
}

function Invoke-LocalStt([string]$WavPath) {
  $engine = $null
  try {
    $engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine
    try {
      $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
    }
    catch {
      Write-Warning "DictationGrammar unavailable. Enable Windows Speech Recognition / speech pack."
      throw
    }
    $engine.SetInputToWaveFile($WavPath)
    $result = $engine.Recognize()
    if ($null -eq $result) { return $null }
    $text = $result.Text
    if ([string]::IsNullOrWhiteSpace($text)) { return $null }
    return $text.Trim()
  }
  catch {
    Write-Warning ("STT error: " + $_.Exception.Message)
    return $null
  }
  finally {
    if ($null -ne $engine) {
      try { $engine.SetInputToNull() } catch {}
      $engine.Dispose()
    }
  }
}

function Resolve-OpenAiKey {
  if ($env:OPENAI_API_KEY) { return $env:OPENAI_API_KEY }
  $map = Read-UserEnvFile
  if ($map.ContainsKey("OPENAI_API_KEY") -and $map["OPENAI_API_KEY"]) {
    return [string]$map["OPENAI_API_KEY"]
  }
  return $null
}

function Test-BrainAvailable {
  if (-not (Test-Path -LiteralPath $brainJs)) { return $false }
  if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) { return $false }
  return -not [string]::IsNullOrWhiteSpace((Resolve-OpenAiKey))
}

function Invoke-SpeakAck([string]$Text) {
  if (-not (Test-Path -LiteralPath $speakScript)) {
    Write-Warning "speak.ps1 not found at $speakScript"
    return
  }
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $speakScript $Text "talking"
}

function Invoke-BrainReply([string]$Transcript) {
  $key = Resolve-OpenAiKey
  if ($key) { $env:OPENAI_API_KEY = $key }
  & node.exe $brainJs $Transcript
  return $LASTEXITCODE
}

function Add-BossSometimes([string]$Text) {
  if ((Get-Random -Minimum 1 -Maximum 101) -le 10) {
    if ($Text -match '[.!?]\s*$') {
      return ($Text -replace '([.!?])\s*$', ', Boss$1')
    }
    return "$Text, Boss."
  }
  if ($Text -match '[.!?]\s*$') { return $Text }
  return "$Text."
}

# PC clock answers for common time/day asks. Returns $null when not a match.
function Resolve-ClockReply([string]$Transcript) {
  $t = $Transcript.ToLowerInvariant()
  $t = $t -replace "[^\p{L}\p{Nd}\s']", " "
  $t = ($t -replace "\s+", " ").Trim()
  if ([string]::IsNullOrWhiteSpace($t)) { return $null }

  $asksTime =
    ($t -match '\bwhat(''s|s| is)?\s+the\s+time\b') -or
    ($t -match '\bwhat\s+time\b') -or
    ($t -match '\btime\s+is\s+it\b') -or
    ($t -match '\btell\s+me\s+the\s+time\b') -or
    ($t -match '\bcurrent\s+time\b')

  $asksDay =
    ($t -match '\bwhat(''s|s| is)?\s+the\s+day\b') -or
    ($t -match '\bwhat\s+day\b') -or
    ($t -match '\bday\s+(of\s+the\s+week\s+)?is\s+it\b') -or
    ($t -match '\btell\s+me\s+the\s+day\b') -or
    ($t -match '\bwhat\s+weekday\b')

  if (-not $asksTime -and -not $asksDay) { return $null }

  $now = Get-Date
  if ($asksTime -and $asksDay) {
    $day = $now.ToString("dddd")
    $clock = $now.ToString("h:mm tt")
    return (Add-BossSometimes "It's $day, $clock")
  }
  if ($asksTime) {
    $clock = $now.ToString("h:mm tt")
    return (Add-BossSometimes "It's $clock")
  }
  $day = $now.ToString("dddd")
  return (Add-BossSometimes "It's $day")
}

function Invoke-RecordOnce([string]$CliJs, [string]$RobotUrl, [string]$WavPath) {
  $prevUrl = $env:TINY_ENGINEER_URL
  $prevTransport = $env:TINY_ENGINEER_TRANSPORT
  try {
    $env:TINY_ENGINEER_URL = $RobotUrl
    $env:TINY_ENGINEER_TRANSPORT = "http"
    $nodeArgs = @(
      $CliJs,
      "record",
      $WavPath,
      "--once",
      "--transport", "http",
      "--url", $RobotUrl
    )
    & node.exe @nodeArgs
    return $LASTEXITCODE
  }
  finally {
    if ($null -eq $prevUrl) { Remove-Item Env:TINY_ENGINEER_URL -ErrorAction SilentlyContinue }
    else { $env:TINY_ENGINEER_URL = $prevUrl }
    if ($null -eq $prevTransport) { Remove-Item Env:TINY_ENGINEER_TRANSPORT -ErrorAction SilentlyContinue }
    else { $env:TINY_ENGINEER_TRANSPORT = $prevTransport }
  }
}

$robotUrl = Resolve-RobotUrl
$token = Resolve-RobotToken
$cliJs = Resolve-CliEntry

if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) {
  throw "node.exe not found. Install Node.js 18+."
}

$brainOn = Test-BrainAvailable
Write-Host "Tiny Engineer listen bridge"
Write-Host "  robot: $robotUrl"
Write-Host "  cli:   $cliJs"
Write-Host ("  brain: " + $(if ($brainOn) { "ChatGPT on" } else { "off (set OPENAI_API_KEY for replies)" }))
Write-Host "Hold the robot PTT button, speak, release. Ctrl+C to stop."
Write-Host ""

try {
  Enable-RobotMic -RobotUrl $robotUrl -Token $token
  Write-Host "mic enabled (data GP6, PTT GP7)"
}
catch {
  Write-Warning $_.Exception.Message
  Write-Warning "Enable mic in the robot Extensions UI if capture stays silent."
}

Write-Host ""

while ($true) {
  $tmpId = [guid]::NewGuid().ToString("N")
  $wav = Join-Path $env:TEMP "te-listen-$tmpId.wav"
  Write-Host ("[" + (Get-Date -Format "HH:mm:ss") + "] waiting for PTT hold…")
  try {
    $code = Invoke-RecordOnce -CliJs $cliJs -RobotUrl $robotUrl -WavPath $wav
    if ($code -ne 0) {
      Write-Warning "record exited $code — retrying in 2s"
      Start-Sleep -Seconds 2
      continue
    }
    if (-not (Test-Path -LiteralPath $wav)) {
      Write-Host "  (no WAV written — empty hold?)"
      continue
    }
    $info = Get-Item -LiteralPath $wav
    # WAV header 44 bytes; ~100 ms at 22050 mono s16le ≈ 4410 bytes + 44
    if ($info.Length -lt 2000) {
      Write-Host "  (too short, ignored)"
      continue
    }
    Write-Host ("[" + (Get-Date -Format "HH:mm:ss") + "] captured $($info.Length) bytes")
    $transcript = Invoke-LocalStt -WavPath $wav
    if ([string]::IsNullOrWhiteSpace($transcript)) {
      Write-Host "  STT: (empty)"
      $miss = if ((Get-Random -Minimum 1 -Maximum 101) -le 10) {
        "I didn't catch that, Boss."
      } else {
        "I didn't catch that."
      }
      Invoke-SpeakAck $miss
    }
    else {
      Write-Host "  STT: $transcript"
      $clockReply = Resolve-ClockReply $transcript
      if ($clockReply) {
        Write-Host "  reply: $clockReply"
        Invoke-SpeakAck $clockReply
      }
      elseif ($brainOn) {
        Write-Host "  brain: thinking…"
        $code = Invoke-BrainReply $transcript
        if ($code -ne 0) {
          Write-Warning "brain exited $code — falling back to echo ack"
          Invoke-SpeakAck "I heard: $transcript"
        }
      }
      else {
        $ack = if ((Get-Random -Minimum 1 -Maximum 101) -le 10) {
          "I heard you, Boss: $transcript"
        } else {
          "I heard: $transcript"
        }
        if ($ack.Length -gt 160) { $ack = $ack.Substring(0, 157) + "..." }
        Invoke-SpeakAck $ack
      }
    }
  }
  finally {
    Remove-Item -LiteralPath $wav -Force -ErrorAction SilentlyContinue
  }
}
