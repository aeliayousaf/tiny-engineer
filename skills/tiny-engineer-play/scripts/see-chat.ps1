# Talk to Tiny Engineer with PC mic (Space PTT) + webcam eyes + ChatGPT brain.
# Usage:
#   see-chat.ps1
#   see-chat.ps1 -VideoDevice "USB Camera" -AudioDevice "Microphone"
# Hold Space to talk; release to send. Esc / Ctrl+C to quit.
param(
  [string]$VideoDevice = "",
  [string]$AudioDevice = ""
)

$ErrorActionPreference = "Stop"
$scriptDir = $PSScriptRoot
$brainDir = Join-Path (Split-Path -Parent $scriptDir) "brain"
$chatJs = Join-Path $brainDir "chat.mjs"
$transcribeJs = Join-Path $brainDir "transcribe.mjs"
$speakScript = Join-Path $scriptDir "speak.ps1"
$captureScript = Join-Path $scriptDir "capture-frame.ps1"
$recordScript = Join-Path $scriptDir "record-ptt.ps1"

. "$scriptDir\dshow-devices.ps1"
Add-Type -AssemblyName System.Speech | Out-Null

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class TeSeeKb {
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
}
"@ -ErrorAction SilentlyContinue | Out-Null

function Test-KeyDown([int]$Vk) {
  return (([TeSeeKb]::GetAsyncKeyState($Vk) -band 0x8000) -ne 0)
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

function Ensure-OpenAiKey {
  if ($env:OPENAI_API_KEY) { return }
  $map = Read-UserEnvFile
  if ($map.ContainsKey("OPENAI_API_KEY") -and $map["OPENAI_API_KEY"]) {
    $env:OPENAI_API_KEY = $map["OPENAI_API_KEY"]
    return
  }
  throw "OPENAI_API_KEY not set. Add it to %APPDATA%\tiny-engineer\env"
}

function Invoke-WhisperStt([string]$WavPath) {
  if (-not (Test-Path -LiteralPath $transcribeJs)) { return $null }
  $errFile = Join-Path $env:TEMP ("te-whisper-err-{0}.txt" -f [guid]::NewGuid().ToString("n"))
  $outFile = Join-Path $env:TEMP ("te-whisper-out-{0}.txt" -f [guid]::NewGuid().ToString("n"))
  try {
    $p = Start-Process -FilePath "node.exe" `
      -ArgumentList @($transcribeJs, $WavPath) `
      -NoNewWindow -Wait -PassThru `
      -RedirectStandardOutput $outFile `
      -RedirectStandardError $errFile
    if ($p.ExitCode -ne 0) {
      $err = ""
      if (Test-Path -LiteralPath $errFile) {
        $err = (Get-Content -LiteralPath $errFile -Raw).Trim()
      }
      if ($err) { Write-Warning "Whisper STT: $err" }
      return $null
    }
    if (-not (Test-Path -LiteralPath $outFile)) { return $null }
    $text = (Get-Content -LiteralPath $outFile -Raw).Trim()
    if ([string]::IsNullOrWhiteSpace($text)) { return $null }
    return $text
  } finally {
    Remove-Item -LiteralPath $errFile, $outFile -Force -ErrorAction SilentlyContinue
  }
}

function Invoke-LocalStt([string]$WavPath) {
  $engine = $null
  try {
    $engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine
    try {
      $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
    } catch {
      Write-Warning "DictationGrammar unavailable. Enable Windows Speech Recognition / speech pack."
      return $null
    }
    $engine.SetInputToWaveFile($WavPath)
    $result = $engine.Recognize()
    if ($null -eq $result) { return $null }
    $text = $result.Text
    if ([string]::IsNullOrWhiteSpace($text)) { return $null }
    return $text.Trim()
  } catch {
    Write-Warning ("STT error: " + $_.Exception.Message)
    return $null
  } finally {
    if ($null -ne $engine) {
      try { $engine.SetInputToNull() } catch {}
      $engine.Dispose()
    }
  }
}

function Invoke-BestStt([string]$WavPath) {
  $whisper = Invoke-WhisperStt -WavPath $WavPath
  if (-not [string]::IsNullOrWhiteSpace($whisper)) { return $whisper }
  Write-Warning "Falling back to Windows dictation (less accurate)."
  return (Invoke-LocalStt -WavPath $WavPath)
}

function Invoke-Speak([string]$Text) {
  if (-not (Test-Path -LiteralPath $speakScript)) {
    Write-Warning "speak.ps1 missing"
    return
  }
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $speakScript $Text "talking"
}

if (-not (Test-Path -LiteralPath $chatJs)) { throw "brain chat.mjs not found at $chatJs" }
if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) {
  throw "node.exe not found. Install Node.js 18+."
}
Assert-Ffmpeg | Out-Null
Ensure-OpenAiKey
$fileEnv = Read-UserEnvFile
if (-not $env:OPENAI_MODEL -and $fileEnv.ContainsKey("OPENAI_MODEL") -and $fileEnv["OPENAI_MODEL"]) {
  $env:OPENAI_MODEL = $fileEnv["OPENAI_MODEL"]
}
if (-not $AudioDevice) {
  if ($env:TINY_ENGINEER_AUDIO_DEVICE) {
    $AudioDevice = $env:TINY_ENGINEER_AUDIO_DEVICE
  } elseif ($fileEnv.ContainsKey("TINY_ENGINEER_AUDIO_DEVICE") -and $fileEnv["TINY_ENGINEER_AUDIO_DEVICE"]) {
    $AudioDevice = $fileEnv["TINY_ENGINEER_AUDIO_DEVICE"]
  }
}
if (-not $VideoDevice) {
  if ($env:TINY_ENGINEER_VIDEO_DEVICE) {
    $VideoDevice = $env:TINY_ENGINEER_VIDEO_DEVICE
  } elseif ($fileEnv.ContainsKey("TINY_ENGINEER_VIDEO_DEVICE") -and $fileEnv["TINY_ENGINEER_VIDEO_DEVICE"]) {
    $VideoDevice = $fileEnv["TINY_ENGINEER_VIDEO_DEVICE"]
  }
}

$videoName = Resolve-DshowVideoDevice -Preferred $VideoDevice
$audioName = Resolve-DshowAudioDevice -Preferred $AudioDevice
$modelLabel = if ($env:OPENAI_MODEL) { $env:OPENAI_MODEL } else { "gpt-4o-mini" }

Write-Host "Tiny Engineer see-chat (PC mic + webcam eyes)"
Write-Host "  model:  $modelLabel"
Write-Host "  stt:    OpenAI Whisper (Windows dictation fallback)"
Write-Host "  camera: $videoName"
Write-Host "  mic:    $audioName"
Write-Host "Hold Space to talk. Esc or Ctrl+C to quit."
Write-Host ""

$VK_ESCAPE = 0x1B

while ($true) {
  if (Test-KeyDown $VK_ESCAPE) {
    Write-Host "Bye."
    break
  }

  $wav = $null
  $jpg = $null
  try {
    if ($AudioDevice) {
      $wavOut = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $recordScript -Device $AudioDevice
    } else {
      $wavOut = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $recordScript
    }
    $code = $LASTEXITCODE
    if ($code -eq 2) {
      Write-Host "Bye."
      break
    }
    if ($code -ne 0) {
      Write-Warning "record-ptt exited $code"
      Start-Sleep -Milliseconds 400
      continue
    }
    $wav = ($wavOut | Select-Object -Last 1)
    if (-not $wav -or -not (Test-Path -LiteralPath $wav)) {
      Write-Warning "No WAV from PTT"
      continue
    }

    Write-Host "  hearing…"
    $transcript = Invoke-BestStt -WavPath $wav
    if ([string]::IsNullOrWhiteSpace($transcript)) {
      Write-Host "  (no speech recognized)"
      Invoke-Speak "I didn't catch that."
      continue
    }

    if ($VideoDevice) {
      $jpgOut = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $captureScript -Device $VideoDevice
    } else {
      $jpgOut = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $captureScript
    }
    if ($LASTEXITCODE -ne 0) {
      Write-Warning "Webcam capture failed — asking without eyes this turn."
      & node.exe $chatJs $transcript
    } else {
      $jpg = ($jpgOut | Select-Object -Last 1)
      if ($jpg -and (Test-Path -LiteralPath $jpg)) {
        & node.exe $chatJs --image $jpg $transcript
      } else {
        Write-Warning "No JPEG from capture — asking without eyes."
        & node.exe $chatJs $transcript
      }
    }
    if ($LASTEXITCODE -ne 0) {
      Write-Warning "brain exited $LASTEXITCODE"
    }
  } catch {
    Write-Warning $_.Exception.Message
    Start-Sleep -Milliseconds 500
  } finally {
    if ($wav) { Remove-Item -LiteralPath $wav -Force -ErrorAction SilentlyContinue }
    if ($jpg) { Remove-Item -LiteralPath $jpg -Force -ErrorAction SilentlyContinue }
  }
}
