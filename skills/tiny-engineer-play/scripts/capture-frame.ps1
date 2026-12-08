# Capture one webcam still for Tiny Engineer eyes.
# Usage:
#   capture-frame.ps1
#   capture-frame.ps1 -OutPath C:\temp\eye.jpg
#   capture-frame.ps1 -Device "USB Camera"
# Prints the output path on success.
param(
  [string]$OutPath = "",
  [string]$Device = "",
  [int]$Retries = 2
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\dshow-devices.ps1"

$ffmpeg = Assert-Ffmpeg
$cam = Resolve-DshowVideoDevice -Preferred $Device

if (-not $OutPath) {
  $OutPath = Join-Path $env:TEMP ("te-eye-{0:yyyyMMdd-HHmmss-fff}.jpg" -f (Get-Date))
}

$outDir = Split-Path -Parent $OutPath
if ($outDir -and -not (Test-Path -LiteralPath $outDir)) {
  New-Item -ItemType Directory -Force -Path $outDir | Out-Null
}

function Invoke-OneCapture([string]$CamName, [string]$Dest) {
  $stderrPath = Join-Path $env:TEMP ("te-cap-err-{0}.txt" -f [guid]::NewGuid().ToString("n"))
  try {
    if (Test-Path -LiteralPath $Dest) {
      Remove-Item -LiteralPath $Dest -Force -ErrorAction SilentlyContinue
    }
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    # video_size + short warm-up frames help flaky UVC devices; -crossbar_video_input_pin_number
    # is not needed for simple webcams.
    # 640x480 opens faster than 720p and is enough for fingers/shirt/desk objects.
    & $ffmpeg -y -hide_banner -loglevel error -threads 1 `
      -f dshow -rtbufsize 50M -framerate 30 -video_size 640x480 `
      -i "video=$CamName" `
      -frames:v 1 -update 1 `
      -vf "scale=640:-2:force_original_aspect_ratio=decrease" `
      -q:v 6 $Dest 2>$stderrPath | Out-Null
    $code = $LASTEXITCODE
    $ErrorActionPreference = $prevEap

    $errText = ""
    if (Test-Path -LiteralPath $stderrPath) {
      $errText = Get-Content -LiteralPath $stderrPath -Raw -ErrorAction SilentlyContinue
    }
    if ($code -ne 0 -or -not (Test-Path -LiteralPath $Dest)) {
      return @{ ok = $false; error = $errText }
    }
    $info = Get-Item -LiteralPath $Dest
    if ($info.Length -lt 100) {
      return @{ ok = $false; error = "empty frame" }
    }
    return @{ ok = $true; error = "" }
  } finally {
    Remove-Item -LiteralPath $stderrPath -Force -ErrorAction SilentlyContinue
  }
}

$lastErr = ""
for ($i = 1; $i -le [Math]::Max(1, $Retries); $i++) {
  $r = Invoke-OneCapture -CamName $cam -Dest $OutPath
  if ($r.ok) {
    Write-Output $OutPath
    exit 0
  }
  $lastErr = [string]$r.error
  Start-Sleep -Milliseconds (250 * $i)
}

# Fallback without forcing a mode (some cams reject fixed sizes when busy/recovering).
$stderrPath = Join-Path $env:TEMP ("te-cap-err-{0}.txt" -f [guid]::NewGuid().ToString("n"))
try {
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  & $ffmpeg -y -hide_banner -loglevel error -threads 1 `
    -f dshow -rtbufsize 50M -i "video=$cam" `
    -frames:v 1 -update 1 `
    -vf "scale=640:-2:force_original_aspect_ratio=decrease" `
    -q:v 6 $OutPath 2>$stderrPath | Out-Null
  $code = $LASTEXITCODE
  $ErrorActionPreference = $prevEap
  if ($code -eq 0 -and (Test-Path -LiteralPath $OutPath) -and ((Get-Item $OutPath).Length -ge 100)) {
    Write-Output $OutPath
    exit 0
  }
  if (Test-Path -LiteralPath $stderrPath) {
    $lastErr = Get-Content -LiteralPath $stderrPath -Raw -ErrorAction SilentlyContinue
  }
} finally {
  Remove-Item -LiteralPath $stderrPath -Force -ErrorAction SilentlyContinue
}

throw "Webcam capture failed (device: $cam). Is see-ui / another app using the camera? $lastErr"
