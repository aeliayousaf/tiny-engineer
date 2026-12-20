# Wait until the robot has been idle, then play a random fart/burp (repeat while still idle).
# Cancel by changing %APPDATA%\tiny-engineer\idle-fart.json token.
# Disabled: idle fart/burp no longer scheduled (on-demand voice "fart"/"burp" still works).
param(
  [Parameter(Mandatory = $true)]
  [string]$Token,

  [Parameter()]
  [int]$FirstDelaySec = 70
)

exit 0

$ErrorActionPreference = "Continue"
$statePath = Join-Path $env:APPDATA "tiny-engineer\idle-fart.json"
$animPath = Join-Path $env:APPDATA "tiny-engineer\anim-state.json"
$playScript = Join-Path $PSScriptRoot "play-wav.ps1"
$speakScript = Join-Path $PSScriptRoot "speak.ps1"
$soundsDir = Join-Path (Split-Path $PSScriptRoot -Parent) "sounds"

$sfxClips = @(
  @{ file = "fart.wav"; kind = "fart" },
  @{ file = "fart2.wav"; kind = "fart" },
  @{ file = "burp.wav"; kind = "burp" }
)

$quipsByKind = @{
  fart = @(
    "Excuse me.",
    "Sorry.",
    "I think I ate too many bytes.",
    "Did you hear that?",
    "That's a smelly one.",
    "Pardon me.",
    "Whoops.",
    "That wasn't the fan."
  )
  burp = @(
    "Excuse me.",
    "Sorry.",
    "Did you hear that?",
    "Pardon me.",
    "Whoops.",
    "Too much soda.",
    "That came from the buffer."
  )
}

function Read-Token {
  if (-not (Test-Path -LiteralPath $statePath)) { return "" }
  try {
    $s = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
    return [string]$s.token
  }
  catch { return "" }
}

function Test-StillIdle {
  if ((Read-Token) -ne $Token) { return $false }
  if (-not (Test-Path -LiteralPath $animPath)) { return $true }
  try {
    $a = Get-Content -LiteralPath $animPath -Raw | ConvertFrom-Json
    $anim = [string]$a.lastAnim
    if ($anim -eq "typing" -or $anim -eq "reading") { return $false }
  }
  catch {}
  return $true
}

$available = @()
foreach ($clip in $sfxClips) {
  $path = Join-Path $soundsDir $clip.file
  if (Test-Path -LiteralPath $path) {
    $available += @{ path = $path; kind = $clip.kind }
  }
}

if ($available.Count -eq 0) {
  [Console]::Error.WriteLine("no idle SFX wavs in $soundsDir")
  exit 1
}
if (-not (Test-Path -LiteralPath $playScript)) {
  exit 1
}

# One-shot only: a forever loop would keep POST /play alive and block idle sleep.
$delay = [Math]::Max(15, $FirstDelaySec)
Start-Sleep -Seconds $delay
if (-not (Test-StillIdle)) { exit 0 }

$pick = $available[(Get-Random -Minimum 0 -Maximum $available.Count)]
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $playScript $pick.path "thinking" | Out-Null
if (-not (Test-StillIdle)) { exit 0 }

Start-Sleep -Milliseconds 250
if ((Test-Path -LiteralPath $speakScript) -and (Test-StillIdle)) {
  $pool = $quipsByKind[$pick.kind]
  if ($null -eq $pool -or $pool.Count -eq 0) { $pool = $quipsByKind["fart"] }
  $line = $pool[(Get-Random -Minimum 0 -Maximum $pool.Count)]
  if ((Get-Random -Minimum 1 -Maximum 101) -le 10 -and $line -notmatch '(?i)\bBoss\b') {
    if ($line.EndsWith('.')) {
      $line = $line.Substring(0, $line.Length - 1) + ", Boss."
    } else {
      $line = "$line, Boss."
    }
  }
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $speakScript $line "talking" | Out-Null
}

exit 0
