# Store OPENAI_API_KEY in %APPDATA%\tiny-engineer\env (never echoed).
# Usage:
#   set-openai-key.ps1
#   set-openai-key.ps1 -Key "sk-..."   # only if you must pass it; prefer prompt
param(
  [string]$Key = "",
  [string]$Model = "gpt-4o-mini"
)

$ErrorActionPreference = "Stop"
$dir = Join-Path $env:APPDATA "tiny-engineer"
$envFile = Join-Path $dir "env"
New-Item -ItemType Directory -Force -Path $dir | Out-Null

if (-not $Key) {
  Write-Host "Paste your OpenAI API key (input hidden), then Enter:"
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
if ($Key -notmatch '^sk-') {
  Write-Warning "Key does not start with sk- — saving anyway."
}

$lines = @()
if (Test-Path -LiteralPath $envFile) {
  $lines = Get-Content -LiteralPath $envFile
}

$out = New-Object System.Collections.Generic.List[string]
$sawKey = $false
$sawModel = $false
foreach ($line in $lines) {
  if ($line -match '^\s*OPENAI_API_KEY\s*=') {
    $out.Add("OPENAI_API_KEY=$Key")
    $sawKey = $true
  } elseif ($line -match '^\s*OPENAI_MODEL\s*=') {
    $out.Add("OPENAI_MODEL=$Model")
    $sawModel = $true
  } else {
    $out.Add($line)
  }
}
if (-not $sawKey) { $out.Add("OPENAI_API_KEY=$Key") }
if (-not $sawModel) { $out.Add("OPENAI_MODEL=$Model") }

$out | Set-Content -LiteralPath $envFile -Encoding utf8
Write-Host "Saved OPENAI_API_KEY and OPENAI_MODEL=$Model to $envFile"
Write-Host "Test: brain-chat.ps1 -TextOnly `"Say hi in five words.`""
