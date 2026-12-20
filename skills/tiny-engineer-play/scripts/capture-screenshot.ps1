# Capture one monitor to a JPEG for Tiny Engineer / Jarvis.
# Usage:
#   capture-screenshot.ps1                 # primary monitor
#   capture-screenshot.ps1 -Monitor 3      # monitor 3 (numbered left to right, then top to bottom)
#   capture-screenshot.ps1 -Monitor mouse  # monitor under the mouse cursor
#   capture-screenshot.ps1 -List           # JSON: {monitors:[...], mouseIndex, primaryIndex}
#   capture-screenshot.ps1 -OutPath C:\temp\screen.jpg
#   capture-screenshot.ps1 -MaxEdge 1920
#   capture-screenshot.ps1 -Json   # {path,x,y,width,height,imageWidth,imageHeight,index,primary}
# Prints the output path on success (or one JSON line with -Json / -List).
# Screen bounds are physical pixels (per-monitor DPI aware), matching actions.ps1.
param(
  [string]$OutPath = "",
  [int]$MaxEdge = 1920,
  [int]$JpegQuality = 85,
  [string]$Monitor = "",
  [switch]$List,
  [switch]$Json
)

$ErrorActionPreference = "Stop"
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class TeCapDpi {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
}
"@
try {
  if (-not [TeCapDpi]::SetProcessDpiAwarenessContext([IntPtr]::new(-4))) { [void][TeCapDpi]::SetProcessDPIAware() }
} catch { try { [void][TeCapDpi]::SetProcessDPIAware() } catch {} }
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# Stable numbering: left to right, then top to bottom (1-based).
$screens = @([System.Windows.Forms.Screen]::AllScreens | Sort-Object { $_.Bounds.X }, { $_.Bounds.Y })
if (-not $screens.Count) { throw "No screens" }
$cursor = [System.Windows.Forms.Cursor]::Position
$mouseIndex = 0
$primaryIndex = 0
for ($i = 0; $i -lt $screens.Count; $i++) {
  if ($screens[$i].Primary) { $primaryIndex = $i + 1 }
  if ($screens[$i].Bounds.Contains($cursor)) { $mouseIndex = $i + 1 }
}
if (-not $primaryIndex) { $primaryIndex = 1 }
if (-not $mouseIndex) { $mouseIndex = $primaryIndex }

if ($List) {
  $mons = for ($i = 0; $i -lt $screens.Count; $i++) {
    $b = $screens[$i].Bounds
    [ordered]@{ index = $i + 1; x = $b.X; y = $b.Y; width = $b.Width; height = $b.Height; primary = [bool]$screens[$i].Primary }
  }
  [ordered]@{ monitors = @($mons); mouseIndex = $mouseIndex; primaryIndex = $primaryIndex } | ConvertTo-Json -Compress -Depth 4
  exit 0
}

$pick = $primaryIndex
$m = $Monitor.Trim().ToLowerInvariant()
if ($m -eq "mouse") { $pick = $mouseIndex }
elseif ($m -match '^\d+$' -and [int]$m -ge 1 -and [int]$m -le $screens.Count) { $pick = [int]$m }

if (-not $OutPath) {
  $OutPath = Join-Path $env:TEMP ("te-screen-{0:yyyyMMdd-HHmmss-fff}.jpg" -f (Get-Date))
}
$outDir = Split-Path -Parent $OutPath
if ($outDir -and -not (Test-Path -LiteralPath $outDir)) {
  New-Item -ItemType Directory -Force -Path $outDir | Out-Null
}

$screen = $screens[$pick - 1]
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
  $script:imgW = $bmp.Width
  $script:imgH = $bmp.Height
} finally {
  $src.Dispose()
  if ($scaled) { $scaled.Dispose() }
}

if (-not (Test-Path -LiteralPath $OutPath) -or ((Get-Item -LiteralPath $OutPath).Length -lt 200)) {
  throw "screenshot write failed"
}
if ($Json) {
  @{
    path = $OutPath
    x = $bounds.X; y = $bounds.Y; width = $bounds.Width; height = $bounds.Height
    imageWidth = $script:imgW; imageHeight = $script:imgH
    index = $pick; primary = [bool]$screen.Primary; count = $screens.Count
  } | ConvertTo-Json -Compress
} else {
  Write-Output $OutPath
}
