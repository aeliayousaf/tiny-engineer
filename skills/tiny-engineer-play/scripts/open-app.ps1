# Open any installed Windows app by spoken/typed name.
# Usage: open-app.ps1 "chrome" | "Spotify" | "Visual Studio Code"
# Exit 0 = opened, 1 = not found, 2 = invalid name
param(
  [Parameter(Mandatory = $true, Position = 0)]
  [string]$Name
)

$ErrorActionPreference = "Continue"
$raw = [string]$Name
$n = $raw.Trim()
if ($n.Length -lt 1 -or $n.Length -gt 120) {
  [Console]::Error.WriteLine("invalid app name")
  exit 2
}
# Launch by name/path only — no shell metacharacters or extra args.
if ($n -match '[;&|<>`$(){}\[\]\n\r]') {
  [Console]::Error.WriteLine("invalid app name")
  exit 2
}

function Write-Opened([string]$Label) {
  Write-Output ("opened:" + $Label)
}

function Resolve-AppPathExe([string]$ExeName) {
  # Registry App Paths (works even when PATH is empty / App Execution Alias is off).
  $keys = @(
    "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$ExeName",
    "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\App Paths\$ExeName",
    "HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$ExeName"
  )
  foreach ($k in $keys) {
    if (-not (Test-Path -LiteralPath $k)) { continue }
    try {
      $def = (Get-ItemProperty -LiteralPath $k -ErrorAction Stop).'(default)'
      if ($def -and (Test-Path -LiteralPath $def)) { return [string]$def }
    } catch {}
  }
  return $null
}

# Common spoken nicknames → Start-Process / Start Menu / absolute exe targets.
$chromeExe = Resolve-AppPathExe "chrome.exe"
if (-not $chromeExe) {
  foreach ($p in @(
      "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
      "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
      "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
    )) {
    if (Test-Path -LiteralPath $p) { $chromeExe = $p; break }
  }
}
$edgeExe = Resolve-AppPathExe "msedge.exe"
if (-not $edgeExe) {
  foreach ($p in @(
      "$env:ProgramFiles (x86)\Microsoft\Edge\Application\msedge.exe",
      "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
    )) {
    if (Test-Path -LiteralPath $p) { $edgeExe = $p; break }
  }
}
$firefoxExe = Resolve-AppPathExe "firefox.exe"
$chromeTargets = @($chromeExe, "chrome", "Google Chrome") | Where-Object { $_ }
$edgeTargets = @($edgeExe, "msedge", "Microsoft Edge") | Where-Object { $_ }
$firefoxTargets = @($firefoxExe, "firefox", "Firefox") | Where-Object { $_ }

$aliases = @{
  "chrome" = $chromeTargets
  "google chrome" = $chromeTargets
  "chrome browser" = $chromeTargets
  "google chrome browser" = $chromeTargets
  "edge" = $edgeTargets
  "microsoft edge" = $edgeTargets
  "edge browser" = $edgeTargets
  "firefox" = $firefoxTargets
  "firefox browser" = $firefoxTargets
  "spotify" = @("spotify", "Spotify")
  "discord" = @("discord", "Discord")
  "slack" = @("slack", "Slack")
  "steam" = @("steam", "Steam")
  "notepad" = @("notepad")
  "calculator" = @("calc", "Calculator")
  "calc" = @("calc", "Calculator")
  "explorer" = @("explorer")
  "file explorer" = @("explorer")
  "files" = @("explorer")
  "code" = @("code", "Visual Studio Code")
  "vscode" = @("code", "Visual Studio Code")
  "vs code" = @("code", "Visual Studio Code")
  "visual studio code" = @("code", "Visual Studio Code")
  "cursor" = @("cursor", "Cursor")
  "word" = @("winword", "Word")
  "excel" = @("excel", "Excel")
  "powerpoint" = @("powerpnt", "PowerPoint")
  "outlook" = @("outlook", "Outlook")
  "teams" = @("ms-teams", "Microsoft Teams")
  "microsoft teams" = @("ms-teams", "Microsoft Teams")
  "paint" = @("mspaint", "Paint")
  "photos" = @("ms-photos:", "Photos")
  "settings" = @("ms-settings:", "Settings")
  "terminal" = @("wt", "Windows Terminal")
  "windows terminal" = @("wt", "Windows Terminal")
  "powershell" = @("powershell")
  "cmd" = @("cmd")
  "command prompt" = @("cmd")
}

function Try-Start([string]$Target) {
  if ([string]::IsNullOrWhiteSpace($Target)) { return $false }
  try {
    if ($Target -match '^[a-z][a-z0-9+.-]*:$') {
      Start-Process $Target -ErrorAction Stop | Out-Null
      return $true
    }
    if (($Target -match '[\\/]' -or $Target.ToLowerInvariant().EndsWith(".exe")) -and
        (Test-Path -LiteralPath $Target)) {
      Start-Process -FilePath $Target -ErrorAction Stop | Out-Null
      return $true
    }
    Start-Process $Target -ErrorAction Stop | Out-Null
    return $true
  }
  catch {
    return $false
  }
}

function Try-StartMenu([string]$Query) {
  $q = $Query.ToLowerInvariant()
  try {
    $apps = @(Get-StartApps -ErrorAction Stop)
  }
  catch {
    return $null
  }
  if ($apps.Count -eq 0) { return $null }

  $exact = $apps | Where-Object { $_.Name.ToLowerInvariant() -eq $q } | Select-Object -First 1
  if ($exact) {
    if (Try-Start ("shell:AppsFolder\" + $exact.AppID)) {
      return [string]$exact.Name
    }
  }

  $contains = $apps |
    Where-Object { $_.Name.ToLowerInvariant().Contains($q) } |
    Sort-Object { $_.Name.Length } |
    Select-Object -First 1
  if ($contains) {
    if (Try-Start ("shell:AppsFolder\" + $contains.AppID)) {
      return [string]$contains.Name
    }
  }

  # Token overlap: "visual studio code" vs "Visual Studio Code"
  $tokens = @($q -split '\s+' | Where-Object { $_.Length -ge 2 })
  if ($tokens.Count -ge 1) {
    $best = $null
    $bestScore = 0
    foreach ($app in $apps) {
      $name = [string]$app.Name
      $nl = $name.ToLowerInvariant()
      $score = 0
      foreach ($tok in $tokens) {
        if ($nl.Contains($tok)) { $score++ }
      }
      if ($score -gt $bestScore) {
        $bestScore = $score
        $best = $app
      }
    }
    if ($best -and $bestScore -ge [Math]::Max(1, [Math]::Ceiling($tokens.Count * 0.6))) {
      if (Try-Start ("shell:AppsFolder\" + $best.AppID)) {
        return [string]$best.Name
      }
    }
  }
  return $null
}

# Spoken fluff: "chrome browser" / "the Spotify app" → core name for aliases.
$normalized = ($n -replace '\b(app|application|program|browser)\b', ' ').Trim()
$normalized = ($normalized -replace '\s+', ' ').ToLowerInvariant()
$key = $n.ToLowerInvariant()
$candidates = @()
if ($aliases.ContainsKey($key)) {
  $candidates += $aliases[$key]
}
if ($normalized -and $normalized -ne $key -and $aliases.ContainsKey($normalized)) {
  $candidates += $aliases[$normalized]
}
$candidates += $n
if ($normalized -and $normalized -ne $key) {
  $candidates += $normalized
}
# De-dupe while preserving order.
$seen = @{}
$candidates = @(
  foreach ($c in $candidates) {
    if ([string]::IsNullOrWhiteSpace($c)) { continue }
    $ck = [string]$c
    if ($seen.ContainsKey($ck)) { continue }
    $seen[$ck] = $true
    $ck
  }
)

foreach ($c in $candidates) {
  if (Try-Start $c) {
    Write-Opened $c
    exit 0
  }
}

$menu = Try-StartMenu $n
if (-not $menu -and $normalized -and $normalized -ne $key) {
  $menu = Try-StartMenu $normalized
}
if ($menu) {
  Write-Opened $menu
  exit 0
}

# Last resort: ShellExecute via cmd start (no wait).
try {
  $p = Start-Process -FilePath "cmd.exe" `
    -ArgumentList @("/c", "start", "", $n) `
    -PassThru -WindowStyle Hidden -ErrorAction Stop
  Start-Sleep -Milliseconds 400
  if ($null -eq $p -or $p.ExitCode -eq 0 -or $null -eq $p.ExitCode) {
    Write-Opened $n
    exit 0
  }
}
catch {}

[Console]::Error.WriteLine("app not found: $n")
exit 1
