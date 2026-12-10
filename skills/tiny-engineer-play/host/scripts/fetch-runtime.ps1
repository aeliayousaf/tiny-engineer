# Download portable Node (win-x64) + ffmpeg essentials into host/runtime/
param(
  [string]$NodeVersion = "22.12.0"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $root "runtime"
$nodeDir = Join-Path $runtime "node"
$ffmpegDir = Join-Path $runtime "ffmpeg"
$cache = Join-Path $root ".cache"
New-Item -ItemType Directory -Force -Path $cache, $runtime | Out-Null

function Get-File([string]$Url, [string]$OutFile) {
  Write-Host "Downloading $Url"
  Invoke-WebRequest -Uri $Url -OutFile $OutFile -UseBasicParsing
}

# —— Node ——
$nodeExe = Join-Path $nodeDir "node.exe"
if (-not (Test-Path -LiteralPath $nodeExe)) {
  $zipName = "node-v$NodeVersion-win-x64.zip"
  $zipPath = Join-Path $cache $zipName
  if (-not (Test-Path -LiteralPath $zipPath)) {
    Get-File "https://nodejs.org/dist/v$NodeVersion/$zipName" $zipPath
  }
  $extract = Join-Path $cache "node-extract"
  if (Test-Path -LiteralPath $extract) { Remove-Item -LiteralPath $extract -Recurse -Force }
  Expand-Archive -LiteralPath $zipPath -DestinationPath $extract -Force
  $inner = Get-ChildItem -LiteralPath $extract -Directory | Select-Object -First 1
  if (-not $inner) { throw "Node zip layout unexpected" }
  if (Test-Path -LiteralPath $nodeDir) { Remove-Item -LiteralPath $nodeDir -Recurse -Force }
  Move-Item -LiteralPath $inner.FullName -Destination $nodeDir
  Write-Host "Node ready: $nodeExe"
} else {
  Write-Host "Node already present: $nodeExe"
}

# —— ffmpeg (essentials build from gyan.dev) ——
$ffmpegExe = Join-Path $ffmpegDir "ffmpeg.exe"
if (-not (Test-Path -LiteralPath $ffmpegExe)) {
  $ffZip = Join-Path $cache "ffmpeg-release-essentials.zip"
  if (-not (Test-Path -LiteralPath $ffZip)) {
    Get-File "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip" $ffZip
  }
  $ffExtract = Join-Path $cache "ffmpeg-extract"
  if (Test-Path -LiteralPath $ffExtract) { Remove-Item -LiteralPath $ffExtract -Recurse -Force }
  Expand-Archive -LiteralPath $ffZip -DestinationPath $ffExtract -Force
  $bin = Get-ChildItem -LiteralPath $ffExtract -Recurse -Filter "ffmpeg.exe" |
    Select-Object -First 1
  if (-not $bin) { throw "ffmpeg.exe not found in archive" }
  New-Item -ItemType Directory -Force -Path $ffmpegDir | Out-Null
  Copy-Item -LiteralPath $bin.FullName -Destination $ffmpegExe -Force
  $ffprobe = Join-Path $bin.DirectoryName "ffprobe.exe"
  if (Test-Path -LiteralPath $ffprobe) {
    Copy-Item -LiteralPath $ffprobe -Destination (Join-Path $ffmpegDir "ffprobe.exe") -Force
  }
  Write-Host "ffmpeg ready: $ffmpegExe"
} else {
  Write-Host "ffmpeg already present: $ffmpegExe"
}

Write-Host "Runtime fetch done."
