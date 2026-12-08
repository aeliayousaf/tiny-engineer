# Launch Tiny Engineer browser UI (webcam eyes + mic PTT + ChatGPT).
# Usage: see-ui.ps1
# Opens http://127.0.0.1:8765/ automatically once the server is ready.
param(
  [int]$Port = 8765
)

$ErrorActionPreference = "Stop"

# Prefer a minimized console (taskbar still available to stop the UI).
try {
  Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class TeSeeUiWin {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
}
"@ -ErrorAction SilentlyContinue | Out-Null
  $hwnd = [TeSeeUiWin]::GetConsoleWindow()
  if ($hwnd -ne [IntPtr]::Zero) {
    [void][TeSeeUiWin]::ShowWindow($hwnd, 6) # SW_MINIMIZE
  }
} catch {}

$serverJs = Join-Path (Split-Path -Parent $PSScriptRoot) "brain\see-ui\server.mjs"

if (-not (Test-Path -LiteralPath $serverJs)) {
  throw "see-ui server not found at $serverJs"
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

function Test-SeeUiUp([int]$PortNum) {
  try {
    $req = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$PortNum/api/health")
    $req.Timeout = 800
    $req.Method = "GET"
    $resp = $req.GetResponse()
    $resp.Close()
    return $true
  } catch {
    return $false
  }
}

function Open-SeeUiBrowser([string]$Url) {
  # Prefer default browser via shell open (works from shortcuts / minimized hosts).
  Start-Process -FilePath $Url | Out-Null
}

$map = Read-UserEnvFile
if (-not $env:OPENAI_API_KEY -and $map.ContainsKey("OPENAI_API_KEY")) {
  $env:OPENAI_API_KEY = $map["OPENAI_API_KEY"]
}
if (-not $env:OPENAI_MODEL -and $map.ContainsKey("OPENAI_MODEL")) {
  $env:OPENAI_MODEL = $map["OPENAI_MODEL"]
}
if (-not $env:TINY_ENGINEER_URL -and $map.ContainsKey("TINY_ENGINEER_URL")) {
  $env:TINY_ENGINEER_URL = $map["TINY_ENGINEER_URL"]
}
if (-not $env:TINY_ENGINEER_TOKEN -and $map.ContainsKey("TINY_ENGINEER_TOKEN")) {
  $env:TINY_ENGINEER_TOKEN = $map["TINY_ENGINEER_TOKEN"]
}

$env:TINY_ENGINEER_SEE_UI_PORT = "$Port"
$url = "http://127.0.0.1:$Port/"

# Always restart the server so skill updates (bell, eyes, …) actually load.
if (Test-SeeUiUp -PortNum $Port) {
  Write-Host "Stopping previous see-ui on port $Port…"
  try {
    Get-NetTCPConnection -LocalPort $Port -ErrorAction SilentlyContinue |
      ForEach-Object {
        Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
      }
  } catch {}
  Start-Sleep -Milliseconds 600
}

Write-Host "Starting Tiny Engineer UI…"
Write-Host "  $url"
Write-Host "  Allow camera + microphone when the browser asks."
Write-Host "  Use Shut down in the page (or close this window) to stop."
Write-Host ""

# Load env into this process so the child node inherits robot URL / API key.
$env:TINY_ENGINEER_SEE_UI_PORT = "$Port"

$nodeProc = Start-Process -FilePath "node.exe" `
  -ArgumentList @($serverJs) `
  -WorkingDirectory (Split-Path -Parent $serverJs) `
  -PassThru `
  -WindowStyle Hidden

$ready = $false
for ($i = 0; $i -lt 40; $i++) {
  if ($nodeProc.HasExited) {
    throw "see-ui server exited early (code $($nodeProc.ExitCode))."
  }
  if (Test-SeeUiUp -PortNum $Port) {
    $ready = $true
    break
  }
  Start-Sleep -Milliseconds 250
}

if (-not $ready) {
  try { Stop-Process -Id $nodeProc.Id -Force } catch {}
  throw "Timed out waiting for see-ui on $url"
}

Write-Host "Opening browser…"
Open-SeeUiBrowser -Url $url

try {
  Wait-Process -Id $nodeProc.Id
} finally {
  if (-not $nodeProc.HasExited) {
    try { Stop-Process -Id $nodeProc.Id -Force } catch {}
  }
}
