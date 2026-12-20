# Set Cursor talk mode: chatty (default) or quiet (mute Cursor hook TTS only; Jarvis stays on).
# Usage:
#   set-talk-mode.ps1              # print current
#   set-talk-mode.ps1 quiet
#   set-talk-mode.ps1 chatty
param(
  [Parameter(Position = 0)]
  [ValidateSet("chatty", "quiet", "silent", "mute")]
  [string]$Mode
)

$ErrorActionPreference = "Stop"
$js = Join-Path (Split-Path -Parent $PSScriptRoot) "brain\talk-mode.mjs"
if (-not (Test-Path -LiteralPath $js)) {
  [Console]::Error.WriteLine("talk-mode.mjs missing")
  exit 1
}

if ([string]::IsNullOrWhiteSpace($Mode)) {
  & node.exe $js
  exit $LASTEXITCODE
}

$normalized = switch ($Mode.ToLowerInvariant()) {
  "silent" { "quiet" }
  "mute" { "quiet" }
  default { $Mode.ToLowerInvariant() }
}

& node.exe $js $normalized
exit $LASTEXITCODE
