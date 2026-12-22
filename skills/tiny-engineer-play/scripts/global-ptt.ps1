# System-wide talk for Tiny Engineer (works while other apps are focused).
# Say "Jarviis" (or press F8) → talk → pause (or F8 again) → Whisper + brain + eyes.
#
# Usage:
#   global-ptt.ps1
#   global-ptt.ps1 -NoWakeWord
#   global-ptt.ps1 -WakeWord "Hey Jarvis"
#   global-ptt.ps1 -Hotkey CtrlShiftSpace
#   global-ptt.ps1 -NoEyes
#
# Esc quits (when the console is visible). Tray icon (notification area):
# right-click → Show window / Hide window / Quit. Double-click toggles the console.
param(
  [ValidateSet("F8", "CtrlShiftSpace")]
  [string]$Hotkey = "F8",

  # Webcam frame each turn (same ChatGPT vision path as see-ui). Pass -NoEyes to skip.
  [switch]$NoEyes,

  [string]$AudioDevice = "",

  [string]$VideoDevice = "",

  # Hands-free wake word (default on). Pass -NoWakeWord for F8-only.
  [switch]$NoWakeWord,

  # Spoken wake phrase. Detection requires "Hey …" — bare "Jarvis" alone does not wake.
  [string]$WakeWord = "Hey Jarvis",

  # Keep the PowerShell console visible (default: hide; restore from tray).
  [switch]$ShowConsole
)

$Eyes = -not $NoEyes
$WakeEnabled = -not $NoWakeWord

$ErrorActionPreference = "Stop"
$scriptDir = $PSScriptRoot
$brainDir = Join-Path (Split-Path -Parent $scriptDir) "brain"
$chatJs = Join-Path $brainDir "chat.mjs"
$transcribeJs = Join-Path $brainDir "transcribe.mjs"
$debugEmitJs = Join-Path $brainDir "debug-emit.mjs"
$speakScript = Join-Path $scriptDir "speak.ps1"
$captureScript = Join-Path $scriptDir "capture-frame.ps1"
$recordScript = Join-Path $scriptDir "record-ptt.ps1"
$wakeLocalPy = Join-Path $scriptDir "wake-local.py"
$bargeInPy = Join-Path $scriptDir "barge-in.py"
$markInterruptedJs = Join-Path $brainDir "mark-interrupted.mjs"

. "$scriptDir\dshow-devices.ps1"

Add-Type -AssemblyName System.Windows.Forms | Out-Null
Add-Type -AssemblyName System.Drawing | Out-Null

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class TeGlobalKb {
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
}
"@ -ErrorAction SilentlyContinue | Out-Null

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class TeConsoleWin {
  [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  public const int SW_HIDE = 0;
  public const int SW_SHOW = 5;
  public const int SW_RESTORE = 9;
}
"@ -ErrorAction SilentlyContinue | Out-Null

function Hide-PttConsole {
  try {
    $hwnd = [TeConsoleWin]::GetConsoleWindow()
    if ($hwnd -ne [IntPtr]::Zero) {
      [void][TeConsoleWin]::ShowWindow($hwnd, [TeConsoleWin]::SW_HIDE)
    }
  } catch {}
  $script:consoleVisible = $false
  if ($script:showItem) { $script:showItem.Text = "Show window" }
}

function Show-PttConsole {
  try {
    $hwnd = [TeConsoleWin]::GetConsoleWindow()
    if ($hwnd -ne [IntPtr]::Zero) {
      [void][TeConsoleWin]::ShowWindow($hwnd, [TeConsoleWin]::SW_RESTORE)
      [void][TeConsoleWin]::ShowWindow($hwnd, [TeConsoleWin]::SW_SHOW)
      [void][TeConsoleWin]::SetForegroundWindow($hwnd)
    }
  } catch {}
  $script:consoleVisible = $true
  if ($script:showItem) { $script:showItem.Text = "Hide window" }
}

function Toggle-PttConsole {
  if ($script:consoleVisible) { Hide-PttConsole } else { Show-PttConsole }
}

function Test-KeyDown([int]$Vk) {
  return (([TeGlobalKb]::GetAsyncKeyState($Vk) -band 0x8000) -ne 0)
}

function Test-HoldDown {
  switch ($Hotkey) {
    "CtrlShiftSpace" {
      return (
        (Test-KeyDown 0x20) -and
        (Test-KeyDown 0x11) -and
        (Test-KeyDown 0x10)
      )
    }
    default { return (Test-KeyDown 0x77) } # F8
  }
}

function Test-StandDownDown {
  # Ctrl+Space (no Shift/Alt) = stand down, same as saying "stand down".
  # Shift is excluded so it never collides with -Hotkey CtrlShiftSpace.
  return (
    (Test-KeyDown 0x20) -and
    (Test-KeyDown 0x11) -and
    -not (Test-KeyDown 0x10) -and
    -not (Test-KeyDown 0x12)
  )
}

function Wait-StandDownRelease {
  $t0 = Get-Date
  while ((Test-StandDownDown) -and (((Get-Date) - $t0).TotalMilliseconds -lt 1500)) {
    [System.Windows.Forms.Application]::DoEvents()
    Start-Sleep -Milliseconds 40
  }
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

function Ensure-OpenAiKey {
  if ($env:OPENAI_API_KEY) { return }
  $map = Read-UserEnvFile
  if ($map.ContainsKey("OPENAI_API_KEY") -and $map["OPENAI_API_KEY"]) {
    $env:OPENAI_API_KEY = $map["OPENAI_API_KEY"]
    return
  }
  throw "OPENAI_API_KEY not set. Add it to %APPDATA%\tiny-engineer\env"
}

function Read-LastSttSpend {
  $path = Join-Path $env:TEMP "te-last-stt-spend.json"
  if (-not (Test-Path -LiteralPath $path)) { return $null }
  try {
    return Get-Content -LiteralPath $path -Raw -ErrorAction Stop | ConvertFrom-Json
  } catch {
    return $null
  }
}

function Invoke-WhisperStt([string]$WavPath) {
  if (-not (Test-Path -LiteralPath $transcribeJs)) { return $null }
  # Command turns must not inherit a Jarvis-biased prompt (echoes as the
  # whole transcript on quiet/handoff clips).
  $prevPrompt = $env:OPENAI_TRANSCRIBE_PROMPT
  $env:OPENAI_TRANSCRIBE_PROMPT = ""
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    # Direct invoke — faster than Start-Process + temp redirect files.
    $text = & node.exe $transcribeJs $WavPath 2>$null
    if ($LASTEXITCODE -ne 0) { return $null }
    $text = [string]$text
    if ([string]::IsNullOrWhiteSpace($text)) { return $null }
    return $text.Trim()
  } catch {
    return $null
  } finally {
    $ErrorActionPreference = $prevEap
    if ($null -eq $prevPrompt) {
      Remove-Item Env:OPENAI_TRANSCRIBE_PROMPT -ErrorAction SilentlyContinue
    } else {
      $env:OPENAI_TRANSCRIBE_PROMPT = $prevPrompt
    }
  }
}

function Write-PttLog([string]$Message) {
  $line = "{0} {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Message
  Write-Host $line
  try {
    Add-Content -LiteralPath (Join-Path $env:TEMP "te-global-ptt.log") -Value $line -Encoding UTF8
  } catch {}
}

function New-DebugTurnId {
  return "jarvis-" + ([guid]::NewGuid().ToString("n").Substring(0, 10))
}

function Invoke-DebugEvent {
  param(
    [Parameter(Mandatory = $true)][string]$TurnId,
    [Parameter(Mandatory = $true)][string]$Stage,
    [ValidateSet("start", "end", "error")]
    [string]$Status = "start",
    [hashtable]$Detail = $null
  )
  if (-not (Test-Path -LiteralPath $debugEmitJs)) { return }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return }
  try {
    $detailJson = if ($Detail) {
      ($Detail | ConvertTo-Json -Compress -Depth 4)
    } else {
      "{}"
    }
    # Fire-and-forget: hub may be offline; never block PTT.
    Start-Process -FilePath "node.exe" -ArgumentList @(
      $debugEmitJs, $TurnId, $Stage, $Status, $detailJson
    ) -WindowStyle Hidden -ErrorAction SilentlyContinue | Out-Null
  } catch {}
}

function Set-MicLive([bool]$On, [string]$Kind = "") {
  # Dashboard: glow the Listening card yellow while the mic is open. Never blocks PTT.
  try {
    $base = if ($env:TINY_ENGINEER_DEBUG_URL) { $env:TINY_ENGINEER_DEBUG_URL.TrimEnd('/') } else { "http://127.0.0.1:8766" }
    $body = (@{ on = $On; kind = $Kind } | ConvertTo-Json -Compress)
    Invoke-RestMethod -Uri "$base/mic-live" -Method Post -ContentType "application/json" -Body $body -TimeoutSec 1 | Out-Null
  } catch {}
}

function Invoke-Speak([string]$Text) {
  if (-not (Test-Path -LiteralPath $speakScript)) {
    Write-Warning "speak.ps1 missing"
    return
  }
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $speakScript $Text "talking" | Out-Null
}

function Invoke-DueReminders {
  $tickJs = Join-Path $brainDir "tick-reminders.mjs"
  if (-not (Test-Path -LiteralPath $tickJs)) { return }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return }
  try {
    $json = & node.exe $tickJs 2>$null
    if (-not $json) { return }
    $due = $json | ConvertFrom-Json
    if (-not $due -or @($due).Count -eq 0) { return }
    foreach ($item in @($due)) {
      $text = [string]$item.text
      if (-not $text) { continue }
      Write-PttLog "reminder due: $text"
      Invoke-Speak "Reminder: $text"
    }
  } catch {
    Write-PttLog ("reminder tick: " + $_.Exception.Message)
  }
}

function Set-TrayTip([string]$Title, [string]$Text, [int]$Ms = 1500) {
  try {
    $script:notify.BalloonTipTitle = $Title
    $script:notify.BalloonTipText = $Text
    $script:notify.ShowBalloonTip($Ms)
  } catch {}
}

function Get-WakeNameRegex {
  # jarvis / jarviis / jarviss / jarvey-ish (name half only)
  return '(?:j\s*a\s*r\s*v\s*i+\s*s|j\s*a\s*r\s*v\s*i\s*s|jarvey|jarves|jarviis|jarvis)'
}

function Get-WakeRegex([string]$Word) {
  # Only "Hey Jarvis" — never bare "Jarvis".
  $name = Get-WakeNameRegex
  $w = ($Word -replace '[^A-Za-z\s]', '').ToLowerInvariant().Trim()
  if ($w -match '^hey\s+') {
    # Keep custom name after hey if the caller passed one.
    $custom = ($w -replace '^hey\s+', '' -replace '[^a-z]', '')
    if ($custom -and $custom -notmatch '^(jarvis|jarviis|jarves|jarvey)$') {
      $name = "(?:$name|$([regex]::Escape($custom)))"
    }
  }
  # STT often returns "Hey, Jarvis." — allow light punctuation after hey.
  return "(?i)\bhey[\s,.\-!?]+$name\b"
}

function Get-WakeStripRegex {
  # Strip "hey jarvis" / leading leftover "jarvis" from the command transcript.
  $name = Get-WakeNameRegex
  return "(?i)(?:\bhey[\s,.\-!?]+$name\b|\b$name\b)"
}

function Get-PythonExe {
  # Prefer real python.exe over the py.exe launcher (PassThru/ExitCode is unreliable on py).
  foreach ($name in @("python.exe", "python")) {
    $cmd = Get-Command $name -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source) { return $cmd.Source }
  }
  $py = Get-Command py -ErrorAction SilentlyContinue
  if ($py) {
    try {
      $listed = & py -c "import sys; print(sys.executable)" 2>$null
      if ($listed -and (Test-Path -LiteralPath $listed)) { return $listed.Trim() }
    } catch {}
  }
  return $null
}

function Stop-WakeListener {
  if ($script:wakeProc -and -not $script:wakeProc.HasExited) {
    try { Stop-Process -Id $script:wakeProc.Id -Force -ErrorAction SilentlyContinue } catch {}
  }
  # Also kill any orphaned wake-local interpreters.
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and ($_.CommandLine -match 'wake-local\.py') } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  $script:wakeProc = $null
  # Brief release wait — keep short so capture starts quickly after the beep.
  Start-Sleep -Milliseconds 80
}

function Start-WakeListener {
  Stop-WakeListener
  if (-not (Test-Path -LiteralPath $wakeLocalPy)) { return $false }
  $pyExe = Get-PythonExe
  if (-not $pyExe) { return $false }

  $script:wakeOut = Join-Path $env:TEMP "te-wake-local-out.txt"
  $script:wakeErr = Join-Path $env:TEMP "te-wake-local-err.txt"
  $script:wakeSignal = Join-Path $env:TEMP "te-wake-signal.txt"
  Remove-Item -LiteralPath $script:wakeOut, $script:wakeErr, $script:wakeSignal -Force -ErrorAction SilentlyContinue

  $pref = if ($script:AudioDevice) { $script:AudioDevice } else { "Logi" }
  # Instant beep + parallel STT confirm in wake-local (rejects bare "Jarvis").
  $argLine = "-u `"$wakeLocalPy`" `"$pref`" 0.5 `"$($script:wakeSignal)`""
  $script:wakeProc = Start-Process -FilePath $pyExe `
    -ArgumentList $argLine `
    -NoNewWindow -PassThru `
    -RedirectStandardOutput $script:wakeOut `
    -RedirectStandardError $script:wakeErr
  return [bool]$script:wakeProc
}

function ConvertTo-ProcessArgument([string]$Arg) {
  # Windows command-line quoting (MSVCRT rules) for ProcessStartInfo.Arguments.
  if ($Arg -eq "") { return '""' }
  if ($Arg -notmatch '[\s"]') { return $Arg }
  $escaped = [regex]::Replace($Arg, '(\\*)"', '$1$1\"')
  $escaped = [regex]::Replace($escaped, '(\\+)$', '$1$1')
  return '"' + $escaped + '"'
}

function Stop-BargeListener {
  if ($script:bargeProc -and -not $script:bargeProc.HasExited) {
    try { Stop-Process -Id $script:bargeProc.Id -Force -ErrorAction SilentlyContinue } catch {}
  }
  $script:bargeProc = $null
}

function Start-BargeListener {
  Stop-BargeListener
  $bargeSetting = if ($env:TE_BARGE_IN) { $env:TE_BARGE_IN } else { (Read-UserEnvFile)["TE_BARGE_IN"] }
  if ($bargeSetting -eq "0") { return $false }
  if (-not (Test-Path -LiteralPath $bargeInPy)) { return $false }
  $pyExe = Get-PythonExe
  if (-not $pyExe) { return $false }
  $script:bargeSignal = Join-Path $env:TEMP "te-barge-signal.txt"
  $script:bargeOut = Join-Path $env:TEMP "te-barge-out.txt"
  $bargeErr = Join-Path $env:TEMP "te-barge-err.txt"
  Remove-Item -LiteralPath $script:bargeSignal, $script:bargeOut, $bargeErr -Force -ErrorAction SilentlyContinue
  $pref = if ($script:AudioDevice) { $script:AudioDevice } else { "Logi" }
  $argLine = "-u `"$bargeInPy`" `"$pref`" `"$($script:bargeSignal)`""
  $script:bargeProc = Start-Process -FilePath $pyExe `
    -ArgumentList $argLine `
    -NoNewWindow -PassThru `
    -WorkingDirectory $scriptDir `
    -RedirectStandardOutput $script:bargeOut `
    -RedirectStandardError $bargeErr
  return [bool]$script:bargeProc
}

function Read-BargeSignal {
  if (-not $script:bargeSignal -or -not (Test-Path -LiteralPath $script:bargeSignal)) { return $null }
  try {
    $text = Get-Content -LiteralPath $script:bargeSignal -Raw -ErrorAction SilentlyContinue
  } catch {
    return $null
  }
  if ($text -notmatch 'BARGE\s+(\w+)') { return $null }
  $sig = @{ Reason = $Matches[1]; Wav = $null }
  if ($text -match '(?m)^WAV\s+(.+?)\s*$') { $sig.Wav = $Matches[1] }
  return $sig
}

function Invoke-ChatProcess([string[]]$ChatArgs) {
  # chat.mjs runs in the background so the reply can be cut: barge-in.py (talking
  # over Jarvis, or Hey Jarvis) or a hotkey press kills it. Killing node drops the
  # /play upload, and the robot stops speaking at once.
  # Returns the brain exit code; sets $script:LastBrainInterrupt when cut.
  $script:LastBrainInterrupt = $null
  $barge = Start-BargeListener
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = (Get-Command node.exe).Source
  $psi.Arguments = (@($script:chatJs) + $ChatArgs | ForEach-Object { ConvertTo-ProcessArgument $_ }) -join " "
  $psi.UseShellExecute = $false
  $psi.WorkingDirectory = $brainDir
  $proc = [System.Diagnostics.Process]::Start($psi)
  $hotWasDown = Test-HoldDown
  $sdWasDown = Test-StandDownDown
  $reason = $null
  try {
    while (-not $proc.HasExited) {
      [System.Windows.Forms.Application]::DoEvents()
      $hot = Test-HoldDown
      if ($hot -and -not $hotWasDown) { $reason = "hotkey"; break }
      $hotWasDown = $hot
      $sd = Test-StandDownDown
      if ($sd -and -not $sdWasDown) { $reason = "standdown"; break }
      $sdWasDown = $sd
      if ($barge) {
        $sig = Read-BargeSignal
        if ($sig) { $reason = $sig.Reason; break }
      }
      Start-Sleep -Milliseconds 30
    }
    if (-not $reason) {
      $proc.WaitForExit()
      return $proc.ExitCode
    }

    & taskkill.exe /PID $proc.Id /T /F 2>$null | Out-Null
    if ($reason -eq "standdown") {
      # Ctrl+Space: cut the reply and end the session — no follow-up listen.
      Write-PttLog "stand down (Ctrl+Space) — reply cut, session ended"
      Stop-BargeListener
      $script:SessionEnded = $true
      $script:EmptyRearms = 0
      Stop-ConversationSession
      $script:wakeCooldownUntil = (Get-Date).AddSeconds(4)
      try { [Console]::Beep(520, 80) } catch {}
      Wait-StandDownRelease
      return 0
    }
    $mark = & node.exe $markInterruptedJs $reason 2>$null
    Write-PttLog "barge-in ($reason) — reply cut. $mark"

    $wav = $null
    if ($reason -eq "hotkey") {
      Stop-BargeListener
    } elseif ($script:bargeProc) {
      # barge-in.py keeps recording what the user says, then writes WAV.
      $deadline = (Get-Date).AddSeconds(15)
      while ((Get-Date) -lt $deadline) {
        [System.Windows.Forms.Application]::DoEvents()
        $sig = Read-BargeSignal
        if ($sig -and $sig.Wav) { $wav = $sig.Wav; break }
        if ($script:bargeProc.HasExited) { break }
        Start-Sleep -Milliseconds 40
      }
    }
    $script:LastBrainInterrupt = @{ Reason = $reason; Wav = $wav }
    return 0
  } finally {
    Stop-BargeListener
    if ($script:bargeSignal) {
      Remove-Item -LiteralPath $script:bargeSignal -Force -ErrorAction SilentlyContinue
    }
  }
}

function Get-VoiceMode {
  # classic (Whisper + ChatGPT + TTS) or live (Gemini Live). Same precedence as brain/voice-mode.mjs.
  $raw = $env:TINY_ENGINEER_VOICE_MODE
  if (-not $raw) { $raw = (Read-UserEnvFile)["TINY_ENGINEER_VOICE_MODE"] }
  if (-not $raw) {
    $modeFile = Join-Path $env:APPDATA "tiny-engineer\voice-mode"
    if (Test-Path -LiteralPath $modeFile) {
      $raw = (Get-Content -LiteralPath $modeFile -Raw -ErrorAction SilentlyContinue)
    }
  }
  $v = ([string]$raw).Trim().ToLowerInvariant()
  if ($v -in @("live", "gemini", "gemini-live", "realtime")) { return "live" }
  return "classic"
}

function Invoke-LiveSession([string]$Wav = "") {
  # Gemini Live owns the mic (live-mic.py) until the session ends; wake-local
  # must already be stopped. F8 during the session writes the stop flag.
  # Returns the live-session exit code (3 = could not connect).
  $liveJs = Join-Path $brainDir "live\live-session.mjs"
  $stopFlag = Join-Path $env:TEMP "te-live-stop"
  Remove-Item -LiteralPath $stopFlag -Force -ErrorAction SilentlyContinue
  $liveArgs = @($liveJs)
  if ($Wav -and (Test-Path -LiteralPath $Wav)) { $liveArgs += @("--wav", $Wav) }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = (Get-Command node.exe).Source
  $psi.Arguments = ($liveArgs | ForEach-Object { ConvertTo-ProcessArgument $_ }) -join " "
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardError = $true
  $psi.WorkingDirectory = $brainDir
  $pyExe = Get-PythonExe
  if ($pyExe) { $psi.EnvironmentVariables["TE_PYTHON"] = $pyExe }
  $liveLog = Join-Path $env:TEMP "te-live-session.log"
  Write-PttLog "live session start (wav=$(if ($Wav) { $Wav } else { 'none' }))"
  $proc = [System.Diagnostics.Process]::Start($psi)
  $errTask = $proc.StandardError.ReadToEndAsync()
  $hotWasDown = Test-HoldDown
  $sdWasDown = Test-StandDownDown
  $stopSentAt = $null
  while (-not $proc.HasExited) {
    [System.Windows.Forms.Application]::DoEvents()
    $hot = Test-HoldDown
    if ($hot -and -not $hotWasDown -and -not $stopSentAt) {
      Set-Content -LiteralPath $stopFlag -Value "stop" -Encoding ascii
      $stopSentAt = Get-Date
      Write-PttLog "live session: F8 stop"
    }
    $hotWasDown = $hot
    $sd = Test-StandDownDown
    if ($sd -and -not $sdWasDown -and -not $stopSentAt) {
      Set-Content -LiteralPath $stopFlag -Value "stand-down" -Encoding ascii
      $stopSentAt = Get-Date
      Write-PttLog "live session: Ctrl+Space stand down"
      try { [Console]::Beep(520, 80) } catch {}
    }
    $sdWasDown = $sd
    if ($stopSentAt -and ((Get-Date) - $stopSentAt).TotalSeconds -gt 4) {
      & taskkill.exe /PID $proc.Id /T /F 2>$null | Out-Null
      break
    }
    if ($script:shouldQuit) {
      & taskkill.exe /PID $proc.Id /T /F 2>$null | Out-Null
      break
    }
    Start-Sleep -Milliseconds 40
  }
  try { [void]$proc.WaitForExit(3000) } catch {}
  try { Add-Content -LiteralPath $liveLog -Value $errTask.Result -Encoding UTF8 } catch {}
  $code = 0
  try { $code = $proc.ExitCode } catch {}
  Remove-Item -LiteralPath $stopFlag -Force -ErrorAction SilentlyContinue
  # Live "stand down" writes the classic session-stop flag too; nothing consumes it here.
  Remove-Item -LiteralPath (Join-Path $env:APPDATA "tiny-engineer\session-stop.json") -Force -ErrorAction SilentlyContinue
  # Wait for the F8 release so the main loop does not start a new turn.
  while (((Test-HoldDown) -or (Test-StandDownDown)) -and -not $script:shouldQuit) {
    [System.Windows.Forms.Application]::DoEvents()
    Start-Sleep -Milliseconds 40
  }
  Write-PttLog "live session exit=$code"
  return $code
}

function Test-WakeSignal {
  if (-not $script:wakeSignal -or -not (Test-Path -LiteralPath $script:wakeSignal)) { return $null }
  try {
    $text = (Get-Content -LiteralPath $script:wakeSignal -Raw -ErrorAction SilentlyContinue)
    if ($text -match 'WAKE\s+([0-9.]+)') {
      return $Matches[1]
    }
    if ($text -match 'WAKE') { return "1" }
  } catch {}
  return $null
}

function Get-WakeUtteranceWav {
  if (-not $script:wakeSignal -or -not (Test-Path -LiteralPath $script:wakeSignal)) { return $null }
  try {
    $text = (Get-Content -LiteralPath $script:wakeSignal -Raw -ErrorAction SilentlyContinue)
    if ($text -match '(?m)^WAV\s+(.+)$') {
      $p = $Matches[1].Trim()
      if ($p -and (Test-Path -LiteralPath $p)) { return $p }
    }
  } catch {}
  return $null
}

function Clear-WakeSignal {
  Remove-Item -LiteralPath $script:wakeSignal -Force -ErrorAction SilentlyContinue
}

function Test-WakeHit([string]$Text, [string]$Pattern) {
  if ([string]::IsNullOrWhiteSpace($Text)) { return $false }
  return [bool]([regex]::IsMatch($Text, $Pattern))
}

function Strip-WakeWord([string]$Text, [string]$Pattern) {
  $t = [regex]::Replace($Text, $Pattern, " ").Trim()
  $t = [regex]::Replace($t, '^[\s,.\-!?]+', '').Trim()
  $t = [regex]::Replace($t, '\s{2,}', ' ').Trim()
  return $t
}

function Record-MicSnippet {
  param(
    [string]$DeviceName,
    [string]$OutPath,
    [double]$Seconds = 1.6
  )
  $ffmpeg = Assert-Ffmpeg
  $err = Join-Path $env:TEMP ("te-wake-rec-{0}.txt" -f [guid]::NewGuid().ToString("n"))
  $outNull = Join-Path $env:TEMP ("te-wake-rec-{0}.out" -f [guid]::NewGuid().ToString("n"))
  try {
    $arg = "-y -f dshow -rtbufsize 100M -i audio=`"$DeviceName`" -ac 1 -ar 16000 -c:a pcm_s16le -af `"highpass=f=80,volume=12dB`" -t $Seconds `"$OutPath`""
    $p = Start-Process -FilePath $ffmpeg -ArgumentList $arg `
      -NoNewWindow -Wait -PassThru `
      -RedirectStandardError $err -RedirectStandardOutput $outNull
    $minBytes = [Math]::Max(1500, [int]($Seconds * 16000 * 2 * 0.4))
    return ($p.ExitCode -eq 0 -and (Test-Path -LiteralPath $OutPath) -and (Get-Item -LiteralPath $OutPath).Length -gt $minBytes)
  } finally {
    Remove-Item -LiteralPath $err, $outNull -Force -ErrorAction SilentlyContinue
  }
}

function Get-WavMaxDb([string]$WavPath) {
  $ffmpeg = Assert-Ffmpeg
  $vd = Join-Path $env:TEMP ("te-wake-vd-{0}.txt" -f [guid]::NewGuid().ToString("n"))
  try {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    & $ffmpeg -i $WavPath -af volumedetect -f null NUL 2>$vd | Out-Null
    $ErrorActionPreference = $prev
    $t = Get-Content -LiteralPath $vd -Raw -ErrorAction SilentlyContinue
    if ($t -match 'max_volume:\s*([-\d.]+)\s*dB') { return [double]$Matches[1] }
    return -100
  } finally {
    Remove-Item -LiteralPath $vd -Force -ErrorAction SilentlyContinue
  }
}

# Fast gate without spawning ffmpeg (PCM s16le wav after 44-byte header).
function Get-WavPeakAmp([string]$WavPath) {
  try {
    $fs = [System.IO.File]::Open($WavPath, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
    try {
      if ($fs.Length -lt 1000) { return 0 }
      $buf = New-Object byte[] ($fs.Length)
      [void]$fs.Read($buf, 0, $buf.Length)
    } finally { $fs.Close() }
    $max = 0
    for ($i = 44; $i -lt $buf.Length - 1; $i += 2) {
      $s = [int][BitConverter]::ToInt16($buf, $i)
      if ($s -lt 0) { $s = -$s }
      if ($s -gt $max) { $max = $s }
    }
    return $max
  } catch {
    return 0
  }
}

function Test-AndConsume-ScreenshotListen {
  # chat.mjs sets listen:true on screenshot-pending.json after "take a screenshot".
  $pending = Join-Path $env:APPDATA "tiny-engineer\screenshot-pending.json"
  if (-not (Test-Path -LiteralPath $pending)) { return $false }
  try {
    $raw = Get-Content -LiteralPath $pending -Raw -ErrorAction Stop | ConvertFrom-Json
    if (-not $raw) { return $false }
    # Coerce bool / "true" / 1 — ConvertFrom-Json is usually bool, but be strict.
    $listen = $false
    if ($raw.PSObject.Properties.Name -contains "listen") {
      $v = $raw.listen
      if ($v -is [bool]) { $listen = $v }
      elseif ("$v" -match '^(?i)true|1$') { $listen = $true }
    }
    if (-not $listen) {
      Write-PttLog "screenshot pending present but listen=false"
      return $false
    }
    $raw.listen = $false
    # UTF8 no BOM — Node JSON.parse rejects the BOM Set-Content -Encoding UTF8 writes.
    $json = ($raw | ConvertTo-Json -Compress)
    $utf8 = New-Object System.Text.UTF8Encoding $false
    [System.IO.File]::WriteAllText($pending, $json, $utf8)
    Write-PttLog "screenshot listen consumed — opening follow-up mic"
    return $true
  } catch {
    Write-PttLog ("screenshot listen check failed: " + $_.Exception.Message)
    return $false
  }
}

function Get-ConversationSessionPath {
  return (Join-Path $env:APPDATA "tiny-engineer\conversation-session.json")
}

function Stop-ConversationSession {
  $paths = @(
    (Get-ConversationSessionPath),
    (Join-Path $env:APPDATA "tiny-engineer\await-reply.json")
  )
  Remove-Item -LiteralPath $paths -Force -ErrorAction SilentlyContinue
}

function Test-AndConsume-SessionStopFlag {
  $flag = Join-Path $env:APPDATA "tiny-engineer\session-stop.json"
  if (-not (Test-Path -LiteralPath $flag)) { return $false }
  Remove-Item -LiteralPath $flag -Force -ErrorAction SilentlyContinue
  $script:SessionEnded = $true
  Stop-ConversationSession
  Write-PttLog "brain signaled session stop — no follow-up listen"
  return $true
}

function Open-ConversationSession {
  # Mirror brain/conversation-session.mjs so "Yes Boss?" / hard paths can arm follow-ups.
  $script:SessionEnded = $false
  $script:EmptyRearms = 0
  Remove-Item -LiteralPath (Join-Path $env:APPDATA "tiny-engineer\session-stop.json") -Force -ErrorAction SilentlyContinue
  $dir = Join-Path $env:APPDATA "tiny-engineer"
  if (-not (Test-Path -LiteralPath $dir)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
  }
  $idleMs = 45000
  $maxTurns = 12
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $turns = 1
  $flag = Get-ConversationSessionPath
  if (Test-Path -LiteralPath $flag) {
    try {
      $prev = Get-Content -LiteralPath $flag -Raw | ConvertFrom-Json
      $until = 0
      if ($prev.PSObject.Properties.Name -contains "activeUntil") {
        try { $until = [int64]$prev.activeUntil } catch { $until = 0 }
      }
      if ($until -gt $now) {
        $turns = 1
        if ($prev.PSObject.Properties.Name -contains "turns") {
          try { $turns = [int]$prev.turns + 1 } catch { $turns = 1 }
        }
      }
      if ($prev.PSObject.Properties.Name -contains "maxTurns") {
        try { $maxTurns = [int]$prev.maxTurns } catch { $maxTurns = 12 }
      }
    } catch {}
  }
  if ($turns -gt $maxTurns) {
    Stop-ConversationSession
    return $false
  }
  $payload = @{
    activeUntil = $now + $idleMs
    turns       = $turns
    t           = $now
    idleMs      = $idleMs
    maxTurns    = $maxTurns
  } | ConvertTo-Json -Compress
  Set-Content -LiteralPath $flag -Value $payload -Encoding utf8
  Remove-Item -LiteralPath (Join-Path $dir "await-reply.json") -Force -ErrorAction SilentlyContinue
  return $true
}

function Test-HardStop([string]$Text) {
  # Keep in sync with looksLikeHardStop in brain/conversation-session.mjs.
  $t = ([string]$Text).Trim()
  $t = $t -replace '[\u2018\u2019\u2032]', "'"
  $t = ($t -replace '[.!?]+$', '').Trim()
  $lead = '(?i)^(?:(?:hey\s+)?(?:jarvis|jarviis|jarvii)|okay|ok|alright|all\s+right|right|so|well|now|please|just|thanks|thank\s+you)[\s,.:;!?]+'
  $tail = '(?i)[\s,.:;!?]+(?:now|please|then|thanks|thank\s+you|jarvis|jarviis|jarvii)$'
  do {
    $prev = $t
    $t = [regex]::Replace($t, $lead, '')
    $t = [regex]::Replace($t, $tail, '')
    $t = ($t -replace '[.!?]+$', '').Trim()
  } while ($t -ne $prev)
  if (-not $t) { return $false }
  return [bool]([regex]::IsMatch(
    $t,
    '(?i)^(stand[\s-]*down|go\s+to\s+sleep|stop\s+listening|that''?s\s+all|good\s*bye(\s+(jarvis|jarviis|jarvii))?|goodbye(\s+(jarvis|jarviis|jarvii))?)$'
  ))
}

function Get-HardStopAck([string]$Text) {
  return "Okay."
}

function Invoke-HardStop([string]$Transcript, [string]$TurnId) {
  $ack = Get-HardStopAck $Transcript
  Write-PttLog "hard stop: $Transcript"
  $script:SessionEnded = $true
  $script:EmptyRearms = 0
  Stop-ConversationSession
  if ($TurnId) {
    Invoke-DebugEvent -TurnId $TurnId -Stage "answer" -Status "end" -Detail @{ reply = $ack; hard_stop = $true }
  }
  Invoke-Speak $ack
  Stop-ConversationSession
  $script:wakeCooldownUntil = (Get-Date).AddSeconds(4)
}

function Test-ConversationSessionActive {
  if ($script:SessionEnded) { return $false }
  # Brain writes conversation-session.json after each Jarvis reply (idle window).
  $flag = Get-ConversationSessionPath
  if (-not (Test-Path -LiteralPath $flag)) {
    # Legacy one-shot question flag (pre-session).
    $legacy = Join-Path $env:APPDATA "tiny-engineer\await-reply.json"
    if (-not (Test-Path -LiteralPath $legacy)) { return $false }
    try {
      $raw = Get-Content -LiteralPath $legacy -Raw -ErrorAction Stop | ConvertFrom-Json
      Remove-Item -LiteralPath $legacy -Force -ErrorAction SilentlyContinue
      if (-not $raw) { return $false }
      $listen = $false
      if ($raw.PSObject.Properties.Name -contains "listen") {
        $v = $raw.listen
        if ($v -is [bool]) { $listen = $v }
        elseif ("$v" -match '^(?i)true|1$') { $listen = $true }
      }
      return [bool]$listen
    } catch {
      Remove-Item -LiteralPath $legacy -Force -ErrorAction SilentlyContinue
      return $false
    }
  }
  try {
    $raw = Get-Content -LiteralPath $flag -Raw -ErrorAction Stop | ConvertFrom-Json
    if (-not $raw) { return $false }
    $until = 0
    if ($raw.PSObject.Properties.Name -contains "activeUntil") {
      try { $until = [int64]$raw.activeUntil } catch { $until = 0 }
    }
    $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    if ($until -le $now) {
      Write-PttLog "conversation session idle timeout"
      Stop-ConversationSession
      return $false
    }
    $turns = 0
    $maxTurns = 12
    if ($raw.PSObject.Properties.Name -contains "turns") {
      try { $turns = [int]$raw.turns } catch { $turns = 0 }
    }
    if ($raw.PSObject.Properties.Name -contains "maxTurns") {
      try { $maxTurns = [int]$raw.maxTurns } catch { $maxTurns = 12 }
    }
    if ($turns -ge $maxTurns) {
      Write-PttLog "conversation session turn cap ($turns/$maxTurns)"
      Stop-ConversationSession
      return $false
    }
    Write-PttLog ("conversation session active — follow-up mic (turns=$turns until=${until})")
    return $true
  } catch {
    Write-PttLog ("conversation session check failed: " + $_.Exception.Message)
    return $false
  }
}

function Test-AndConsume-FollowUpListen {
  $shot = Test-AndConsume-ScreenshotListen
  $session = Test-ConversationSessionActive
  return ($shot -or $session)
}

function Test-NeedsEyes([string]$Text) {
  if (-not $script:Eyes) { return $false }
  # Keep in sync with looksLikeVisionQuestion in brain/chat.mjs.
  # Desktop screenshots are a separate path (chat.mjs) — don't steal the webcam.
  if ([regex]::IsMatch($Text, '(?i)\b(screen\s*shot|screenshot|screen\s*cap)\b')) {
    return $false
  }
  # "Turn on/open/start my camera" means the dashboard live preview — not a vision snap.
  if ([regex]::IsMatch(
      $Text,
      '(?i)\b(turn|switch|put)\s+(the\s+|my\s+)?(camera|webcam|web\s*cam)\s+(on|off)\b|\b(turn|switch|put)\s+(on|off)\b.{0,24}\b(camera|webcam)\b|\b(camera|webcam)\s+(on|off)\b|\b(open|start|show|launch|close|stop|hide)\s+(the\s+|my\s+)?(camera|webcam|web\s*cam)\b'
    )) {
    return $false
  }
  # Robot look-around poses — not webcam vision.
  if ([regex]::IsMatch($Text, '(?i)\blook\s+(up|down|left|right|around)\b|\bclose\s+(your\s+)?eyes\b|\bblink\b')) {
    return $false
  }
  # Only burn webcam+vision latency when the ask is clearly visual.
  # Avoid bare see/look/show/hand — those fire on ordinary chat.
  return [bool]([regex]::IsMatch(
    $Text,
    '(?i)\b((what|how)\s+(do|can|are)\s+you\s+see|(do|can)\s+you\s+see|are\s+you\s+(able\s+to\s+)?see)\b|\b(look\s+at\s+(me|this|that|my)|(take|have)\s+a\s+look\s+at)\b|\bwhat\s+(do\s+i\s+look\s+like|am\s+i\s+wearing)\b|\b(am\s+i\s+wearing|what\s+color\s+is\s+my)\b|\bhow\s+many\s+fingers\b|\b(describe\s+(what\s+you\s+see|the\s+room|me|this)|what(''?s| is)\s+(in\s+)?front\s+of\s+you)\b|\buse\s+your\s+(eyes|camera|webcam)\b|\b(holding\s+up|show\s+me\s+(what|this|my)|can\s+you\s+tell\s+what\s+i)\b|\b(shirt|hoodie|outfit|clothes|clothing|haircut)\b'
  ))
}

function Test-DashboardCameraOn {
  try {
    $cam = Invoke-RestMethod -Uri "http://127.0.0.1:8766/camera" -TimeoutSec 1
    return [bool]$cam.on
  } catch {
    return $false
  }
}

# When the debug dashboard holds the webcam (getUserMedia), ffmpeg cannot open it.
# Ask the WebView to JPEG the live <video> and return the bytes.
function Get-DashboardCameraFrame([string]$OutPath) {
  try {
    $outDir = Split-Path -Parent $OutPath
    if ($outDir -and -not (Test-Path -LiteralPath $outDir)) {
      New-Item -ItemType Directory -Force -Path $outDir | Out-Null
    }
    # Always try — WebView answers only if its preview is actually running.
    Invoke-WebRequest -Uri "http://127.0.0.1:8766/camera/grab" -Method POST `
      -TimeoutSec 4 -OutFile $OutPath -UseBasicParsing | Out-Null
    $len = 0
    if (Test-Path -LiteralPath $OutPath) {
      $len = (Get-Item -LiteralPath $OutPath).Length
    }
    if ($len -gt 1000) {
      return $OutPath
    }
  } catch {
    Write-PttLog ("dashboard camera grab failed: " + $_.Exception.Message)
  }
  return $null
}

function Start-EyeCaptureAsync {
  $out = Join-Path $env:TEMP ("te-eye-{0:yyyyMMdd-HHmmss-fff}.jpg" -f (Get-Date))
  # Prefer a live dashboard still when the preview owns the device.
  if (Test-DashboardCameraOn) {
    return @{
      Proc       = $null
      OutPath    = $out
      OutLog     = $null
      Err        = $null
      Started    = Get-Date
      Dashboard  = $true
    }
  }
  $err = Join-Path $env:TEMP ("te-eye-err-{0}.txt" -f [guid]::NewGuid().ToString("n"))
  $outLog = Join-Path $env:TEMP ("te-eye-out-{0}.txt" -f [guid]::NewGuid().ToString("n"))
  # Single argument string — array ArgumentList breaks -Device names with spaces.
  $arg = "-NoProfile -ExecutionPolicy Bypass -File `"$($script:captureScript)`" -OutPath `"$out`""
  if ($script:VideoDevice) {
    $arg += " -Device `"$($script:VideoDevice)`""
  }
  $p = Start-Process -FilePath "powershell.exe" -ArgumentList $arg `
    -NoNewWindow -PassThru `
    -RedirectStandardOutput $outLog `
    -RedirectStandardError $err
  return @{
    Proc       = $p
    OutPath    = $out
    OutLog     = $outLog
    Err        = $err
    Started    = Get-Date
    Dashboard  = $false
  }
}

function Complete-EyeCapture($Job, [int]$TimeoutMs = 5000) {
  if (-not $Job) { return $null }
  try {
    if ($Job.Dashboard) {
      $got = Get-DashboardCameraFrame -OutPath $Job.OutPath
      if ($got) { return $got }
      return $null
    }
    if ($Job.Proc -and -not $Job.Proc.HasExited) {
      if (-not $Job.Proc.WaitForExit($TimeoutMs)) {
        try { Stop-Process -Id $Job.Proc.Id -Force -ErrorAction SilentlyContinue } catch {}
        return $null
      }
    }
    if ((Test-Path -LiteralPath $Job.OutPath) -and ((Get-Item -LiteralPath $Job.OutPath).Length -gt 1000)) {
      return $Job.OutPath
    }
    # ffmpeg often fails while the dashboard preview holds the device — last chance.
    $got = Get-DashboardCameraFrame -OutPath $Job.OutPath
    if ($got) { return $got }
  } finally {
    if ($Job.OutLog -or $Job.Err) {
      Remove-Item -LiteralPath @($Job.OutLog, $Job.Err) -Force -ErrorAction SilentlyContinue
    }
  }
  return $null
}

function Stop-EyeCaptureAsync($Job) {
  if (-not $Job) { return }
  try {
    if ($Job.Proc -and -not $Job.Proc.HasExited) {
      Stop-Process -Id $Job.Proc.Id -Force -ErrorAction SilentlyContinue
    }
  } catch {}
  $cleanup = @($Job.OutPath)
  if ($Job.OutLog) { $cleanup += $Job.OutLog }
  if ($Job.Err) { $cleanup += $Job.Err }
  Remove-Item -LiteralPath $cleanup -Force -ErrorAction SilentlyContinue
}

function Invoke-BrainTurn {
  param(
    [string]$Transcript,
    [string]$ImagePath = "",
    [string]$TurnId = ""
  )
  Write-Host "  you: $Transcript"
  Set-TrayTip "Tiny Engineer" "Thinking…" 1200
  $jpg = $null
  $ownsJpg = $false
  $prevTurn = $env:TINY_ENGINEER_DEBUG_TURN
  if ($TurnId) { $env:TINY_ENGINEER_DEBUG_TURN = $TurnId }
  $chatArgs = @()
  $brainExit = 0
  if ($TurnId) { $chatArgs += @("--turn", $TurnId) }
  try {
    if ($ImagePath -and (Test-Path -LiteralPath $ImagePath)) {
      $jpg = $ImagePath
      $ownsJpg = $true
      Write-Host "  eyes: ready"
      if ($TurnId) {
        Invoke-DebugEvent -TurnId $TurnId -Stage "eyes_capture" -Status "end" -Detail @{ image = [IO.Path]::GetFileName($jpg) }
      }
      $brainExit = Invoke-ChatProcess (@($chatArgs) + @("--image", $jpg, $Transcript))
    } elseif ($script:Eyes) {
      Set-TrayTip "Tiny Engineer" "Looking…" 1000
      if ($TurnId) { Invoke-DebugEvent -TurnId $TurnId -Stage "eyes_capture" -Status "start" }
      $capErr = Join-Path $env:TEMP ("te-gptt-cap-err-{0}.txt" -f [guid]::NewGuid().ToString("n"))
      try {
        # Live dashboard preview owns the device — grab from WebView first.
        $dashJpg = Join-Path $env:TEMP ("te-eye-dash-{0:yyyyMMdd-HHmmss-fff}.jpg" -f (Get-Date))
        $jpg = Get-DashboardCameraFrame -OutPath $dashJpg
        if ($jpg) {
          $ownsJpg = $true
        } else {
          if ($script:VideoDevice) {
            $jpgOut = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $script:captureScript -Device $script:VideoDevice 2>$capErr
          } else {
            $jpgOut = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $script:captureScript 2>$capErr
          }
          if ($LASTEXITCODE -eq 0) {
            $jpg = ($jpgOut | Where-Object { $_ -match '\.jpe?g$' } | Select-Object -Last 1)
            $ownsJpg = $true
          }
        }
      } finally {
        Remove-Item -LiteralPath $capErr -Force -ErrorAction SilentlyContinue
      }
      if ($jpg -and (Test-Path -LiteralPath $jpg)) {
        Write-Host "  eyes: captured"
        if ($TurnId) {
          Invoke-DebugEvent -TurnId $TurnId -Stage "eyes_capture" -Status "end" -Detail @{ image = [IO.Path]::GetFileName($jpg) }
        }
        $brainExit = Invoke-ChatProcess (@($chatArgs) + @("--image", $jpg, $Transcript))
      } else {
        Write-Warning "Webcam busy/unavailable — asking without eyes."
        if ($TurnId) {
          Invoke-DebugEvent -TurnId $TurnId -Stage "eyes_capture" -Status "error" -Detail @{ error = "webcam unavailable" }
        }
        Invoke-Speak "I couldn't see — turn the dashboard camera toward your hands, or free the webcam."
        $brainExit = Invoke-ChatProcess (@($chatArgs) + @($Transcript))
      }
    } else {
      $brainExit = Invoke-ChatProcess (@($chatArgs) + @($Transcript))
    }
    if ($brainExit -ne 0) {
      Write-Warning "brain exited $brainExit"
      if ($TurnId) {
        Invoke-DebugEvent -TurnId $TurnId -Stage "error" -Status "error" -Detail @{ error = "brain exit $brainExit" }
      }
      Invoke-Speak "Something went wrong with my brain."
    }
  } finally {
    if ($null -eq $prevTurn) {
      Remove-Item Env:TINY_ENGINEER_DEBUG_TURN -ErrorAction SilentlyContinue
    } else {
      $env:TINY_ENGINEER_DEBUG_TURN = $prevTurn
    }
    if ($ownsJpg -and $jpg) {
      Remove-Item -LiteralPath $jpg -Force -ErrorAction SilentlyContinue
    }
  }
}

function Invoke-RecordedTurn {
  param(
    [ValidateSet("Toggle", "UntilSilence")]
    [string]$Mode = "Toggle",
    # Pre-recorded follow-up from wake-local (same open stream — no dshow handoff).
    [string]$ExistingWav = "",
    [int]$FollowUpDepth = 0,
    # True when re-opening after Jarvis asked a question (no second wake beep).
    [switch]$IsFollowUp
  )

  # Fresh wake / F8 turn — allow a new conversational session.
  if (-not $IsFollowUp) {
    $script:SessionEnded = $false
    $script:EmptyRearms = 0
    # A stale stop flag (e.g. left by a Gemini Live "stand down") would end this
    # new session right after its first reply. The brain re-creates it if needed.
    Remove-Item -LiteralPath (Join-Path $env:APPDATA "tiny-engineer\session-stop.json") -Force -ErrorAction SilentlyContinue
  }

  $turnId = New-DebugTurnId
  # Speculative follow-up listen (after Jarvis's reply): hold off creating a new
  # dashboard turn until real speech is heard, so a quiet room doesn't wipe out
  # the completed turn with an empty/error follow-up card.
  $deferTurnEvents = ($IsFollowUp -and -not ($ExistingWav -and (Test-Path -LiteralPath $ExistingWav)))
  if (-not $deferTurnEvents) {
    Invoke-DebugEvent -TurnId $turnId -Stage "wake" -Status "end" -Detail @{
      mode = $Mode
      follow_up = [bool]$IsFollowUp
    }
  }

  $code = 0
  $listenMs = $null
  if ($ExistingWav -and (Test-Path -LiteralPath $ExistingWav)) {
    $wav = $ExistingWav
    Invoke-DebugEvent -TurnId $turnId -Stage "listening" -Status "end" -Detail @{ source = "wake-local" }
  } else {
    $wav = Join-Path $env:TEMP ("te-ptt-{0:yyyyMMdd-HHmmss-fff}.wav" -f (Get-Date))
    $listenT0 = Get-Date
    if (-not $deferTurnEvents) {
      Invoke-DebugEvent -TurnId $turnId -Stage "listening" -Status "start"
    }
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    Set-MicLive $true ($(if ($IsFollowUp) { "follow_up" } else { "record" }))
    $recArgs = @{
      HoldKey = $script:Hotkey
      OutPath = $wav
    }
    if ($script:AudioDevice) { $recArgs.Device = $script:AudioDevice }
    if ($Mode -eq "UntilSilence") {
      if ($IsFollowUp) {
        # Jarvis just finished a question — open mic immediately, no ready-beep.
        # Short silence end + short no-speech abort so listening does not hang.
        $recArgs.MinSeconds = 0.65
        $recArgs.MaxSeconds = 8
        $recArgs.SilenceSeconds = 0.4
        $recArgs.NoSpeechSeconds = 5.0
        & $script:recordScript @recArgs -UntilSilence -FollowUp | Out-Null
      } else {
        $recArgs.MinSeconds = 1.8
        $recArgs.MaxSeconds = 15
        $recArgs.SilenceSeconds = 1.15
        $recArgs.NoSpeechSeconds = 8.0
        # Wake / F8 still needs BeepWhenReady (ffmpeg reopen after dshow handoff).
        & $script:recordScript @recArgs -UntilSilence -BeepWhenReady | Out-Null
      }
    } else {
      $recArgs.MinSeconds = 2.0
      & $script:recordScript @recArgs -Toggle | Out-Null
    }
    $code = $LASTEXITCODE
    Set-MicLive $false
    $listenMs = [int]((Get-Date) - $listenT0).TotalMilliseconds
    $ErrorActionPreference = $prevEap
    # End-beep only for F8 toggle (wake already had an instant ack beep).
    if ($Mode -eq "Toggle") {
      try { [Console]::Beep(620, 90) } catch {}
    }
    if (-not $deferTurnEvents) {
      if ($code -eq 0) {
        Invoke-DebugEvent -TurnId $turnId -Stage "listening" -Status "end"
      } else {
        Invoke-DebugEvent -TurnId $turnId -Stage "listening" -Status "error" -Detail @{ code = $code }
      }
    }
  }

  if ($code -eq 2) { return "quit" }
  if ($code -eq 6) {
    # Ctrl+Space while listening: stand down — same as saying it.
    Write-PttLog "stand down (Ctrl+Space) while listening"
    $script:SessionEnded = $true
    $script:EmptyRearms = 0
    Stop-ConversationSession
    $script:wakeCooldownUntil = (Get-Date).AddSeconds(4)
    try { [Console]::Beep(520, 80) } catch {}
    Wait-StandDownRelease
    if (-not $deferTurnEvents) {
      Invoke-DebugEvent -TurnId $turnId -Stage "answer" -Status "end" -Detail @{ reply = "(stand down)"; hard_stop = $true }
    }
    return "ok"
  }
  if ($code -eq 3 -or $code -eq 4 -or $code -eq 5) {
    $why = switch ($code) {
      3 { "too short" }
      4 { "empty recording" }
      5 { "silent" }
    }
    Write-PttLog "record $why (exit $code)"
    if (-not $deferTurnEvents) {
      Invoke-DebugEvent -TurnId $turnId -Stage "error" -Status "error" -Detail @{ error = $why }
    }
    if ($IsFollowUp -and (Test-ConversationSessionActive)) {
      if ($null -eq $script:EmptyRearms) { $script:EmptyRearms = 0 }
      $script:EmptyRearms++
      # Cap silent re-arms so a missed hard-stop / quiet room cannot loop forever.
      if ($script:EmptyRearms -ge 2) {
        Write-PttLog "follow-up empty re-arm cap — ending session"
        Stop-ConversationSession
        $script:SessionEnded = $true
        $script:wakeCooldownUntil = (Get-Date).AddSeconds(4)
        return "ok"
      }
      Write-PttLog ("follow-up $why — re-arming session listen ($($script:EmptyRearms)/2)")
      Start-Sleep -Milliseconds 280
      try {
        return (Invoke-RecordedTurn -Mode UntilSilence -FollowUpDepth ($FollowUpDepth + 1) -IsFollowUp)
      } catch {
        Write-PttLog ("follow-up re-arm error: " + $_.Exception.Message)
      }
      return "ok"
    }
    if ($code -eq 3) {
      Invoke-Speak "Too short. Say Jarviis, then ask your question."
    } elseif ($code -eq 4) {
      Invoke-Speak "That recording was empty. Try again."
    } else {
      Invoke-Speak "I didn't hear anything. Try again a bit louder."
    }
    return "ok"
  }
  if ($code -ne 0) {
    Write-PttLog "record-ptt exited $code"
    Invoke-DebugEvent -TurnId $turnId -Stage "error" -Status "error" -Detail @{ error = "record exit $code" }
    Invoke-Speak "I could not hear the microphone."
    return "ok"
  }

  if (-not (Test-Path -LiteralPath $wav)) {
    $fallback = Join-Path $env:TEMP "te-last-ptt.wav"
    if (Test-Path -LiteralPath $fallback) { $wav = $fallback }
  }
  if (-not (Test-Path -LiteralPath $wav)) {
    Write-PttLog "No WAV from PTT"
    Invoke-DebugEvent -TurnId $turnId -Stage "error" -Status "error" -Detail @{ error = "no wav" }
    Invoke-Speak "I could not save that recording."
    return "ok"
  }

    try {
    Write-Host "  hearing… ($([int]((Get-Item -LiteralPath $wav).Length / 1KB)) KB)"
    Set-TrayTip "Tiny Engineer" "Hearing…" 1000
    $sttT0 = Get-Date
    if (-not $deferTurnEvents) {
      Invoke-DebugEvent -TurnId $turnId -Stage "stt" -Status "start"
    }
    # Do not start webcam until we know the transcript needs vision — speculative
    # capture made Snapshot look like a ~1s bottleneck on every wake turn.
    $transcript = Invoke-WhisperStt -WavPath $wav
    $sttMs = [int]((Get-Date) - $sttT0).TotalMilliseconds
    if ([string]::IsNullOrWhiteSpace($transcript)) {
      Write-PttLog "whisper empty size=$((Get-Item -LiteralPath $wav).Length)"
      Copy-Item -LiteralPath $wav -Destination (Join-Path $env:TEMP "te-last-fail.wav") -Force -ErrorAction SilentlyContinue
      if (-not $deferTurnEvents) {
        Invoke-DebugEvent -TurnId $turnId -Stage "stt" -Status "error" -Detail @{ error = "empty transcript" }
      }
      if ($IsFollowUp -and (Test-ConversationSessionActive)) {
        if ($null -eq $script:EmptyRearms) { $script:EmptyRearms = 0 }
        $script:EmptyRearms++
        if ($script:EmptyRearms -ge 2) {
          Write-PttLog "follow-up empty transcript cap — ending session"
          Stop-ConversationSession
          $script:SessionEnded = $true
          $script:wakeCooldownUntil = (Get-Date).AddSeconds(4)
          return "ok"
        }
        Write-PttLog ("follow-up empty transcript — re-arming ($($script:EmptyRearms)/2)")
        Start-Sleep -Milliseconds 280
        try {
          return (Invoke-RecordedTurn -Mode UntilSilence -FollowUpDepth ($FollowUpDepth + 1) -IsFollowUp)
        } catch {
          Write-PttLog ("follow-up re-arm error: " + $_.Exception.Message)
        }
        return "ok"
      }
      Invoke-Speak "I didn't catch that. Talk a little longer."
      return "ok"
    }
    # Successful speech resets the empty re-arm counter.
    $script:EmptyRearms = 0
    if ($deferTurnEvents) {
      Invoke-DebugEvent -TurnId $turnId -Stage "wake" -Status "end" -Detail @{ mode = $Mode; follow_up = $true; ms = 0 }
      Invoke-DebugEvent -TurnId $turnId -Stage "listening" -Status "end" -Detail @{ follow_up = $true; ms = $listenMs }
    }
    # If the utterance still starts with the wake word, strip it.
    $transcript = Strip-WakeWord $transcript $script:wakeStripRegex
    if ([string]::IsNullOrWhiteSpace($transcript)) {
      Invoke-DebugEvent -TurnId $turnId -Stage "stt" -Status "end" -Detail @{ transcript = "(wake only)"; ms = $sttMs }
      Invoke-Speak "Yes Boss?"
      # Arm session so the next ask needs no second Hey Jarvis.
      [void](Open-ConversationSession)
      if ((Test-AndConsume-FollowUpListen) -and $FollowUpDepth -lt 12) {
        Start-Sleep -Milliseconds 350
        $script:wakeCooldownUntil = (Get-Date).AddSeconds(8)
        try {
          return (Invoke-RecordedTurn -Mode UntilSilence -FollowUpDepth ($FollowUpDepth + 1) -IsFollowUp)
        } catch {
          Write-PttLog ("session listen after yes-boss error: " + $_.Exception.Message)
        }
      }
      return "ok"
    }
    $sttDetail = @{ transcript = $transcript; ms = $sttMs }
    $sttSpend = Read-LastSttSpend
    if ($sttSpend -and $sttSpend.deepgram_stt) {
      $sttDetail.deepgram_stt = $sttSpend.deepgram_stt
    }
    if ($sttSpend -and $sttSpend.openai_stt) {
      $sttDetail.openai_stt = $sttSpend.openai_stt
    }
    Invoke-DebugEvent -TurnId $turnId -Stage "stt" -Status "end" -Detail $sttDetail
    Invoke-DebugEvent -TurnId $turnId -Stage "command" -Status "end" -Detail @{ transcript = $transcript }

    # Hard stop — end session before eyes / brain; do not re-open follow-up mic.
    if (Test-HardStop $transcript) {
      Invoke-HardStop -Transcript $transcript -TurnId $turnId
      return "ok"
    }

    $needEyes = Test-NeedsEyes $transcript
    $jpg = $null
    if ($needEyes) {
      Invoke-DebugEvent -TurnId $turnId -Stage "eyes_capture" -Status "start"
      $eyeJob = Start-EyeCaptureAsync
      $jpg = Complete-EyeCapture $eyeJob
      if ($jpg) {
        Invoke-DebugEvent -TurnId $turnId -Stage "eyes_capture" -Status "end" -Detail @{ image = [IO.Path]::GetFileName($jpg) }
      } else {
        Invoke-DebugEvent -TurnId $turnId -Stage "eyes_capture" -Status "end" -Detail @{ skipped = $true; reason = "no image" }
      }
    }
    # Out-Null: node/brain stdout must not become this function's return value.
    if ($jpg) {
      Invoke-BrainTurn -Transcript $transcript -ImagePath $jpg -TurnId $turnId | Out-Null
    } elseif ($needEyes) {
      # Keep Eyes on — Invoke-BrainTurn will capture synchronously.
      Invoke-BrainTurn -Transcript $transcript -TurnId $turnId | Out-Null
    } else {
      # Non-visual: skip camera entirely.
      $prevEyes = $script:Eyes
      $script:Eyes = $false
      try {
        Invoke-BrainTurn -Transcript $transcript -TurnId $turnId | Out-Null
      } finally {
        $script:Eyes = $prevEyes
      }
    }

    # Talked over (or hotkey): the reply is already cut; take the new ask now.
    if ($script:LastBrainInterrupt) {
      $cut = $script:LastBrainInterrupt
      $script:LastBrainInterrupt = $null
      $script:wakeCooldownUntil = (Get-Date).AddSeconds(4)
      if ($FollowUpDepth -ge 12) { return "ok" }
      [void](Open-ConversationSession)
      $script:EmptyRearms = 0
      if ($cut.Reason -eq "hotkey") {
        while (Test-HoldDown) {
          [System.Windows.Forms.Application]::DoEvents()
          Start-Sleep -Milliseconds 40
        }
        Write-Host "$(Get-Date -Format 'HH:mm:ss') Listening… (press $holdHint again when done)"
        try { [Console]::Beep(980, 90) } catch {}
        return (Invoke-RecordedTurn -Mode Toggle -FollowUpDepth ($FollowUpDepth + 1) -IsFollowUp)
      }
      if ($cut.Wav -and (Test-Path -LiteralPath $cut.Wav)) {
        return (Invoke-RecordedTurn -Mode UntilSilence -ExistingWav $cut.Wav -FollowUpDepth ($FollowUpDepth + 1) -IsFollowUp)
      }
      return (Invoke-RecordedTurn -Mode UntilSilence -FollowUpDepth ($FollowUpDepth + 1) -IsFollowUp)
    }

    # Brain hard-stop (or PS hard-stop) must not leave the mic open.
    [void](Test-AndConsume-SessionStopFlag)

    # Conversational session (or screenshot follow-up): leave mic open — no second
    # Hey Jarvis / ready-beep. Cap depth at session max (~12).
    if (-not $script:SessionEnded -and (Test-AndConsume-FollowUpListen) -and $FollowUpDepth -lt 12) {
      Write-PttLog ("session listen — leaving mic open (depth=$FollowUpDepth)")
      # Settle so the last robot syllable is not captured as the next utterance.
      Start-Sleep -Milliseconds 350
      # Keep wake-local from double-firing while the session is still open.
      $script:wakeCooldownUntil = (Get-Date).AddSeconds(8)
      try {
        [void](Invoke-RecordedTurn -Mode UntilSilence -FollowUpDepth ($FollowUpDepth + 1) -IsFollowUp)
      } catch {
        Write-PttLog ("session listen error: " + $_.Exception.Message)
      }
    }

    # Avoid re-hearing the robot / room echo as another wake.
    $script:wakeCooldownUntil = (Get-Date).AddSeconds(4)
    return "ok"
  } finally {
    if ($eyeJob) { Stop-EyeCaptureAsync $eyeJob }
    # Keep last wav for debug inspection.
    try {
      if (Test-Path -LiteralPath $wav) {
        Copy-Item -LiteralPath $wav -Destination (Join-Path $env:TEMP "te-debug-last.wav") -Force -ErrorAction SilentlyContinue
      }
    } catch {}
    Remove-Item -LiteralPath $wav -Force -ErrorAction SilentlyContinue
  }
}

if (-not (Test-Path -LiteralPath $chatJs)) { throw "brain chat.mjs not found at $chatJs" }
if (-not (Test-Path -LiteralPath $recordScript)) { throw "record-ptt.ps1 missing" }
if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) {
  throw "node.exe not found. Install Node.js 18+."
}
Assert-Ffmpeg | Out-Null
Ensure-OpenAiKey

$fileEnv = Read-UserEnvFile
if (-not $env:OPENAI_MODEL -and $fileEnv.ContainsKey("OPENAI_MODEL") -and $fileEnv["OPENAI_MODEL"]) {
  $env:OPENAI_MODEL = $fileEnv["OPENAI_MODEL"]
}
if ($fileEnv.ContainsKey("TINY_ENGINEER_WAKE_WORD")) {
  $envWake = [string]$fileEnv["TINY_ENGINEER_WAKE_WORD"]
  if ($envWake -match '^(off|0|false|no)$') {
    $WakeEnabled = $false
  } elseif ($envWake) {
    $WakeWord = $envWake
    $WakeEnabled = $true
  }
}
if (-not $AudioDevice) {
  if ($env:TINY_ENGINEER_AUDIO_DEVICE) {
    $AudioDevice = $env:TINY_ENGINEER_AUDIO_DEVICE
  } elseif ($fileEnv.ContainsKey("TINY_ENGINEER_AUDIO_DEVICE") -and $fileEnv["TINY_ENGINEER_AUDIO_DEVICE"]) {
    $AudioDevice = $fileEnv["TINY_ENGINEER_AUDIO_DEVICE"]
  }
}
if (-not $VideoDevice) {
  if ($env:TINY_ENGINEER_VIDEO_DEVICE) {
    $VideoDevice = $env:TINY_ENGINEER_VIDEO_DEVICE
  } elseif ($fileEnv.ContainsKey("TINY_ENGINEER_VIDEO_DEVICE") -and $fileEnv["TINY_ENGINEER_VIDEO_DEVICE"]) {
    $VideoDevice = $fileEnv["TINY_ENGINEER_VIDEO_DEVICE"]
  }
}

$audioName = Resolve-DshowAudioDevice -Preferred $AudioDevice
$modelLabel = if ($env:OPENAI_MODEL) { $env:OPENAI_MODEL } else { "gpt-4o-mini" }
$holdHint = if ($Hotkey -eq "CtrlShiftSpace") { "Ctrl+Shift+Space" } else { "F8" }
$wakeRegex = Get-WakeRegex $WakeWord
$wakeStripRegex = Get-WakeStripRegex

# Script-scoped for helpers
$script:Eyes = $Eyes
$script:Hotkey = $Hotkey
$script:AudioDevice = $AudioDevice
$script:VideoDevice = $VideoDevice
$script:audioName = $audioName
$script:recordScript = $recordScript
$script:captureScript = $captureScript
$script:chatJs = $chatJs
$script:wakeRegex = $wakeRegex
$script:wakeStripRegex = $wakeStripRegex
$script:wakeCooldownUntil = Get-Date
$script:wakeProc = $null
$script:wakeOut = $null
$script:wakeErr = $null
$script:SessionEnded = $false
$script:EmptyRearms = 0
$script:useLocalWake = $false

$script:shouldQuit = $false
$script:consoleVisible = $true
$script:notify = New-Object System.Windows.Forms.NotifyIcon
$script:notify.Icon = [System.Drawing.SystemIcons]::Application
$script:notify.Text = if ($WakeEnabled) { "Tiny Engineer (Hey Jarvis / $holdHint)" } else { "Tiny Engineer PTT ($holdHint)" }
$script:notify.Visible = $true
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$statusItem = $menu.Items.Add("…")
$statusItem.Enabled = $false
[void]$menu.Items.Add("-")
$script:showItem = $menu.Items.Add("Hide window")
$script:showItem.add_Click({ Toggle-PttConsole })
[void]$menu.Items.Add("-")
$quitItem = $menu.Items.Add("Quit")
$quitItem.add_Click({ $script:shouldQuit = $true })
$script:notify.ContextMenuStrip = $menu
$script:notify.add_DoubleClick({ Toggle-PttConsole })

if ($WakeEnabled -and (Test-Path -LiteralPath $wakeLocalPy) -and (Get-PythonExe)) {
  $script:useLocalWake = Start-WakeListener
  if ($script:useLocalWake) {
    Write-PttLog "local wake listener started"
  } else {
    Write-PttLog "local wake failed to start — check python/openwakeword"
  }
}

Write-Host "Tiny Engineer global PTT"
Write-Host "  hotkey:   $holdHint (works in any app)"
if ($WakeEnabled -and $script:useLocalWake) {
  Write-Host "  wake:     local — say 'Hey Jarvis' (instant), then ask"
} elseif ($WakeEnabled) {
  Write-Host "  wake:     cloud STT (slower) — say '$WakeWord'"
} else {
  Write-Host "  wake:     off"
}
Write-Host "  model:    $modelLabel"
Write-Host "  stt:      OpenAI Whisper (questions)"
Write-Host "  mic:      $audioName"
Write-Host "  eyes:     $(if ($Eyes) { 'on when asked (vision)' } else { 'off' })"
Write-Host ""
if ($WakeEnabled -and $script:useLocalWake) {
  Write-Host "Say 'Hey Jarvis' — or press $holdHint — then talk. Pause when done."
} elseif ($WakeEnabled) {
  Write-Host "Say $WakeWord — or press $holdHint — then talk. Pause when done."
} else {
  Write-Host "Press $holdHint to start talking, press $holdHint again to send."
}
Write-Host "Tray icon (notification area) → Show/Hide window, or Quit."
Write-Host "Esc quits only while the console window is visible."
Write-Host ""
if ($WakeEnabled -and $script:useLocalWake) {
  Set-TrayTip "Tiny Engineer" "Say Hey Jarvis, or press $holdHint" 3500
  $statusItem.Text = "Hey Jarvis · or $holdHint"
} elseif ($WakeEnabled) {
  Set-TrayTip "Tiny Engineer" "Say $WakeWord, or press $holdHint" 3500
  $statusItem.Text = "Say $WakeWord · or $holdHint"
} else {
  Set-TrayTip "Tiny Engineer" "Press $holdHint to talk, press again to send" 3000
  $statusItem.Text = "Press $holdHint · again to send"
}

if (-not $ShowConsole) {
  Hide-PttConsole
  Set-TrayTip "Tiny Engineer" "Running in tray — right-click → Show window" 4000
}

$VK_ESCAPE = 0x1B
$wasDown = $false
$sdWasDown = Test-StandDownDown
$wakeProbePath = Join-Path $env:TEMP "te-wake-probe.wav"
$script:nextReminderCheck = Get-Date

try {
  while (-not $script:shouldQuit) {
    [System.Windows.Forms.Application]::DoEvents()

    # Esc only when the console is visible (hidden window should not steal Esc).
    if ($script:consoleVisible -and (Test-KeyDown $VK_ESCAPE)) {
      Write-Host "Bye."
      break
    }

    if ((Get-Date) -ge $script:nextReminderCheck) {
      $script:nextReminderCheck = (Get-Date).AddSeconds(20)
      try { Invoke-DueReminders } catch {}
    }

    # --- Ctrl+Space (stand down): end an open conversation session while idle ---
    $sdNow = Test-StandDownDown
    if ($sdNow -and -not $sdWasDown) {
      $sdWasDown = $true
      if ((Test-Path -LiteralPath (Get-ConversationSessionPath)) -or (Test-Path -LiteralPath (Join-Path $env:APPDATA "tiny-engineer\await-reply.json"))) {
        Write-PttLog "stand down (Ctrl+Space) — idle session ended"
        $script:SessionEnded = $true
        Stop-ConversationSession
        $script:wakeCooldownUntil = (Get-Date).AddSeconds(4)
        try { [Console]::Beep(520, 80) } catch {}
        Set-TrayTip "Tiny Engineer" "Standing down" 1200
      }
    } elseif (-not $sdNow) {
      $sdWasDown = $false
    }

    # --- F8 rising edge (always available) ---
    $down = Test-HoldDown
    if ($down -and -not $wasDown) {
      $wasDown = $true
      Stop-WakeListener  # free the mic for ffmpeg
      try {
        if ((Get-VoiceMode) -eq "live") {
          Write-Host "$(Get-Date -Format 'HH:mm:ss') Gemini Live… (press $holdHint to end)"
          try { [Console]::Beep(980, 90) } catch {}
          Set-TrayTip "Tiny Engineer" "Gemini Live — press $holdHint to end" 2500
          $liveCode = Invoke-LiveSession
          if ($liveCode -eq 3) {
            try { Invoke-Speak "Gemini Live could not connect. Check the Gemini key." } catch {}
          }
          continue
        }
        Write-Host "$(Get-Date -Format 'HH:mm:ss') Listening… (press $holdHint again when done)"
        try { [Console]::Beep(980, 90) } catch {}
        Set-TrayTip "Tiny Engineer" "Listening… press $holdHint again when done" 2500
        $result = Invoke-RecordedTurn -Mode Toggle
        if ($result -eq "quit") { break }
      } catch {
        $msg = [string]$_.Exception.Message
        Write-PttLog ("ERROR: " + $msg)
        try { Invoke-Speak "Something went wrong. Check the PTT log." } catch {}
      } finally {
        while ((Test-HoldDown) -and -not $script:shouldQuit) {
          [System.Windows.Forms.Application]::DoEvents()
          Start-Sleep -Milliseconds 40
        }
        $wasDown = $false
        $script:wakeCooldownUntil = (Get-Date).AddSeconds(1.5)
        if ($WakeEnabled -and $script:useLocalWake) { [void](Start-WakeListener) }
      }
      continue
    }
    if (-not $down) { $wasDown = $false }

    if (-not $WakeEnabled) {
      Start-Sleep -Milliseconds 40
      continue
    }

    # --- Local wake (Hey Jarvis) — signal file, no cloud ---
    if ($script:useLocalWake) {
      if ((Get-Date) -lt $script:wakeCooldownUntil) {
        Start-Sleep -Milliseconds 40
        continue
      }
      if (-not $script:wakeProc -or $script:wakeProc.HasExited) {
        # Process died without signal — restart.
        if ($script:wakeProc -and $script:wakeProc.HasExited -and -not (Test-WakeSignal)) {
          $errTail = ""
          if ($script:wakeErr -and (Test-Path -LiteralPath $script:wakeErr)) {
            $errTail = ((Get-Content -LiteralPath $script:wakeErr -EA SilentlyContinue) | Select-Object -Last 1)
          }
          Write-PttLog "local wake process died; restarting. $errTail"
        }
        [void](Start-WakeListener)
        Start-Sleep -Milliseconds 100
        continue
      }

      $score = Test-WakeSignal
      if (-not $score) {
        Start-Sleep -Milliseconds 40
        continue
      }

      # wake-local beeps + records on the open stream, then writes WAKE+WAV.
      $uttWav = Get-WakeUtteranceWav
      Write-PttLog "local wake hit score=$score wav=$(if ($uttWav) { $uttWav } else { 'none' })"
      Clear-WakeSignal
      # Wait for wake-local to exit (it already finished the utterance).
      if ($script:wakeProc -and -not $script:wakeProc.HasExited) {
        try { [void]$script:wakeProc.WaitForExit(2000) } catch {}
      }
      Stop-WakeListener
      Set-TrayTip "Tiny Engineer" "Hearing…" 2000
      try {
        if ((Get-VoiceMode) -eq "live") {
          $liveCode = Invoke-LiveSession -Wav $uttWav
          if ($liveCode -eq 3 -and $uttWav) {
            Write-PttLog "live connect failed — classic turn fallback"
            $result = Invoke-RecordedTurn -Mode UntilSilence -ExistingWav $uttWav
          } else {
            $result = "live"
          }
        } elseif ($uttWav) {
          $result = Invoke-RecordedTurn -Mode UntilSilence -ExistingWav $uttWav
        } else {
          # Older wake-local without inline record — fall back to ffmpeg path.
          Write-Host "$(Get-Date -Format 'HH:mm:ss') Listening… (pause when done)"
          $result = Invoke-RecordedTurn -Mode UntilSilence
        }
        Write-PttLog "wake turn finished: $result"
        if ($result -eq "quit") { break }
      } catch {
        Write-PttLog ("ERROR after local wake: " + $_.Exception.Message)
        try { Invoke-Speak "Something went wrong." } catch {}
      }
      $script:wakeCooldownUntil = (Get-Date).AddSeconds(1.0)
      if (-not $script:shouldQuit) { [void](Start-WakeListener) }
      continue
    }

    # --- Cloud wake fallback (slow) ---
    if ((Get-Date) -lt $script:wakeCooldownUntil) {
      Start-Sleep -Milliseconds 80
      continue
    }

    $chunkSec = 1.0
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $okChunk = $false
    try {
      $okChunk = Record-MicSnippet -DeviceName $audioName -OutPath $wakeProbePath -Seconds $chunkSec
    } catch {
      Write-PttLog ("wake chunk error: " + $_.Exception.Message)
      Start-Sleep -Milliseconds 100
      continue
    }
    $ErrorActionPreference = $prevEap
    if (-not $okChunk) {
      Start-Sleep -Milliseconds 30
      continue
    }

    $peak = Get-WavPeakAmp $wakeProbePath
    if ($peak -lt 1200) {
      Remove-Item -LiteralPath $wakeProbePath -Force -ErrorAction SilentlyContinue
      continue
    }

    Write-PttLog ("wake check peak=$peak")
    $heard = Invoke-WhisperStt -WavPath $wakeProbePath
    Remove-Item -LiteralPath $wakeProbePath -Force -ErrorAction SilentlyContinue
    if (-not $heard) { continue }
    if (-not (Test-WakeHit $heard $wakeRegex)) { continue }

    Write-PttLog "wake hit: $heard"
    # BeepWhenReady inside record-ptt (mic must be open before the user talks).
    Set-TrayTip "Tiny Engineer" "Listening… pause when done" 2500
    try {
      $result = Invoke-RecordedTurn -Mode UntilSilence
      Write-PttLog "wake turn finished: $result"
      if ($result -eq "quit") { break }
    } catch {
      Write-PttLog ("ERROR after wake: " + $_.Exception.Message)
      try { Invoke-Speak "Something went wrong." } catch {}
    }
  }
} finally {
  Stop-WakeListener
  if ($script:notify) {
    $script:notify.Visible = $false
    $script:notify.Dispose()
  }
}
