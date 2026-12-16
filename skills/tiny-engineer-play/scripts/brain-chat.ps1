# Chat with Tiny Engineer via ChatGPT, spoken through the robot.
# Usage:
#   brain-chat.ps1 "Hey, what are you working on?"
#   brain-chat.ps1 -See "What am I wearing?"
#   brain-chat.ps1                 # interactive REPL
#   brain-chat.ps1 -See            # REPL with a webcam snap each turn
#   brain-chat.ps1 -Clear
#   brain-chat.ps1 -ClearMemory
# Needs OPENAI_API_KEY in env or %APPDATA%\tiny-engineer\env
param(
  [Parameter(Position = 0, ValueFromRemainingArguments = $true)]
  [string[]]$MessageParts,

  [switch]$Clear,
  [switch]$ClearMemory,
  [switch]$TextOnly,
  [switch]$See,
  [string]$VideoDevice = ""
)

$ErrorActionPreference = "Stop"
$chatJs = Join-Path (Split-Path -Parent $PSScriptRoot) "brain\chat.mjs"
$captureScript = Join-Path $PSScriptRoot "capture-frame.ps1"

if (-not (Test-Path -LiteralPath $chatJs)) {
  throw "brain chat.mjs not found at $chatJs"
}
if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) {
  throw "node.exe not found. Install Node.js 18+."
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
  throw "OPENAI_API_KEY not set. Add it to the environment or %APPDATA%\tiny-engineer\env"
}

function Invoke-BrainTurn([string]$Message, [string[]]$ExtraArgs) {
  $jpg = $null
  try {
    $nodeArgs = @()
    if ($ExtraArgs) { $nodeArgs += $ExtraArgs }
    if ($See) {
      if (-not (Test-Path -LiteralPath $captureScript)) {
        throw "capture-frame.ps1 not found at $captureScript"
      }
      if ($VideoDevice) {
        $jpgOut = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $captureScript -Device $VideoDevice
      } else {
        $jpgOut = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $captureScript
      }
      if ($LASTEXITCODE -ne 0) { throw "webcam capture failed" }
      $jpg = ($jpgOut | Select-Object -Last 1)
      if (-not $jpg -or -not (Test-Path -LiteralPath $jpg)) {
        throw "webcam capture produced no file"
      }
      $nodeArgs += @("--image", $jpg)
    }
    $nodeArgs += $Message
    # Out-Host so stdout is not captured when caller assigns $code = Invoke-BrainTurn
    & node.exe $chatJs @nodeArgs | Out-Host
    return $LASTEXITCODE
  } finally {
    if ($jpg) { Remove-Item -LiteralPath $jpg -Force -ErrorAction SilentlyContinue }
  }
}

if ($Clear) {
  & node.exe $chatJs --clear
  exit $LASTEXITCODE
}
if ($ClearMemory) {
  & node.exe $chatJs --clear-memory
  exit $LASTEXITCODE
}

Ensure-OpenAiKey
$fileEnv = Read-UserEnvFile
if (-not $env:OPENAI_MODEL -and $fileEnv.ContainsKey("OPENAI_MODEL") -and $fileEnv["OPENAI_MODEL"]) {
  $env:OPENAI_MODEL = $fileEnv["OPENAI_MODEL"]
}

$message = ($MessageParts -join " ").Trim()
$extra = @()
if ($TextOnly) { $extra += "--text-only" }

if ($message) {
  $code = Invoke-BrainTurn -Message $message -ExtraArgs $extra
  exit $code
}

$modelLabel = if ($env:OPENAI_MODEL) { $env:OPENAI_MODEL } else { "gpt-4o-mini" }
Write-Host "Tiny Engineer ChatGPT brain (empty line or Ctrl+C to quit)"
Write-Host "  model: $modelLabel"
if ($See) { Write-Host "  eyes:  on (webcam snap each turn)" }
Write-Host ""

while ($true) {
  $line = Read-Host "you"
  if ($null -eq $line) { break }
  $line = $line.Trim()
  if ($line.Length -eq 0) { break }
  if ($line -eq "/clear") {
    & node.exe $chatJs --clear
    Write-Host "chat history cleared (durable memory kept)"
    continue
  }
  if ($line -eq "/forget-all" -or $line -eq "/clear-memory") {
    & node.exe $chatJs --clear-memory
    Write-Host "durable memory cleared"
    continue
  }
  $code = Invoke-BrainTurn -Message $line -ExtraArgs $extra
  if ($code -ne 0) {
    Write-Warning "brain exited $code"
  }
}
