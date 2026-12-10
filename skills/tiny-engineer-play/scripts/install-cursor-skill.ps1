# Copy Tiny Engineer Play skill into the user's Cursor skills folder.
# Used by Tiny Engineer Host installer (optional checkbox) and manual install.
param(
  # Directory that contains brain/ and scripts/ (installer payload, or skill root)
  [string]$SkillSource = "",

  [string]$Dest = ""
)

$ErrorActionPreference = "Stop"

if (-not $SkillSource) {
  $SkillSource = Split-Path -Parent $PSScriptRoot
}
if (-not $Dest) {
  $Dest = Join-Path $env:USERPROFILE ".cursor\skills\tiny-engineer-play"
}

$brain = Join-Path $SkillSource "brain"
$scripts = Join-Path $SkillSource "scripts"
if (-not (Test-Path -LiteralPath $brain)) { throw "brain/ missing under $SkillSource" }
if (-not (Test-Path -LiteralPath $scripts)) { throw "scripts/ missing under $SkillSource" }

New-Item -ItemType Directory -Force -Path $Dest | Out-Null

function Sync-Dir([string]$From, [string]$To) {
  New-Item -ItemType Directory -Force -Path $To | Out-Null
  & robocopy $From $To /E /XD node_modules .cache __pycache__ .git /NFL /NDL /NJH /NJS /nc /ns /np | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy failed $From -> $To ($LASTEXITCODE)" }
}

Sync-Dir $brain (Join-Path $Dest "brain")
Sync-Dir $scripts (Join-Path $Dest "scripts")

$skillMd = Join-Path $SkillSource "SKILL.md"
if (-not (Test-Path -LiteralPath $skillMd)) {
  $skillMd = Join-Path (Split-Path -Parent $SkillSource) "SKILL.md"
}
if (Test-Path -LiteralPath $skillMd) {
  Copy-Item -LiteralPath $skillMd -Destination (Join-Path $Dest "SKILL.md") -Force
} else {
  @"
---
name: tiny-engineer-play
description: Tiny Engineer speak / Jarvis skill (installed by Tiny Engineer Host).
---
Installed by Tiny Engineer Host. Brain and scripts are in this folder.
"@ | Set-Content -LiteralPath (Join-Path $Dest "SKILL.md") -Encoding UTF8
}

Write-Host "Cursor skill installed at $Dest"
Write-Host "Hooks are not auto-merged — wire Cursor hooks to scripts/hook-chatter.ps1 if desired."
