# Copy brain/ + scripts/ into host/payload for packaging (and optional wake npm ci).
param(
  # Dev mode: still stage so packaged-path checks work; skips wake npm if node_modules exists
  [switch]$Dev
)

$ErrorActionPreference = "Stop"
$hostRoot = Split-Path -Parent $PSScriptRoot
$skillRoot = Split-Path -Parent $hostRoot
$brainSrc = Join-Path $skillRoot "brain"
$scriptsSrc = Join-Path $skillRoot "scripts"
$payload = Join-Path $hostRoot "payload"
$brainDst = Join-Path $payload "brain"
$scriptsDst = Join-Path $payload "scripts"

if (-not (Test-Path -LiteralPath $brainSrc)) { throw "brain/ not found at $brainSrc" }
if (-not (Test-Path -LiteralPath $scriptsSrc)) { throw "scripts/ not found at $scriptsSrc" }

function Copy-TreeFiltered([string]$From, [string]$To) {
  if (Test-Path -LiteralPath $To) { Remove-Item -LiteralPath $To -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $To | Out-Null
  # robocopy: exclude wake nested huge caches we rebuild; keep debug-hub public
  $xd = @("node_modules", ".cache", "__pycache__", ".git")
  $args = @($From, $To, "/E", "/NFL", "/NDL", "/NJH", "/NJS", "/nc", "/ns", "/np")
  foreach ($d in $xd) { $args += @("/XD", $d) }
  & robocopy @args | Out-Null
  $code = $LASTEXITCODE
  if ($code -ge 8) { throw "robocopy failed ($code) $From -> $To" }
}

Write-Host "Staging brain/ → payload/brain"
Copy-TreeFiltered $brainSrc $brainDst
Write-Host "Staging scripts/ → payload/scripts"
Copy-TreeFiltered $scriptsSrc $scriptsDst

$skillMd = Join-Path $skillRoot "SKILL.md"
if (Test-Path -LiteralPath $skillMd) {
  Copy-Item -LiteralPath $skillMd -Destination (Join-Path $payload "SKILL.md") -Force
}

# Verify debug UI assets
$dbgIndex = Join-Path $brainDst "debug-hub\public\index.html"
$dbgApp = Join-Path $brainDst "debug-hub\public\app.js"
$dbgCss = Join-Path $brainDst "debug-hub\public\styles.css"
$dbgServer = Join-Path $brainDst "debug-hub\server.mjs"
foreach ($f in @($dbgIndex, $dbgApp, $dbgCss, $dbgServer)) {
  if (-not (Test-Path -LiteralPath $f)) { throw "Missing debug-hub asset: $f" }
}
Write-Host "Debug hub UI verified."

# Porcupine / wake node deps (optional but needed for some wake paths)
$wakePkg = Join-Path $brainDst "wake\package.json"
$wakeDir = Join-Path $brainDst "wake"
if (Test-Path -LiteralPath $wakePkg) {
  $nm = Join-Path $wakeDir "node_modules"
  if (-not (Test-Path -LiteralPath $nm) -or -not $Dev) {
    Write-Host "npm ci in payload/brain/wake …"
    Push-Location $wakeDir
    try {
      if (Test-Path -LiteralPath (Join-Path $wakeDir "package-lock.json")) {
        npm ci --omit=dev 2>&1 | Out-Host
      } else {
        npm install --omit=dev 2>&1 | Out-Host
      }
      if ($LASTEXITCODE -ne 0) { throw "npm install in brain/wake failed" }
    } finally {
      Pop-Location
    }
  }
}

# Marker for Host paths
$meta = @{
  stagedAt = (Get-Date).ToString("o")
  skillRoot = $skillRoot
  debugHub = $true
} | ConvertTo-Json
Set-Content -LiteralPath (Join-Path $payload "stage.json") -Value $meta -Encoding UTF8
Write-Host "Payload staged at $payload"
