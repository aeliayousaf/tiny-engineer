# Capture the primary monitor to a JPEG for Tiny Engineer / Jarvis.
# Usage:
#   capture-screenshot.ps1
#   capture-screenshot.ps1 -OutPath C:\temp\screen.jpg
#   capture-screenshot.ps1 -MaxEdge 1920
# Prints the output path on success.
param(
  [string]$OutPath = "",
  [int]$MaxEdge = 1920,
  [int]$JpegQuality = 85
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

if (-not $OutPath) {
  $OutPath = Join-Path $env:TEMP ("te-screen-{0:yyyyMMdd-HHmmss-fff}.jpg" -f (Get-Date))
}
$outDir = Split-Path -Parent $OutPath
if ($outDir -and -not (Test-Path -LiteralPath $outDir)) {
  New-Item -ItemType Directory -Force -Path $outDir | Out-Null
}

$screen = [System.Windows.Forms.Screen]::PrimaryScreen
if (-not $screen) { throw "No primary screen" }
$bounds = $screen.Bounds
$src = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
$g = [System.Drawing.Graphics]::FromImage($src)
try {
  $g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
} finally {
  $g.Dispose()
}

$bmp = $src
$scaled = $null
try {
  $edge = [Math]::Max($src.Width, $src.Height)
  if ($MaxEdge -gt 0 -and $edge -gt $MaxEdge) {
    $scale = $MaxEdge / [double]$edge
    $w = [Math]::Max(1, [int][Math]::Round($src.Width * $scale))
    $h = [Math]::Max(1, [int][Math]::Round($src.Height * $scale))
    $scaled = New-Object System.Drawing.Bitmap $w, $h
    $sg = [System.Drawing.Graphics]::FromImage($scaled)
    try {
      $sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $sg.DrawImage($src, 0, 0, $w, $h)
    } finally {
      $sg.Dispose()
    }
    $bmp = $scaled
  }

  $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() |
    Where-Object { $_.MimeType -eq "image/jpeg" } |
    Select-Object -First 1
  if (-not $codec) { throw "JPEG encoder missing" }
  $ep = New-Object System.Drawing.Imaging.EncoderParameters 1
  $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter (
    [System.Drawing.Imaging.Encoder]::Quality,
    [long]$JpegQuality
  )
  if (Test-Path -LiteralPath $OutPath) {
    Remove-Item -LiteralPath $OutPath -Force -ErrorAction SilentlyContinue
  }
  $bmp.Save($OutPath, $codec, $ep)
  $ep.Dispose()
} finally {
  $src.Dispose()
  if ($scaled) { $scaled.Dispose() }
}

if (-not (Test-Path -LiteralPath $OutPath) -or ((Get-Item -LiteralPath $OutPath).Length -lt 200)) {
  throw "screenshot write failed"
}
Write-Output $OutPath
