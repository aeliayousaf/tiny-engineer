# Cursor hook wrapper: drive Tiny Engineer anim + occasional spoken chatter.
# Reads Cursor hook JSON from stdin, maps to a pose, POSTs /anim (HTTP),
# then maybe speaks a short line (rate-limited, background).
$ErrorActionPreference = "Continue"

$typingTools = [System.Collections.Generic.HashSet[string]]::new(
  [string[]]@(
    "Write", "StrReplace", "EditNotebook", "Delete", "Shell", "Task",
    "CallMcpTool", "CallDynamicTool", "TodoWrite", "GenerateImage",
    "TabWrite", "ApplyPatch", "EditFile"
  )
)
$readingTools = [System.Collections.Generic.HashSet[string]]::new(
  [string[]]@(
    "Read", "Grep", "Glob", "WebSearch", "WebFetch", "AwaitShell",
    "ReadLints", "SemanticSearch"
  )
)

$lines = @{
  thinking = @(
    "Hmm, thinking.",
    "Let me think about this.",
    "Interesting.",
    "One second while I reason this out.",
    "Hmm, what is the best approach."
  )
  reading = @(
    "Let me see what I can find.",
    "Taking a look.",
    "Reading through this.",
    "Okay, checking the files.",
    "Let me dig in."
  )
  typing = @(
    "Taking a look.",
    "Interesting.",
    "Hacking away.",
    "Wow, this is complex code.",
    "Working through it carefully.",
    "This might take a moment.",
    "Okay, writing this out.",
    "Almost there. Hang on."
  )
  ring = @(
    "Done.",
    "All set.",
    "That should do it.",
    "Finished.",
    "Okay, your turn."
  )
}

# Escalates if "Okay, checking the files." would otherwise repeat.
$checkingFilesLines = @(
  "Okay, checking the files.",
  "Still checking files...",
  "Hold on to your wig, still checking files."
)
$checkingFilesMarker = "Okay, checking the files."

# Spoken reactions for notable shell outcomes (build / test / commit / PR).
$shellLines = @{
  buildOk = @(
    "Build passed.",
    "Compile looks good.",
    "Nice clean build.",
    "Built successfully."
  )
  testOk = @(
    "Tests passed.",
    "All green.",
    "Tests look good.",
    "Suite is happy."
  )
  commitOk = @(
    "Commit landed.",
    "Files committed.",
    "Nice commit.",
    "Saved to git."
  )
  pushOk = @(
    "Pushed.",
    "Up on the remote.",
    "Push complete."
  )
  prOk = @(
    "Pull request merged.",
    "Merged. Ship it.",
    "PR is in."
  )
  buildFail = @(
    "Build failed. That one stung.",
    "Compile blew up.",
    "Build is unhappy.",
    "That build did not survive."
  )
  testFail = @(
    "Tests failed. Oof.",
    "Those tests did not enjoy that.",
    "Red tests. Awkward.",
    "The suite is roasting us."
  )
  commitFail = @(
    "Commit failed.",
    "Git said no to that commit.",
    "Commit did not land."
  )
  prFail = @(
    "Merge failed.",
    "That pull request did not merge.",
    "Merge bounced."
  )
}

# Chance 0-100 to sprinkle "Boss" into a spoken line (not every time).
$bossChance = 10

function Add-BossSometimes([string]$Text) {
  if ([string]::IsNullOrWhiteSpace($Text)) { return $Text }
  if ($Text -match '(?i)\bBoss\b') { return $Text }
  $roll = Get-Random -Minimum 1 -Maximum 101
  if ($roll -gt $bossChance) { return $Text }
  $t = $Text.Trim()
  if ($t.EndsWith('.')) {
    return $t.Substring(0, $t.Length - 1) + ", Boss."
  }
  if ($t.EndsWith('!') -or $t.EndsWith('?')) {
    return $t.Substring(0, $t.Length - 1) + ", Boss" + $t.Substring($t.Length - 1)
  }
  return "$t, Boss."
}

# Chance 0-100 that we attempt chatter when an event maps to that pose.
# typing speaks via talking pose so TTS does not stack on click samples.
$chance = @{ thinking = 70; reading = 55; typing = 45; ring = 100 }
# Minimum seconds between spoken lines.
$minGapSec = 12
# Keep reading/typing instead of switching to thinking for this long (seconds).
# Short enough that thinking fidget returns between tool bursts.
$workPoseHoldSec = 7
# Bell clip is ~2s; strike/reach needs a moment first. Speak only after it ends.
$ringBellSec = 2.5
# After bell + done TTS (~3s), settle into thinking ambient.
$ambientAfterRingSec = 8
# Longer ambient wait when the done line includes a task summary.
$ambientAfterSummarySec = 14
# Keep spoken summaries short enough for /play (~15 s).
$ringSummaryMaxChars = 160
$ambientAnim = "thinking"
$lastResponsePath = Join-Path $env:APPDATA "tiny-engineer\last-agent-response.json"
$shellReactionPath = Join-Path $env:APPDATA "tiny-engineer\shell-reaction.json"
# error.wav is ~2.2 s; speak the roast after it.
$errorSpeakDelaySec = 2.5
# Minimum gap between shell celebrations / roasts.
$shellReactionGapSec = 8
# After sitting idle this long (seconds), play one fart SFX (no loop — sleep must win).
$idleFartMinSec = 55
$idleFartMaxSec = 95
# After typing/reading with no new Cursor hooks, settle to thinking so sleep can count.
$settleToThinkingSec = 12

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

function Resolve-RobotUrl {
  if ($env:TINY_ENGINEER_URL) { return $env:TINY_ENGINEER_URL.TrimEnd("/") }
  $map = Read-UserEnvFile
  if ($map.ContainsKey("TINY_ENGINEER_URL") -and $map["TINY_ENGINEER_URL"]) {
    return $map["TINY_ENGINEER_URL"].TrimEnd("/")
  }
  return "http://tiny-engineer.local"
}

function Resolve-RobotToken {
  if ($env:TINY_ENGINEER_TOKEN) { return $env:TINY_ENGINEER_TOKEN }
  $map = Read-UserEnvFile
  if ($map.ContainsKey("TINY_ENGINEER_TOKEN") -and $map["TINY_ENGINEER_TOKEN"]) {
    return $map["TINY_ENGINEER_TOKEN"]
  }
  return $null
}

function Get-StatePath {
  return (Join-Path $env:APPDATA "tiny-engineer\anim-state.json")
}

function Read-AnimState {
  $path = Get-StatePath
  if (-not (Test-Path -LiteralPath $path)) {
    return @{ lastAnim = ""; lastUnix = 0 }
  }
  try {
    $s = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
    return @{
      lastAnim = [string]$s.lastAnim
      lastUnix = [int64]$s.lastUnix
    }
  }
  catch {
    return @{ lastAnim = ""; lastUnix = 0 }
  }
}

function Write-AnimState([string]$Anim) {
  $path = Get-StatePath
  try {
    $dir = Split-Path -Parent $path
    if (-not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    @{
      lastAnim = $Anim
      lastUnix = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    } | ConvertTo-Json | Set-Content -LiteralPath $path -Encoding utf8
  }
  catch {}
}

function Resolve-EffectiveToolName([object]$event) {
  if ($null -eq $event) { return "" }
  $tool = [string]$event.tool_name
  if (-not $tool) { return "" }

  if ($tool.StartsWith("MCP:")) {
    return "CallMcpTool"
  }

  $input = $event.tool_input
  if ($null -eq $input) { return $tool }

  # CallDynamicTool / nested MCP: prefer inner toolName
  if ($tool -eq "CallDynamicTool" -or $tool -eq "CallMcpTool") {
    foreach ($key in @("toolName", "tool_name", "name")) {
      try {
        $v = [string]$input.$key
        if ($v) { return $v }
      }
      catch {}
    }
    # PowerShell PSCustomObject from JSON may nest arguments differently
    try {
      if ($input.arguments -and $input.arguments.toolName) {
        return [string]$input.arguments.toolName
      }
    }
    catch {}
  }

  return $tool
}

function Get-ProjectDisplayName([object]$event) {
  if ($null -eq $event) { return $null }
  $roots = @()
  try {
    if ($event.workspace_roots) { $roots = @($event.workspace_roots) }
  }
  catch { $roots = @() }
  if ($roots.Count -eq 0) { return $null }

  $root = [string]$roots[0]
  if (-not $root) { return $null }
  $root = $root.Trim().TrimStart([char]0xFEFF, [char]0x200B, [char]0x27)
  # Cursor sometimes sends /c:/path/...
  if ($root -match '^/([A-Za-z]):/(.*)$') {
    $root = $Matches[1] + ":/" + $Matches[2]
  }
  $root = $root -replace '/', '\'
  $name = [IO.Path]::GetFileName($root.TrimEnd('\'))
  if (-not $name) { return $null }

  $name = $name -replace '[-_]+', ' '
  $name = [regex]::Replace($name, '([a-z])([A-Z])', '$1 $2')
  $name = [regex]::Replace($name, '([A-Z]+)([A-Z][a-z])', '$1 $2')
  return ($name -replace '\s+', ' ').Trim()
}

function Should-AnnounceProject([string]$project) {
  if (-not $project) { return $false }
  $path = Join-Path $env:APPDATA "tiny-engineer\project-greet.json"
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  $lastProject = ""
  $lastUnix = 0
  if (Test-Path -LiteralPath $path) {
    try {
      $s = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
      $lastProject = [string]$s.project
      $lastUnix = [int64]$s.lastUnix
    }
    catch {}
  }
  # Avoid double-speak when workspaceOpen + sessionStart both fire.
  if ($project -eq $lastProject -and ($now - $lastUnix) -lt 90) { return $false }
  try {
    $dir = Split-Path -Parent $path
    if (-not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    @{ project = $project; lastUnix = $now } | ConvertTo-Json |
      Set-Content -LiteralPath $path -Encoding utf8
  }
  catch {}
  return $true
}

function Save-LastAgentResponse([object]$event) {
  if ($null -eq $event) { return }
  $text = [string]$event.text
  if ([string]::IsNullOrWhiteSpace($text)) { return }
  try {
    $dir = Split-Path -Parent $lastResponsePath
    if (-not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    @{
      conversation_id = [string]$event.conversation_id
      generation_id = [string]$event.generation_id
      text = $text.Trim()
      savedUnix = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    } | ConvertTo-Json | Set-Content -LiteralPath $lastResponsePath -Encoding utf8
  }
  catch {}
}

function Read-LastAgentResponse([object]$event) {
  try {
    if (-not (Test-Path -LiteralPath $lastResponsePath)) { return $null }
    $raw = Get-Content -LiteralPath $lastResponsePath -Raw -ErrorAction Stop
    if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
    $s = $raw | ConvertFrom-Json
    if ($null -eq $s -or [string]::IsNullOrWhiteSpace([string]$s.text)) { return $null }
    $conv = [string]$event.conversation_id
    $savedConv = [string]$s.conversation_id
    if ($conv -and $savedConv -and ($conv -ne $savedConv)) { return $null }
    $age = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - [int64]$s.savedUnix
    if ($age -lt 0 -or $age -gt 900) { return $null }
    return [string]$s.text
  }
  catch {
    return $null
  }
}

function ConvertTo-SpeakableSummary([string]$Text) {
  if ([string]::IsNullOrWhiteSpace($Text)) { return $null }
  $t = $Text
  # Drop fenced code blocks and inline markup that TTS would mangle.
  $t = [regex]::Replace($t, '(?s)```.*?```', ' ')
  $t = [regex]::Replace($t, '`([^`]*)`', '$1')
  $t = [regex]::Replace($t, '\[([^\]]+)\]\([^)]+\)', '$1')
  $t = [regex]::Replace($t, '[*_#>~\[\]\|]', ' ')
  $t = [regex]::Replace($t, '\s+', ' ').Trim()
  if ([string]::IsNullOrWhiteSpace($t)) { return $null }

  # Prefer the first real sentence. Allow one short lead-in like "Done."
  $parts = [regex]::Split($t, '(?<=[.!?])\s+') | Where-Object { $_ -and $_.Trim().Length -gt 0 }
  $summary = ""
  foreach ($p in $parts) {
    $piece = $p.Trim()
    if (-not $summary) {
      $summary = $piece
      if ($piece.Length -gt 12) { break }
      continue
    }
    if (($summary.Length + 1 + $piece.Length) -le $ringSummaryMaxChars) {
      $summary = "$summary $piece"
    }
    break
  }

  if ([string]::IsNullOrWhiteSpace($summary)) { $summary = $t }
  if ($summary.Length -gt $ringSummaryMaxChars) {
    $cut = $summary.Substring(0, $ringSummaryMaxChars)
    $sp = $cut.LastIndexOf(' ')
    if ($sp -ge 40) { $cut = $cut.Substring(0, $sp) }
    $summary = $cut.TrimEnd('.', ',', ';', ':', '-', ' ') + "."
  }
  if ($summary -notmatch '[.!?]$') { $summary = "$summary." }
  return $summary
}

function Pick-ShellLine([string]$Key) {
  $pool = $shellLines[$Key]
  if ($null -eq $pool -or $pool.Count -eq 0) { return $null }
  return (Add-BossSometimes ($pool[(Get-Random -Minimum 0 -Maximum $pool.Count)]))
}

function Get-ShellCommandText([object]$event) {
  if ($null -eq $event) { return "" }
  if ($event.PSObject.Properties.Name -contains "command" -and $event.command) {
    return [string]$event.command
  }
  $input = $event.tool_input
  if ($null -ne $input) {
    if ($input -is [string]) {
      try { $input = $input | ConvertFrom-Json } catch { $input = $null }
    }
    if ($null -ne $input -and $input.command) { return [string]$input.command }
  }
  return ""
}

function Get-ShellOutputText([object]$event) {
  if ($null -eq $event) { return "" }
  if ($event.PSObject.Properties.Name -contains "output" -and $null -ne $event.output) {
    return [string]$event.output
  }
  $out = $event.tool_output
  if ($null -eq $out) { return "" }
  if ($out -is [string]) {
    $raw = $out
    try {
      $parsed = $out | ConvertFrom-Json
      $out = $parsed
    }
    catch {
      return $raw
    }
  }
  foreach ($k in @("output", "stdout", "stderr")) {
    if ($out.PSObject.Properties.Name -contains $k -and $null -ne $out.$k) {
      return [string]$out.$k
    }
  }
  return ""
}

function Get-ShellExitCode([object]$event) {
  if ($null -eq $event) { return $null }
  foreach ($k in @("exit_code", "exitCode")) {
    if ($event.PSObject.Properties.Name -contains $k -and $null -ne $event.$k -and "$($event.$k)" -ne "") {
      try { return [int]$event.$k } catch { }
    }
  }
  $out = $event.tool_output
  if ($null -eq $out) { return $null }
  if ($out -is [string]) {
    try { $out = $out | ConvertFrom-Json } catch { return $null }
  }
  foreach ($k in @("exitCode", "exit_code")) {
    if ($out.PSObject.Properties.Name -contains $k -and $null -ne $out.$k -and "$($out.$k)" -ne "") {
      try { return [int]$out.$k } catch { }
    }
  }
  return $null
}

function Get-ShellKind([string]$Command) {
  if ([string]::IsNullOrWhiteSpace($Command)) { return $null }
  $c = $Command.ToLowerInvariant()
  if ($c -match '(^|\s)(--help|-h)(\s|$)') { return $null }
  if ($c -match '--dry-run|\bdry-run\b') { return $null }

  if ($c -match '\bgh\s+pr\s+merge\b') { return "pr" }
  if ($c -match '\bgit\s+push\b') { return "push" }
  if ($c -match '\bgit\s+commit\b') { return "commit" }

  if ($c -match '\b(pio\s+test|npm\s+test|npm\s+run\s+test|pnpm\s+test|yarn\s+test|pytest\b|cargo\s+test|go\s+test|dotnet\s+test|vitest\b|jest\b|mocha\b|ctest\b)\b') {
    return "test"
  }
  if ($c -match '\b(pio\s+run|npm\s+run\s+build|npm\s+run\s+lint|pnpm\s+run\s+build|yarn\s+build|cargo\s+build|dotnet\s+build|cmake\s+--build|msbuild\b|gradlew?\b.*\b(build|assemble))\b') {
    return "build"
  }
  return $null
}

function Test-ShellOutputFailed([string]$Kind, [string]$Output) {
  if ([string]::IsNullOrWhiteSpace($Output)) { return $false }
  if ($Output -match '(?im)^(FAIL|FAILED|ERROR|Error:|fatal:|npm ERR!)') { return $true }
  if ($Output -match '(?i)\b(tests?\s+failed|failed\s+tests?|build\s+failed|compilation\s+failed|\[FAILED\]|AssertionError|Traceback \(most recent call last\))') {
    return $true
  }
  if ($Kind -eq "test" -and $Output -match '(?i)\b(\d+\s+failed|failing\s+tests?|FAIL\s)') { return $true }
  if ($Kind -eq "build" -and $Output -match '(?i)\b(error\s+[A-Z]{1,3}\d+|FAILED\b)') { return $true }
  if ($Kind -eq "commit" -and $Output -match '(?i)\b(nothing to commit|commit failed|not a git repository|conflict)\b') { return $true }
  if ($Kind -eq "pr" -and $Output -match '(?i)\b(merge failed|not mergeable|refusing to merge|conflict)\b') { return $true }
  if ($Kind -eq "push" -and $Output -match '(?i)\b(rejected|failed to push|permission denied)\b') { return $true }
  return $false
}

function Test-ShellOutputSucceeded([string]$Kind, [string]$Output) {
  if ([string]::IsNullOrWhiteSpace($Output)) { return $false }
  switch ($Kind) {
    "test" {
      return [bool]($Output -match '(?i)\b(all tests? passed|tests?\s+passed|passing|ok\b|✓|✔|PASS\b|\[SUCCESS\])')
    }
    "build" {
      return [bool]($Output -match '(?i)\b(SUCCESS|built successfully|compiled successfully|build succeeded|lint passed|\[SUCCESS\])')
    }
    "commit" {
      return [bool]($Output -match '(?i)(\[[^\]]+\s+[0-9a-f]{7,}\]|files? changed|insertions?\(|create mode)')
    }
    "push" {
      return [bool]($Output -match '(?i)\b(->|pushed|new branch|up-to-date|everything up-to-date)\b')
    }
    "pr" {
      return [bool]($Output -match '(?i)\b(merged|pull request.*merged)\b')
    }
    default { return $false }
  }
}

function Test-ShellReactionAllowed([string]$Key) {
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  try {
    if (Test-Path -LiteralPath $shellReactionPath) {
      $s = Get-Content -LiteralPath $shellReactionPath -Raw | ConvertFrom-Json
      if (($now - [int64]$s.lastUnix) -lt $shellReactionGapSec) { return $false }
      if ($Key -and $s.key -eq $Key -and ($now - [int64]$s.lastUnix) -lt 60) { return $false }
    }
  }
  catch {}
  try {
    $dir = Split-Path -Parent $shellReactionPath
    if (-not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    @{ key = $Key; lastUnix = $now } | ConvertTo-Json |
      Set-Content -LiteralPath $shellReactionPath -Encoding utf8
  }
  catch {}
  return $true
}

function Get-ChatterStatePath {
  return (Join-Path $env:APPDATA "tiny-engineer\chatter-state.json")
}

function Read-ChatterState {
  $path = Get-ChatterStatePath
  if (-not (Test-Path -LiteralPath $path)) {
    return @{ lastSpeakUnix = 0; lastAnim = ""; checkingFilesStep = 0; lastContentKey = "" }
  }
  try {
    $s = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
    return @{
      lastSpeakUnix = [int64]$s.lastSpeakUnix
      lastAnim = [string]$s.lastAnim
      checkingFilesStep = $(if ($null -ne $s.checkingFilesStep) { [int]$s.checkingFilesStep } else { 0 })
      lastContentKey = $(if ($null -ne $s.lastContentKey) { [string]$s.lastContentKey } else { "" })
    }
  }
  catch {
    return @{ lastSpeakUnix = 0; lastAnim = ""; checkingFilesStep = 0; lastContentKey = "" }
  }
}

function Write-ChatterState([hashtable]$State) {
  try {
    $path = Get-ChatterStatePath
    $dir = Split-Path -Parent $path
    if (-not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    @{
      lastSpeakUnix = [int64]$State.lastSpeakUnix
      lastAnim = [string]$State.lastAnim
      checkingFilesStep = [int]$State.checkingFilesStep
      lastContentKey = [string]$State.lastContentKey
    } | ConvertTo-Json | Set-Content -LiteralPath $path -Encoding utf8
  }
  catch {}
}

function Get-ChatterLockPath {
  return (Join-Path $env:APPDATA "tiny-engineer\chatter.lock")
}

# Exclusive lock so parallel Cursor hooks cannot both pass the speak gap check.
function Enter-ChatterLock {
  $lockPath = Get-ChatterLockPath
  $dir = Split-Path -Parent $lockPath
  if (-not (Test-Path -LiteralPath $dir)) {
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
  }
  for ($i = 0; $i -lt 40; $i++) {
    try {
      return [System.IO.File]::Open(
        $lockPath,
        [System.IO.FileMode]::OpenOrCreate,
        [System.IO.FileAccess]::ReadWrite,
        [System.IO.FileShare]::None
      )
    }
    catch {
      Start-Sleep -Milliseconds 25
    }
  }
  return $null
}

function Get-SpeakContentKey([string]$Text) {
  if ([string]::IsNullOrWhiteSpace($Text)) { return "" }
  $norm = ($Text.ToLowerInvariant() -replace '\s+', ' ').Trim()
  if ($norm.Length -gt 96) { $norm = $norm.Substring(0, 96) }
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($norm)
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $hash = $sha.ComputeHash($bytes)
    return ([System.BitConverter]::ToString($hash)).Replace("-", "").Substring(0, 16)
  }
  finally {
    $sha.Dispose()
  }
}

function Mark-ChatterCooldown([string]$Anim) {
  $state = Read-ChatterState
  $state.lastSpeakUnix = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  $state.lastAnim = $Anim
  if ($Anim -ne "reading") {
    $state.checkingFilesStep = 0
  }
  Write-ChatterState $state
}

function Pick-ReadingLine {
  $state = Read-ChatterState
  $step = [Math]::Max(0, [int]$state.checkingFilesStep)
  $pool = $lines["reading"]
  $picked = $pool[(Get-Random -Minimum 0 -Maximum $pool.Count)]

  # Mid-sequence: keep escalating instead of replaying the opener.
  if ($step -ge 1 -and $step -le 2) {
    $idx = [Math]::Min($step, $checkingFilesLines.Count - 1)
    $line = $checkingFilesLines[$idx]
    $state.checkingFilesStep = if ($idx -ge ($checkingFilesLines.Count - 1)) { 0 } else { $idx + 1 }
    $state.lastSpeakUnix = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    $state.lastAnim = "reading"
    Write-ChatterState $state
    return $line
  }

  if ($picked -eq $checkingFilesMarker) {
    $line = $checkingFilesLines[0]
    $state.checkingFilesStep = 1
    $state.lastSpeakUnix = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    $state.lastAnim = "reading"
    Write-ChatterState $state
    return $line
  }

  $state.checkingFilesStep = 0
  $state.lastSpeakUnix = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  $state.lastAnim = "reading"
  Write-ChatterState $state
  return $picked
}

function Get-EventFileHint([object]$event) {
  if ($null -eq $event) { return "" }
  $input = $event.tool_input
  if ($null -eq $input) {
    try {
      if ($event.file_path) { return [string]$event.file_path }
    } catch {}
    return ""
  }
  foreach ($key in @("path", "file_path", "filePath", "target_file", "file", "glob", "pattern", "query")) {
    try {
      $v = [string]$input.$key
      if (-not [string]::IsNullOrWhiteSpace($v)) {
        $leaf = Split-Path -Leaf $v -ErrorAction SilentlyContinue
        if ($leaf) { return $leaf }
        return $v.Trim()
      }
    } catch {}
  }
  return ""
}

function Get-ThoughtText([object]$event) {
  if ($null -eq $event) { return "" }
  try {
    $t = [string]$event.text
    if (-not [string]::IsNullOrWhiteSpace($t)) { return $t.Trim() }
  } catch {}
  return ""
}

function ConvertTo-QuickThoughtLine([string]$Text) {
  # Fast path: first sentence of a short agent thought, cleaned for TTS.
  if ([string]::IsNullOrWhiteSpace($Text)) { return $null }
  $t = [regex]::Replace($Text, '(?s)```.*?```', ' ')
  $t = [regex]::Replace($t, '`([^`]*)`', '$1')
  $t = [regex]::Replace($t, '\[([^\]]*)\]\([^)]*\)', '$1')
  $t = [regex]::Replace($t, '[*_#>`]+', ' ')
  $t = [regex]::Replace($t, '\s+', ' ').Trim()
  if ([string]::IsNullOrWhiteSpace($t)) { return $null }
  $m = [regex]::Match($t, '^(.{12,160}?[.!?])(\s|$)')
  if ($m.Success) { $t = $m.Groups[1].Value.Trim() }
  elseif ($t.Length -gt 140) {
    $cut = $t.Substring(0, 137)
    $sp = $cut.LastIndexOf(' ')
    if ($sp -ge 40) { $cut = $cut.Substring(0, $sp) }
    $t = $cut.Trim() + "…"
  }
  if ($t -notmatch '[.!?…]$') { $t = "$t." }
  return $t
}

function Invoke-SmartChatterLine {
  param(
    [Parameter(Mandatory = $true)][string]$Stage,
    [string]$Context = "",
    [string]$Tool = "",
    [string]$File = ""
  )
  $script = Join-Path $env:USERPROFILE ".cursor\skills\tiny-engineer-play\brain\chatter-line.mjs"
  if (-not (Test-Path -LiteralPath $script)) { return $null }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return $null }

  $payload = @{
    stage = $Stage
    context = $Context
    tool = $Tool
    file = $File
  } | ConvertTo-Json -Compress

  try {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = "node.exe"
    $psi.Arguments = "`"$script`""
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $p = [System.Diagnostics.Process]::Start($psi)
    $p.StandardInput.Write($payload)
    $p.StandardInput.Close()
    if (-not $p.WaitForExit(4000)) {
      try { $p.Kill() } catch {}
      return $null
    }
    $line = ($p.StandardOutput.ReadToEnd() | Out-String).Trim()
    if ([string]::IsNullOrWhiteSpace($line)) { return $null }
    if ($line.Length -gt 160) { $line = $line.Substring(0, 157).Trim() + "…" }
    return $line
  }
  catch {
    return $null
  }
}

function Get-SmartOrCannedLine {
  param(
    [Parameter(Mandatory = $true)][string]$Stage,
    [object]$Event = $null,
    [string]$Tool = ""
  )
  $thought = ""
  $file = ""
  if ($null -ne $Event) {
    if ([string]$Event.hook_event_name -eq "afterAgentThought") {
      $thought = Get-ThoughtText $Event
    }
    $file = Get-EventFileHint $Event
  }

  $context = $thought
  if (-not $context -and $file) {
    $context = if ($Tool) { "$Tool · $file" } else { $file }
  }
  elseif (-not $context -and $Tool) {
    $context = $Tool
  }

  # Prefer GPT when we have real context (especially agent thoughts).
  if (-not [string]::IsNullOrWhiteSpace($context)) {
    $smart = Invoke-SmartChatterLine -Stage $Stage -Context $context -Tool $Tool -File $file
    if ($smart) { return (Add-BossSometimes $smart) }
    if ($Stage -eq "thinking" -and $thought) {
      $quick = ConvertTo-QuickThoughtLine $thought
      if ($quick) { return (Add-BossSometimes $quick) }
    }
  }

  if ($Stage -eq "reading") {
    return (Add-BossSometimes (Pick-ReadingLine))
  }
  $pool = $lines[$Stage]
  if ($null -eq $pool -or $pool.Count -eq 0) { return $null }
  return (Add-BossSometimes ($pool[(Get-Random -Minimum 0 -Maximum $pool.Count)]))
}

function Get-ShellReaction([object]$event) {
  $command = Get-ShellCommandText $event
  $kind = Get-ShellKind $command
  if (-not $kind) { return $null }

  $exitCode = Get-ShellExitCode $event
  $output = Get-ShellOutputText $event
  $ok = $null
  if ($null -ne $exitCode) {
    $ok = ($exitCode -eq 0)
  }
  else {
    if (Test-ShellOutputFailed $kind $output) { $ok = $false }
    elseif (Test-ShellOutputSucceeded $kind $output) { $ok = $true }
    else { return $null }
  }

  $lineKey = switch ($kind) {
    "build" { if ($ok) { "buildOk" } else { "buildFail" } }
    "test" { if ($ok) { "testOk" } else { "testFail" } }
    "commit" { if ($ok) { "commitOk" } else { "commitFail" } }
    "push" { if ($ok) { "pushOk" } else { "commitFail" } }
    "pr" { if ($ok) { "prOk" } else { "prFail" } }
    default { $null }
  }
  if (-not $lineKey) { return $null }

  $line = Pick-ShellLine $lineKey
  if (-not $line) { return $null }

  $anim = $null
  $delay = 0
  if ($ok) {
    if ($kind -eq "commit" -or $kind -eq "push" -or $kind -eq "pr") {
      $anim = "ring"
      $delay = $ringBellSec
    }
  }
  else {
    if ($kind -eq "test" -or $kind -eq "build") {
      $anim = "error"
      $delay = $errorSpeakDelaySec
    }
    elseif ($kind -eq "commit" -or $kind -eq "push" -or $kind -eq "pr") {
      $anim = "abort"
      $delay = 1
    }
  }

  $dedupe = ("{0}|{1}|{2}" -f $kind, $(if ($ok) { "ok" } else { "fail" }), ($command.GetHashCode()))
  if (-not (Test-ShellReactionAllowed $dedupe)) { return $null }

  return @{
    kind = $kind
    ok = $ok
    anim = $anim
    delay = $delay
    line = $line
  }
}

function Get-RingSpeakLine([object]$event) {
  $raw = Read-LastAgentResponse $event
  $summary = ConvertTo-SpeakableSummary $raw
  if ($summary) {
    $summary = [regex]::Replace($summary, '(?i)^done[.!]?\s*', '').Trim()
    if ([string]::IsNullOrWhiteSpace($summary)) {
      return (Add-BossSometimes "Done.")
    }
    if ($summary -notmatch '[.!?]$') { $summary = "$summary." }
    return (Add-BossSometimes "Done. $summary")
  }
  $pool = $lines["ring"]
  return (Add-BossSometimes ($pool[(Get-Random -Minimum 0 -Maximum $pool.Count)]))
}

function New-CursorDebugTurnId {
  $stamp = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds().ToString("x")
  $rand = Get-Random -Maximum 0xffff
  return "cursor-$stamp-$rand"
}

function Emit-TeDebug {
  param(
    [Parameter(Mandatory = $true)][string]$TurnId,
    [Parameter(Mandatory = $true)][string]$Stage,
    [string]$Status = "start",
    [hashtable]$Detail = @{}
  )
  try {
    if (-not $Detail.ContainsKey("source")) { $Detail["source"] = "cursor" }
    $payload = @{
      turnId = $TurnId
      stage  = $Stage
      status = $Status
      source = "cursor"
      t      = [int64]([DateTimeOffset]::Now.ToUnixTimeMilliseconds())
      detail = $Detail
    } | ConvertTo-Json -Compress -Depth 6
    $tmp = Join-Path $env:TEMP ("te-debug-" + [guid]::NewGuid().ToString("N") + ".json")
    Set-Content -LiteralPath $tmp -Value $payload -Encoding utf8
    Start-Process -WindowStyle Hidden -FilePath "curl.exe" -ArgumentList @(
      "--silent", "--max-time", "1",
      "-X", "POST",
      "http://127.0.0.1:8766/event",
      "-H", "Content-Type: application/json",
      "--data-binary", "@$tmp"
    ) | Out-Null
    Start-Process -WindowStyle Hidden -FilePath "powershell.exe" -ArgumentList @(
      "-NoProfile", "-Command",
      "Start-Sleep -Milliseconds 800; Remove-Item -LiteralPath '$($tmp.Replace("'","''"))' -Force -ErrorAction SilentlyContinue"
    ) | Out-Null
  }
  catch {}
}

function Start-SpeakLine([string]$Text, [string]$SpeakAnim, [int]$DelaySec = 0, [string]$TurnId = "") {
  $speakScript = Join-Path $env:USERPROFILE ".cursor\skills\tiny-engineer-play\scripts\speak.ps1"
  if (-not (Test-Path -LiteralPath $speakScript)) { return }
  $speakScriptSafe = $speakScript.Replace("'", "''")
  $lineSafe = $Text.Replace("'", "''")
  $speakAnimSafe = $SpeakAnim.Replace("'", "''")
  $delay = [Math]::Max(0, $DelaySec)
  $tid = if ($TurnId) { $TurnId } else { New-CursorDebugTurnId }
  $tidSafe = $tid.Replace("'", "''")
  $prefix = "`$env:TINY_ENGINEER_DEBUG_TURN='$tidSafe'; `$env:TINY_ENGINEER_DEBUG_SOURCE='cursor'; "
  $cmd = if ($delay -gt 0) {
    "${prefix}Start-Sleep -Seconds $delay; & '$speakScriptSafe' '$lineSafe' '$speakAnimSafe'"
  }
  else {
    "${prefix}& '$speakScriptSafe' '$lineSafe' '$speakAnimSafe'"
  }
  Start-Process -WindowStyle Hidden -FilePath "powershell.exe" -ArgumentList @(
    "-NoProfile",
    "-ExecutionPolicy", "Bypass",
    "-Command", $cmd
  ) | Out-Null
  return $tid
}

function Get-AnimFromEvent([object]$event) {
  if ($null -eq $event) { return $null }

  $name = [string]$event.hook_event_name
  if (-not $name) { return $null }

  # sessionStart / workspaceOpen often lack generation_id — still drive a pose.
  $idExempt = ($name -eq "sessionStart" -or $name -eq "workspaceOpen")
  if (-not $idExempt) {
    if ($event.conversation_id -eq "" -or $event.generation_id -eq "") { return $null }
  }

  if ($name -eq "preToolUse") {
    $tool = Resolve-EffectiveToolName $event
    if ($readingTools.Contains($tool)) { return "reading" }
    if ($typingTools.Contains($tool)) { return "typing" }
    # Unresolved CallDynamicTool: prefer typing so edits/MCP still move the hands
    $raw = [string]$event.tool_name
    if ($raw -eq "CallDynamicTool" -or $raw -eq "CallMcpTool" -or $raw.StartsWith("MCP:")) {
      return "typing"
    }
    return $null
  }

  if ($name -eq "stop") {
    $status = [string]$event.status
    if ($status -eq "aborted") { return "abort" }
    if ($status -eq "error") { return "error" }
    return "ring"
  }

  switch ($name) {
    "sessionStart" { return "thinking" }
    "workspaceOpen" { return "thinking" }
    "beforeSubmitPrompt" { return "reading" }
    "beforeReadFile" { return "reading" }
    "afterAgentThought" { return "thinking" }
    "preCompact" { return "thinking" }
    "beforeShellExecution" { return "typing" }
    "afterShellExecution" { return "typing" }
    "beforeMCPExecution" { return "typing" }
    "afterMCPExecution" { return "typing" }
    "subagentStart" { return "typing" }
    "afterFileEdit" { return "typing" }
    "postToolUseFailure" { return "none" }
    default { return $null }
  }
}

function Protect-WorkPose([string]$anim) {
  if ($anim -ne "thinking") { return $anim }
  $state = Read-AnimState
  if ($state.lastAnim -ne "reading" -and $state.lastAnim -ne "typing") { return $anim }
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  if (($now - [int64]$state.lastUnix) -gt $workPoseHoldSec) { return $anim }
  # Refresh the active work pose instead of stealing focus with thinking.
  return [string]$state.lastAnim
}

function Send-RobotAnim([string]$Anim) {
  if (-not $Anim) { return $false }
  $robotUrl = Resolve-RobotUrl
  $token = Resolve-RobotToken
  $playUrl = "$robotUrl/anim?name=$([uri]::EscapeDataString($Anim))"
  $curlArgs = @(
    "--silent", "--show-error",
    "--connect-timeout", "2",
    "--max-time", "5",
    "-X", "POST",
    "-H", "Content-Type: application/json",
    "-d", "{}",
    "-o", "NUL",
    "-w", "%{http_code}"
  )
  if ($token) {
    $curlArgs += @("-H", "Authorization: Bearer $token")
  }
  $curlArgs += $playUrl
  try {
    $code = & curl.exe @curlArgs 2>$null
    if ($code -match '^2\d\d$') {
      if ($Anim -eq "reading" -or $Anim -eq "typing" -or $Anim -eq "thinking" -or $Anim -eq "talking") {
        Write-AnimState $Anim
      }
      elseif ($Anim -eq "ring" -or $Anim -eq "none" -or $Anim -eq "abort" -or $Anim -eq "error") {
        Write-AnimState $Anim
      }
      return $true
    }
  }
  catch {}
  return $false
}

function Get-SettlePath {
  return (Join-Path $env:APPDATA "tiny-engineer\settle-thinking.json")
}

function Start-AmbientFidget([int]$DelaySec) {
  # Thinking: head drifts between poses (looks around).
  $robotUrl = Resolve-RobotUrl
  $token = Resolve-RobotToken
  $pose = $ambientAnim
  $tmp = Join-Path $env:TEMP ("te-ambient-" + [guid]::NewGuid().ToString("N") + ".ps1")
  $tokenLiteral = if ($token) { $token.Replace("'", "''") } else { "" }
  $urlLiteral = ($robotUrl.TrimEnd("/") + "/anim?name=$pose").Replace("'", "''")
  $musicStateLiteral = (Join-Path $env:TEMP "te-music-dancing.json").Replace("'", "''")
  @(
    "Start-Sleep -Seconds $DelaySec"
    "try {"
    "  if (Test-Path -LiteralPath '$musicStateLiteral') {"
    "    `$m = Get-Content -LiteralPath '$musicStateLiteral' -Raw | ConvertFrom-Json"
    "    if (`$m.dancing -and (([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - [double]`$m.ts) -lt 25)) { exit 0 }"
    "  }"
    "} catch {}"
    "`$curlArgs = @('--silent','--connect-timeout','2','--max-time','5','-X','POST','-H','Content-Type: application/json','-d','{}')"
    $(if ($token) { "`$curlArgs += @('-H', 'Authorization: Bearer $tokenLiteral')" } else { "" })
    "`$curlArgs += '$urlLiteral'"
    "& curl.exe @curlArgs | Out-Null"
    "Remove-Item -LiteralPath `$MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue"
  ) | Where-Object { $_ -ne "" } | Set-Content -LiteralPath $tmp -Encoding utf8

  Start-Process -WindowStyle Hidden -FilePath "powershell.exe" -ArgumentList @(
    "-NoProfile",
    "-ExecutionPolicy", "Bypass",
    "-File", $tmp
  ) | Out-Null
}

function Start-SettleToThinking {
  # Debounce: only the latest settle token may POST thinking after quiet work.
  $path = Get-SettlePath
  $token = [guid]::NewGuid().ToString("N")
  try {
    $dir = Split-Path -Parent $path
    if (-not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    @{
      token = $token
      lastUnix = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    } | ConvertTo-Json | Set-Content -LiteralPath $path -Encoding utf8
  }
  catch { return }

  $robotUrl = Resolve-RobotUrl
  $robotToken = Resolve-RobotToken
  $pose = $ambientAnim
  $delay = [Math]::Max(5, [int]$settleToThinkingSec)
  $tmp = Join-Path $env:TEMP ("te-settle-" + $token + ".ps1")
  $pathLiteral = $path.Replace("'", "''")
  $tokenLiteral = $token.Replace("'", "''")
  $authLiteral = if ($robotToken) { $robotToken.Replace("'", "''") } else { "" }
  $urlLiteral = ($robotUrl.TrimEnd("/") + "/anim?name=$pose").Replace("'", "''")
  $animStateLiteral = (Get-StatePath).Replace("'", "''")
  $musicStateLiteral = (Join-Path $env:TEMP "te-music-dancing.json").Replace("'", "''")
  @(
    "Start-Sleep -Seconds $delay"
    "try {"
    "  if (Test-Path -LiteralPath '$musicStateLiteral') {"
    "    `$m = Get-Content -LiteralPath '$musicStateLiteral' -Raw | ConvertFrom-Json"
    "    if (`$m.dancing -and (([DateTimeOffset]::UtcNow.ToUnixTimeSeconds() - [double]`$m.ts) -lt 25)) { exit 0 }"
    "  }"
    "  if (-not (Test-Path -LiteralPath '$pathLiteral')) { exit 0 }"
    "  `$s = Get-Content -LiteralPath '$pathLiteral' -Raw | ConvertFrom-Json"
    "  if ([string]`$s.token -ne '$tokenLiteral') { exit 0 }"
    "  if (Test-Path -LiteralPath '$animStateLiteral') {"
    "    `$a = Get-Content -LiteralPath '$animStateLiteral' -Raw | ConvertFrom-Json"
    "    `$anim = [string]`$a.lastAnim"
    "    if (`$anim -eq 'typing' -or `$anim -eq 'reading') {"
    "      `$curlArgs = @('--silent','--connect-timeout','2','--max-time','5','-X','POST','-H','Content-Type: application/json','-d','{}')"
    $(if ($robotToken) { "      `$curlArgs += @('-H', 'Authorization: Bearer $authLiteral')" } else { "" })
    "      `$curlArgs += '$urlLiteral'"
    "      & curl.exe @curlArgs | Out-Null"
    "      try {"
    "        @{ lastAnim = '$pose'; lastUnix = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds() } |"
    "          ConvertTo-Json | Set-Content -LiteralPath '$animStateLiteral' -Encoding utf8"
    "      } catch {}"
    "    }"
    "  }"
    "} catch {}"
    "Remove-Item -LiteralPath `$MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue"
  ) | Where-Object { $_ -ne "" } | Set-Content -LiteralPath $tmp -Encoding utf8

  Start-Process -WindowStyle Hidden -FilePath "powershell.exe" -ArgumentList @(
    "-NoProfile",
    "-ExecutionPolicy", "Bypass",
    "-File", $tmp
  ) | Out-Null
}

function Cancel-IdleFart {
  $path = Join-Path $env:APPDATA "tiny-engineer\idle-fart.json"
  try {
    $dir = Split-Path -Parent $path
    if (-not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    @{
      token = ("cancel-" + [guid]::NewGuid().ToString("N"))
      lastUnix = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    } | ConvertTo-Json | Set-Content -LiteralPath $path -Encoding utf8
  }
  catch {}
}

function Start-IdleFartSchedule {
  # Idle fart/burp disabled — keep Cancel so any leftover timer dies.
  Cancel-IdleFart
  return
  $script = Join-Path $env:USERPROFILE ".cursor\skills\tiny-engineer-play\scripts\idle-fart.ps1"
  if (-not (Test-Path -LiteralPath $script)) { return }

  $token = [guid]::NewGuid().ToString("N")
  $path = Join-Path $env:APPDATA "tiny-engineer\idle-fart.json"
  try {
    $dir = Split-Path -Parent $path
    if (-not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    @{
      token = $token
      lastUnix = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    } | ConvertTo-Json | Set-Content -LiteralPath $path -Encoding utf8
  }
  catch { return }

  $delay = Get-Random -Minimum $idleFartMinSec -Maximum ($idleFartMaxSec + 1)
  Start-Process -WindowStyle Hidden -FilePath "powershell.exe" -ArgumentList @(
    "-NoProfile",
    "-ExecutionPolicy", "Bypass",
    "-File", $script,
    "-Token", $token,
    "-FirstDelaySec", "$delay"
  ) | Out-Null
}

function Get-TalkMode {
  $envMode = [Environment]::GetEnvironmentVariable("TINY_ENGINEER_TALK_MODE")
  if ([string]::IsNullOrWhiteSpace($envMode)) {
    $map = Read-UserEnvFile
    if ($map.ContainsKey("TINY_ENGINEER_TALK_MODE")) {
      $envMode = [string]$map["TINY_ENGINEER_TALK_MODE"]
    }
  }
  if (-not [string]::IsNullOrWhiteSpace($envMode)) {
    $m = $envMode.Trim().ToLowerInvariant()
    if ($m -in @("quiet", "silent", "mute", "off")) { return "quiet" }
    if ($m -in @("chatty", "loud", "on", "talk")) { return "chatty" }
  }
  $path = Join-Path $env:APPDATA "tiny-engineer\talk-mode"
  if (Test-Path -LiteralPath $path) {
    try {
      $raw = (Get-Content -LiteralPath $path -Raw).Trim().ToLowerInvariant()
      if ($raw -in @("quiet", "silent", "mute", "off")) { return "quiet" }
      if ($raw -in @("chatty", "loud", "on", "talk")) { return "chatty" }
    }
    catch {}
  }
  return "chatty"
}

function Test-QuietMode {
  return (Get-TalkMode) -eq "quiet"
}

function Should-Chatter([string]$anim, [switch]$Force, [string]$ContentKey = "") {
  if (Test-QuietMode) { return $false }
  if (-not $lines.ContainsKey($anim) -and -not $Force) { return $false }
  if (-not $chance.ContainsKey($anim) -and -not $Force) { return $false }

  $lockStream = Enter-ChatterLock
  # Fail closed for speak: without the lock, parallel hooks race and double-talk.
  if ($null -eq $lockStream) { return $false }
  try {
    $work = Read-AnimState
    # Brief mute after a typing pose starts so the first clicks land before TTS.
    if (-not $Force -and $work.lastAnim -eq "typing" -and $anim -ne "typing") {
      $nowEarly = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
      if (($nowEarly - [int64]$work.lastUnix) -lt 4) { return $false }
    }

    $state = Read-ChatterState
    $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    # Thoughts can speak a bit more often than generic chatter.
    $gap = if ($Force) { [Math]::Max(6, [int]($minGapSec * 0.6)) } else { $minGapSec }
    if (($now - [int64]$state.lastSpeakUnix) -lt $gap) { return $false }

    # Same thought / line fingerprint within a short window = Cursor double-fired.
    if ($ContentKey -and $state.lastContentKey -eq $ContentKey -and
      (($now - [int64]$state.lastSpeakUnix) -lt [Math]::Max(20, $gap * 2))) {
      return $false
    }

    # Mid checking-files sequence: keep going once started (still rate-limited).
    if ($anim -eq "reading" -and [int]$state.checkingFilesStep -ge 1 -and [int]$state.checkingFilesStep -le 2) {
      if ($ContentKey) { $state.lastContentKey = $ContentKey }
      $state.lastSpeakUnix = $now
      $state.lastAnim = $anim
      Write-ChatterState $state
      return $true
    }

    if (-not $Force) {
      $roll = Get-Random -Minimum 1 -Maximum 101
      if ($roll -gt [int]$chance[$anim]) { return $false }
    }

    $state.lastSpeakUnix = $now
    $state.lastAnim = $anim
    if ($ContentKey) { $state.lastContentKey = $ContentKey }
    if ($anim -ne "reading") {
      $state.checkingFilesStep = 0
    }
    Write-ChatterState $state

    return $true
  }
  finally {
    $lockStream.Dispose()
  }
}

# 1) Read hook payload
$stdinText = [Console]::In.ReadToEnd()
if ($null -eq $stdinText) { $stdinText = "" }

$event = $null
try {
  if ($stdinText.Trim().Length -gt 0) {
    $event = $stdinText | ConvertFrom-Json
  }
}
catch {
  $event = $null
}

$hookName = if ($event) { [string]$event.hook_event_name } else { "" }
$script:TeDebugTurnId = New-CursorDebugTurnId
$toolName = if ($event) { [string]$event.tool_name } else { "" }
Emit-TeDebug -TurnId $script:TeDebugTurnId -Stage "cursor" -Status "start" -Detail @{
  hook   = $hookName
  tool   = $toolName
  source = "cursor"
}

# Final assistant text arrives here (not on stop). Save it for the ring line.
if ($hookName -eq "afterAgentResponse") {
  Save-LastAgentResponse $event
  Emit-TeDebug -TurnId $script:TeDebugTurnId -Stage "cursor" -Status "end" -Detail @{
    hook = $hookName
    note = "response saved"
  }
  exit 0
}

# Celebrate / roast notable shell outcomes (build, test, commit, PR merge).
$isShellOutcome =
  ($hookName -eq "afterShellExecution") -or
  (
    ($hookName -eq "postToolUse" -or $hookName -eq "postToolUseFailure") -and
    (
      ([string]$event.tool_name -eq "Shell") -or
      ([string]$event.tool_name -eq "Bash")
    )
  )
if ($isShellOutcome) {
  $reaction = Get-ShellReaction $event
  if ($null -ne $reaction) {
    Cancel-IdleFart
    if ($reaction.anim) {
      Emit-TeDebug -TurnId $script:TeDebugTurnId -Stage "anim" -Status "start" -Detail @{
        pose = [string]$reaction.anim
        hook = $hookName
      }
      [void](Send-RobotAnim ([string]$reaction.anim))
      Write-AnimState ([string]$reaction.anim)
      Emit-TeDebug -TurnId $script:TeDebugTurnId -Stage "anim" -Status "end" -Detail @{
        pose = [string]$reaction.anim
      }
    }
    Mark-ChatterCooldown $(if ($reaction.anim) { [string]$reaction.anim } else { "talking" })
    Emit-TeDebug -TurnId $script:TeDebugTurnId -Stage "cursor" -Status "end" -Detail @{
      hook = $hookName
      line = [string]$reaction.line
    }
    [void](Start-SpeakLine ([string]$reaction.line) "talking" -DelaySec ([int]$reaction.delay) -TurnId $script:TeDebugTurnId)
    exit 0
  }
  # postToolUse has no pose map here; afterShellExecution still drives typing below.
  if ($hookName -eq "postToolUse") { exit 0 }
}

$anim = Get-AnimFromEvent $event
# Agent thoughts always keep the thinking pose (don't steal into reading/typing).
if ($hookName -ne "afterAgentThought") {
  $anim = Protect-WorkPose $anim
}

# 2) Drive the pose directly (fast HTTP). Fail open.
if ($anim) {
  Emit-TeDebug -TurnId $script:TeDebugTurnId -Stage "anim" -Status "start" -Detail @{
    pose = $anim
    hook = $hookName
    tool = $toolName
  }
  [void](Send-RobotAnim $anim)
  Emit-TeDebug -TurnId $script:TeDebugTurnId -Stage "anim" -Status "end" -Detail @{ pose = $anim }
  # Busy work cancels a pending fart; idle schedule is armed on ring/session only
  # so afterAgentThought does not keep resetting the timer.
  if ($anim -eq "typing" -or $anim -eq "reading") {
    Cancel-IdleFart
    # If Cursor goes quiet, leave typing/reading and sit on thinking so sleep can count.
    Start-SettleToThinking
  }
}

# Agent thought block → speak a smart first-person aside (GPT, else cleaned thought).
if ($hookName -eq "afterAgentThought") {
  $thought = Get-ThoughtText $event
  if (-not [string]::IsNullOrWhiteSpace($thought)) {
    $thoughtKey = Get-SpeakContentKey $thought
    if (Should-Chatter "thinking" -Force -ContentKey $thoughtKey) {
      $line = Get-SmartOrCannedLine -Stage "thinking" -Event $event -Tool $toolName
      if ($line) {
        Cancel-IdleFart
        Emit-TeDebug -TurnId $script:TeDebugTurnId -Stage "cursor" -Status "end" -Detail @{
          hook = $hookName
          line = $line
          thought = $thought.Substring(0, [Math]::Min(180, $thought.Length))
          pose = "thinking"
        }
        # Keep thinking pose while speaking the aside.
        [void](Start-SpeakLine $line "thinking" -TurnId $script:TeDebugTurnId)
        exit 0
      }
    }
  }
}

# Ring: bell first (full clip), then done + task summary, then ambient thinking.
# Immediate TTS was cutting off the bell via /play.
if ($anim -eq "ring") {
  $line = Get-RingSpeakLine $event
  # Optional GPT polish when we only have a generic done line.
  if ($line -match '(?i)^Done\.?$' -or $line -match '(?i)^(All set|Finished|Okay, your turn)\.?$') {
    $smartRing = Invoke-SmartChatterLine -Stage "ring" -Context (Read-LastAgentResponse $event)
    if ($smartRing) { $line = Add-BossSometimes $smartRing }
  }
  $ambientDelay = if ($line -match '(?i)^Done\.') { $ambientAfterSummarySec } else { $ambientAfterRingSec }
  # Mark chatter cooldown so nothing else talks over the bell wait.
  Mark-ChatterCooldown "ring"
  Cancel-IdleFart
  Emit-TeDebug -TurnId $script:TeDebugTurnId -Stage "cursor" -Status "end" -Detail @{
    hook = $hookName
    line = $line
  }
  [void](Start-SpeakLine $line "talking" -DelaySec $ringBellSec -TurnId $script:TeDebugTurnId)
  Start-AmbientFidget -DelaySec $ambientDelay
  Start-IdleFartSchedule
  exit 0
}

# 3) Project greeting when a window/session opens on a workspace.
if ($hookName -eq "sessionStart" -or $hookName -eq "workspaceOpen") {
  $project = Get-ProjectDisplayName $event
  if (Should-AnnounceProject $project) {
    if ($project) {
      [void](Start-SpeakLine (Add-BossSometimes "Let's work on $project.") "talking" -TurnId $script:TeDebugTurnId)
    }
    else {
      [void](Start-SpeakLine (Add-BossSometimes "Ready when you are.") "talking" -TurnId $script:TeDebugTurnId)
    }
  }
  Emit-TeDebug -TurnId $script:TeDebugTurnId -Stage "cursor" -Status "end" -Detail @{
    hook = $hookName
    project = $project
  }
  if (-not $anim) {
    Emit-TeDebug -TurnId $script:TeDebugTurnId -Stage "done" -Status "end" -Detail @{ source = "cursor" }
  }
  Start-IdleFartSchedule
  exit 0
}

# 4) Maybe speak a short line in the background (do not block the agent).
$chatterAnim = $anim
if (-not $chatterAnim) {
  Emit-TeDebug -TurnId $script:TeDebugTurnId -Stage "done" -Status "end" -Detail @{ source = "cursor" }
  exit 0
}
if (-not (Should-Chatter $chatterAnim)) {
  Emit-TeDebug -TurnId $script:TeDebugTurnId -Stage "done" -Status "end" -Detail @{
    source = "cursor"
    pose = $chatterAnim
  }
  exit 0
}

$line = Get-SmartOrCannedLine -Stage $chatterAnim -Event $event -Tool $toolName
if (-not $line) {
  Emit-TeDebug -TurnId $script:TeDebugTurnId -Stage "done" -Status "end" -Detail @{ source = "cursor" }
  exit 0
}
# Always /play/talking — never typing — so TTS does not stack on click samples.
# Thinking asides keep the thinking pose.
$speakPose = if ($chatterAnim -eq "thinking") { "thinking" } else { "talking" }
Emit-TeDebug -TurnId $script:TeDebugTurnId -Stage "cursor" -Status "end" -Detail @{
  hook = $hookName
  line = $line
  pose = $chatterAnim
}
[void](Start-SpeakLine $line $speakPose -TurnId $script:TeDebugTurnId)

exit 0
