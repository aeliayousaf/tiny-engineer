# Store GEMINI_API_KEY in %APPDATA%\tiny-engineer\env (never echoed).
# Usage:
#   set-gemini-key.ps1
#   set-gemini-key.ps1 -Model gemini-2.5-flash-native-audio-preview-09-2025 -Voice Puck
param(
  [string]$Key = "",
  [string]$Model = "",
  [string]$Voice = ""
)

$ErrorActionPreference = "Stop"
$dir = Join-Path $env:APPDATA "tiny-engineer"
$envFile = Join-Path $dir "env"
New-Item -ItemType Directory -Force -Path $dir | Out-Null

if (-not $Key) {
  Write-Host "Paste your Gemini API key (input hidden), then Enter:"
  $secure = Read-Host -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try {
    $Key = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
}

$Key = ($Key -replace '^\s+|\s+$', '')
if (-not $Key) { throw "empty key" }
if ($Key -notmatch '^AIza') {
  Write-Warning "Key does not start with AIza - saving anyway."
}

$lines = @()
if (Test-Path -LiteralPath $envFile) {
  $lines = Get-Content -LiteralPath $envFile
}

$set = [ordered]@{ GEMINI_API_KEY = $Key }
if ($Model) { $set["GEMINI_LIVE_MODEL"] = $Model }
if ($Voice) { $set["GEMINI_LIVE_VOICE"] = $Voice }

$out = New-Object System.Collections.Generic.List[string]
$seen = @{}
foreach ($line in $lines) {
  $replaced = $false
  foreach ($name in $set.Keys) {
    if ($line -match "^\s*$name\s*=") {
      $out.Add("$name=$($set[$name])")
      $seen[$name] = $true
      $replaced = $true
      break
    }
  }
  if (-not $replaced) { $out.Add($line) }
}
foreach ($name in $set.Keys) {
  if (-not $seen[$name]) { $out.Add("$name=$($set[$name])") }
}

$out | Set-Content -LiteralPath $envFile -Encoding utf8
$names = ($set.Keys -join ", ")
Write-Host "Saved $names to $envFile"
Write-Host "Switch Jarvis to Live: node brain\voice-mode.mjs live  (or use the dashboard)"
