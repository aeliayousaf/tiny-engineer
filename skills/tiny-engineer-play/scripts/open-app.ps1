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

# Common spoken nicknames → Start-Process / Start Menu friendly targets.
$aliases = @{
  "chrome" = @("chrome", "Google Chrome")
  "google chrome" = @("chrome", "Google Chrome")
  "edge" = @("msedge", "Microsoft Edge")
  "microsoft edge" = @("msedge", "Microsoft Edge")
  "firefox" = @("firefox", "Firefox")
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

$key = $n.ToLowerInvariant()
$candidates = @()
if ($aliases.ContainsKey($key)) {
  $candidates += $aliases[$key]
}
$candidates += $n

foreach ($c in $candidates) {
  if (Try-Start $c) {
    Write-Opened $c
    exit 0
  }
}

$menu = Try-StartMenu $n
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
