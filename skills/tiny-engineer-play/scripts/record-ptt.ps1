# Record PC mic while a hold-key is pressed (push-to-talk).
# Usage:
#   record-ptt.ps1
#   record-ptt.ps1 -HoldKey F8
#   record-ptt.ps1 -OutPath C:\temp\utt.wav -Device "Microphone"
# Prints the WAV path on success. Esc cancels (exit 2).
param(
  [string]$OutPath = "",
  [string]$Device = "",
  [int]$MaxSeconds = 30,
  # Whisper often returns empty on sub-second clips; keep a real utterance window.
  [double]$MinSeconds = 2.0,
  [ValidateSet("Space", "F8", "CtrlShiftSpace")]
  [string]$HoldKey = "Space",

  # Caller already saw the hold key down (global-ptt); start capturing immediately.
  [switch]$SkipWait,

  # Press once to start, press again (or Esc / max time) to stop. Better for F8.
  [switch]$Toggle,

  # Hands-free: start now, stop after trailing silence (or F8 / Esc / max).
  [switch]$UntilSilence,

  # Quiet stretch that ends an UntilSilence take (seconds).
  [double]$SilenceSeconds = 1.15,

  # Beep only after the mic is actually open (so the user does not talk into a dead handoff).
  [switch]$BeepWhenReady,

  # Extra grace after wake before "no speech" abort (seconds).
  [double]$NoSpeechSeconds = 6.0,

  # Post-question reply: tighter silence end, shorter arm window, no wake handoff pad.
  [switch]$FollowUp
)

$ErrorActionPreference = "Stop"
. "$PSScriptRoot\dshow-devices.ps1"

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class TeKb {
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
}
"@ -ErrorAction SilentlyContinue | Out-Null

function Test-KeyDown([int]$Vk) {
  return (([TeKb]::GetAsyncKeyState($Vk) -band 0x8000) -ne 0)
}

# Ctrl+Space (no Shift/Alt) = stand down. Exit 6 tells global-ptt to end the session.
function Test-StandDown {
  return (
    (Test-KeyDown 0x20) -and
    (Test-KeyDown 0x11) -and
    -not (Test-KeyDown 0x10) -and
    -not (Test-KeyDown 0x12)
  )
}

function Test-HoldDown {
  switch ($HoldKey) {
    "F8" { return (Test-KeyDown 0x77) }
    "CtrlShiftSpace" {
      return (
        (Test-KeyDown 0x20) -and
        (Test-KeyDown 0x11) -and
        (Test-KeyDown 0x10)
      )
    }
    default { return (Test-KeyDown 0x20) }
  }
}

# Peak dBFS of the last Seconds of a live pcm_s16le mono 16 kHz WAV (no ffmpeg).
function Get-WavTailPeakDb {
  param(
    [string]$Path,
    [double]$Seconds = 0.4
  )
  try {
    $fs = [System.IO.File]::Open(
      $Path,
      [System.IO.FileMode]::Open,
      [System.IO.FileAccess]::Read,
      [System.IO.FileShare]::ReadWrite
    )
    try {
      $len = $fs.Length
      if ($len -lt 800) { return -90.0 }
      $want = [int](16000 * $Seconds * 2)
      if ($want -lt 400) { $want = 400 }
      $start = [Math]::Max(44L, $len - $want)
      if (($start % 2L) -eq 1L) { $start++ }
      $fs.Position = $start
      $n = [int]($len - $start)
      if ($n -lt 4) { return -90.0 }
      $buf = New-Object byte[] $n
      $read = $fs.Read($buf, 0, $n)
      $peak = 0
      for ($i = 0; $i -lt ($read - 1); $i += 2) {
        $s = [BitConverter]::ToInt16($buf, $i)
        $a = [Math]::Abs([int]$s)
        if ($a -gt $peak) { $peak = $a }
      }
      if ($peak -lt 1) { return -90.0 }
      return [double](20.0 * [Math]::Log10($peak / 32768.0))
    } finally {
      $fs.Dispose()
    }
  } catch {
    return $null
  }
}

$VK_ESCAPE = 0x1B

$ffmpeg = Assert-Ffmpeg
$mic = Resolve-DshowAudioDevice -Preferred $Device

if (-not $OutPath) {
  $OutPath = Join-Path $env:TEMP ("te-ptt-{0:yyyyMMdd-HHmmss-fff}.wav" -f (Get-Date))
}

$holdHint = switch ($HoldKey) {
  "F8" { "F8" }
  "CtrlShiftSpace" { "Ctrl+Shift+Space" }
  default { "Space" }
}
if ($UntilSilence) {
  # Start immediately (wake word already heard).
} elseif ($Toggle) {
  # Start immediately (caller already got the first key press).
} elseif (-not $SkipWait) {
  Write-Host "Hold $holdHint to talk. Esc to cancel."

  while ($true) {
    if (Test-KeyDown $VK_ESCAPE) {
      Write-Host "Cancelled."
      exit 2
    }
    if (Test-HoldDown) { break }
    Start-Sleep -Milliseconds 40
  }

  Start-Sleep -Milliseconds 80
  if (-not (Test-HoldDown)) {
    # Short tap — not Esc. Caller may keep listening for the next hold.
    Write-Host "Cancelled."
    exit 3
  }
} elseif (-not (Test-HoldDown)) {
  Write-Host "Cancelled."
  exit 3
}

if ($UntilSilence) {
  Write-Host "Listening… stop when you pause (or press $holdHint)."
} elseif ($Toggle) {
  Write-Host "Listening… press $holdHint again when done."
} else {
  Write-Host "Listening…"
}

# Warm-up + PCM wav. volume boost helps quiet mics for Whisper.
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $ffmpeg
$psi.Arguments = "-y -f dshow -rtbufsize 100M -i audio=`"$mic`" -ac 1 -ar 16000 -c:a pcm_s16le -af `"highpass=f=80,volume=12dB`" -t $MaxSeconds -flush_packets 1 `"$OutPath`""
$psi.UseShellExecute = $false
$psi.RedirectStandardInput = $true
$psi.RedirectStandardError = $true
$psi.RedirectStandardOutput = $true
$psi.CreateNoWindow = $true

$proc = $null
$opened = $false
# dshow is exclusive — after wake-local releases the mic, Windows may need a
# couple of retries before ffmpeg can open it.
# IMPORTANT: do NOT kill a still-running ffmpeg just because the WAV has not
# grown yet — dshow often takes 0.5–1s before the first bytes land.
for ($attempt = 1; $attempt -le 8; $attempt++) {
  Remove-Item -LiteralPath $OutPath -Force -ErrorAction SilentlyContinue
  $proc = New-Object System.Diagnostics.Process
  $proc.StartInfo = $psi
  try {
    [void]$proc.Start()
  } catch {
    Start-Sleep -Milliseconds (120 * $attempt)
    continue
  }

  $deadline = (Get-Date).AddMilliseconds(1200)
  while ((Get-Date) -lt $deadline) {
    if ($proc.HasExited) { break }
    if ((Test-Path -LiteralPath $OutPath) -and ((Get-Item -LiteralPath $OutPath).Length -gt 2000)) {
      $opened = $true
      break
    }
    Start-Sleep -Milliseconds 80
  }

  if ($opened) { break }

  if ($proc.HasExited) {
    $errTxt = ""
    try { $errTxt = $proc.StandardError.ReadToEnd() } catch {}
    Write-Host ("mic open attempt {0} failed: {1}" -f $attempt, (($errTxt -split "`r?`n" | Select-Object -Last 2) -join " "))
    Start-Sleep -Milliseconds (150 * $attempt)
    continue
  }

  # Still running after ~1.2s — treat as open even if the file is thin.
  $opened = $true
  break
}

if (-not $opened -or -not $proc -or $proc.HasExited) {
  Write-Host "Could not open microphone (device busy)."
  exit 4
}

if ($BeepWhenReady) {
  try {
    [Console]::Beep(1400, 55)
    [Console]::Beep(1050, 65)
  } catch {}
}

$started = Get-Date
$noFollowUpSpeech = $false
try {
  if ($UntilSilence) {
    # Poll trailing audio levels (Register-ObjectEvent runspaces cannot reliably
    # flip parent $script: flags, so do not use ffmpeg silencedetect events).
    $heardSpeech = $false
    $speechAt = $null
    $quietSince = $null
    # Follow-up: slightly easier "quiet" so ambient room noise does not hold the mic open.
    $speechPeakDb = if ($FollowUp) { -28.0 } else { -30.0 }
    $quietPeakDb = if ($FollowUp) { -32.0 } else { -34.0 }
    $noSpeechLimit = if ($FollowUp) {
      [Math]::Max($NoSpeechSeconds, $MinSeconds + 1.0)
    } else {
      [Math]::Max($NoSpeechSeconds, $MinSeconds + 2.0)
    }
    # Wake handoff needs a longer pad; follow-up after Jarvis already spoke can arm sooner.
    $armAfterSec = if ($FollowUp) { 0.25 } else { 0.9 }
    $tailMs = if ($FollowUp) { 180 } else { 450 }
    $pollMs = if ($FollowUp) { 70 } else { 120 }
    $sseofSec = 0.85
    while (-not $proc.HasExited) {
      if (Test-KeyDown $VK_ESCAPE) {
        try { $proc.Kill() } catch {}
        Write-Host "Cancelled."
        exit 2
      }
      if (Test-StandDown) {
        try { $proc.Kill() } catch {}
        Write-Host "Stand down."
        exit 6
      }
      # Optional: F8 also ends the take.
      if (((Get-Date) - $started).TotalSeconds -ge 0.6 -and (Test-HoldDown)) { break }
      $held = ((Get-Date) - $started).TotalSeconds
      if ($held -ge $MaxSeconds) { break }

      $tmax = $null
      if ((Test-Path -LiteralPath $OutPath) -and ((Get-Item -LiteralPath $OutPath).Length -gt 6000)) {
        if ($FollowUp) {
          # Fast in-process PCM peak — ffmpeg volumedetect was adding ~0.3–0.5s per poll.
          $tmax = Get-WavTailPeakDb -Path $OutPath -Seconds 0.35
        } else {
          $vdTmp = Join-Path $env:TEMP ("te-ptt-tail-{0}.txt" -f [guid]::NewGuid().ToString("n"))
          $prev = $ErrorActionPreference
          $ErrorActionPreference = "Continue"
          & $ffmpeg -sseof (-1 * $sseofSec) -i $OutPath -af volumedetect -f null NUL 2>$vdTmp | Out-Null
          $ErrorActionPreference = $prev
          $tail = Get-Content -LiteralPath $vdTmp -Raw -ErrorAction SilentlyContinue
          Remove-Item -LiteralPath $vdTmp -Force -ErrorAction SilentlyContinue
          if ($tail -match 'max_volume:\s*([-\d.]+)\s*dB') {
            $tmax = [double]$Matches[1]
          }
        }
      }

      if ($null -ne $tmax) {
        if ($held -lt $armAfterSec) {
          # Still in handoff window — do not arm silence-stop yet.
        } elseif ($tmax -ge $speechPeakDb) {
          if (-not $heardSpeech) { $speechAt = Get-Date }
          $heardSpeech = $true
          $quietSince = $null
        } elseif ($heardSpeech -and $tmax -lt $quietPeakDb) {
          # Keep recording at least MinSeconds after speech starts.
          $speechHeld = if ($speechAt) { ((Get-Date) - $speechAt).TotalSeconds } else { 0 }
          if ($speechHeld -ge $MinSeconds) {
            if ($null -eq $quietSince) { $quietSince = Get-Date }
            elseif (((Get-Date) - $quietSince).TotalSeconds -ge $SilenceSeconds) { break }
          }
        } else {
          $quietSince = $null
        }
      }

      # Nobody spoke after the wake — stop instead of hanging until MaxSeconds.
      if (-not $heardSpeech -and $held -ge $noSpeechLimit) {
        $noFollowUpSpeech = $true
        Write-Host "No follow-up speech."
        break
      }
      Start-Sleep -Milliseconds $pollMs
    }
    # Tail so the last word + ffmpeg disk buffer are not chopped on kill.
    if (-not $proc.HasExited) { Start-Sleep -Milliseconds $tailMs }
    if ((Test-HoldDown)) {
      $stopWait = Get-Date
      while ((Test-HoldDown) -and (((Get-Date) - $stopWait).TotalMilliseconds -lt 1500)) {
        Start-Sleep -Milliseconds 40
      }
    }
  } elseif ($Toggle) {
    # Ignore the start key until it is released, then wait for a second press.
    while ((Test-HoldDown) -and -not $proc.HasExited) {
      if (Test-KeyDown $VK_ESCAPE) {
        try { $proc.Kill() } catch {}
        Write-Host "Cancelled."
        exit 2
      }
      if (((Get-Date) - $started).TotalSeconds -ge $MaxSeconds) { break }
      Start-Sleep -Milliseconds 40
    }
    # Debounce release bounce + arm so a double-tap cannot end instantly.
    # Arm after a short debounce; still enforce MinSeconds before killing ffmpeg.
    $armMs = 500
    $armedAt = (Get-Date).AddMilliseconds($armMs)
    while (-not $proc.HasExited) {
      if (Test-KeyDown $VK_ESCAPE) {
        try { $proc.Kill() } catch {}
        Write-Host "Cancelled."
        exit 2
      }
      if (Test-StandDown) {
        try { $proc.Kill() } catch {}
        Write-Host "Stand down."
        exit 6
      }
      if (((Get-Date) - $started).TotalSeconds -ge $MaxSeconds) { break }
      if ((Get-Date) -ge $armedAt -and (Test-HoldDown)) { break }
      Start-Sleep -Milliseconds 40
    }
    # Wait for the stop key to release so the caller does not re-trigger.
    $stopWait = Get-Date
    while ((Test-HoldDown) -and (((Get-Date) - $stopWait).TotalMilliseconds -lt 1500)) {
      Start-Sleep -Milliseconds 40
    }
    # Keep a little tail so the last word is not chopped.
    if (-not $proc.HasExited) { Start-Sleep -Milliseconds 350 }
  } else {
    while (-not $proc.HasExited) {
      if (-not (Test-HoldDown)) { break }
      if (Test-KeyDown $VK_ESCAPE) {
        try { $proc.Kill() } catch {}
        Write-Host "Cancelled."
        exit 2
      }
      if (((Get-Date) - $started).TotalSeconds -ge $MaxSeconds) { break }
      Start-Sleep -Milliseconds 40
    }
  }
  # Enforce a minimum capture window so Whisper gets real audio.
  $held = ((Get-Date) - $started).TotalSeconds
  if ($held -lt $MinSeconds -and -not $proc.HasExited) {
    Start-Sleep -Milliseconds ([int](($MinSeconds - $held) * 1000))
  }
} finally {
  if (-not $proc.HasExited) {
    try {
      $proc.StandardInput.Write("q")
      $proc.StandardInput.Flush()
    } catch {}
    if (-not $proc.WaitForExit(2500)) {
      try { $proc.Kill() } catch {}
      [void]$proc.WaitForExit(1000)
    }
  }
  # Drain stderr so the process can exit cleanly.
  try { [void]$proc.StandardError.ReadToEnd() } catch {}
}

Write-Host "Got it…"
if ($FollowUp -and $noFollowUpSpeech) {
  exit 5
}

# Soft failures (exit codes) so callers under $ErrorActionPreference Stop
# do not collapse into a generic "That did not work." catch.
#   4 = missing / too short file
#   5 = silent / too quiet
if (-not (Test-Path -LiteralPath $OutPath)) {
  Write-Error "PTT recording failed (device: $mic)."
  exit 4
}
$info = Get-Item -LiteralPath $OutPath
if ($info.Length -lt 2000) {
  Write-Host ("Recording too short ({0} bytes, mic: {1})." -f $info.Length, $mic)
  exit 4
}

# ffmpeg often exits mid-stream with RIFF/data sizes set to 0xFFFFFFFF.
# OpenAI Whisper then treats the clip as empty and echoes the STT prompt
# ("Jarvis.") — remux so the header matches the PCM on disk.
try {
  $fs = [IO.File]::Open($OutPath, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
  $br = New-Object IO.BinaryReader($fs)
  $null = $br.ReadBytes(4)
  $riffSize = $br.ReadUInt32()
  $br.Close(); $fs.Close()
  $needFix = ($riffSize -eq [uint32]::MaxValue)
  if (-not $needFix) {
    $raw = [IO.File]::ReadAllBytes($OutPath)
    for ($i = 0; $i -le $raw.Length - 8; $i++) {
      if ($raw[$i] -eq 0x64 -and $raw[$i+1] -eq 0x61 -and $raw[$i+2] -eq 0x74 -and $raw[$i+3] -eq 0x61) {
        $dataSize = [BitConverter]::ToUInt32($raw, $i + 4)
        if ($dataSize -eq [uint32]::MaxValue) { $needFix = $true }
        break
      }
    }
  }
  if ($needFix) {
    $fixed = "$OutPath.fixed.wav"
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    & $ffmpeg -hide_banner -y -err_detect ignore_err -i $OutPath -c:a pcm_s16le $fixed 2>$null | Out-Null
    $ErrorActionPreference = $prevEap
    if ((Test-Path -LiteralPath $fixed) -and ((Get-Item -LiteralPath $fixed).Length -gt 2000)) {
      Move-Item -LiteralPath $fixed -Destination $OutPath -Force
      Write-Host "Repaired WAV header for STT."
    } else {
      Remove-Item -LiteralPath $fixed -Force -ErrorAction SilentlyContinue
    }
  }
} catch {
  Write-Host ("WAV repair skipped: " + $_.Exception.Message)
}

# Silence check: short desk takes often have a low *mean* (quiet gaps) even when
# speech peaks are fine. Gate on max_volume; only treat as silent when both
# mean and max are dead (true empty / muted mic).
$vdPath = Join-Path $env:TEMP ("te-ptt-vd-{0}.txt" -f [guid]::NewGuid().ToString("n"))
try {
  $prevEap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  & $ffmpeg -i $OutPath -af volumedetect -f null NUL 2>$vdPath | Out-Null
  $ErrorActionPreference = $prevEap
  $vd = Get-Content -LiteralPath $vdPath -Raw -ErrorAction SilentlyContinue
  $mean = $null
  $max = $null
  if ($vd -match 'mean_volume:\s*([-\d.]+)\s*dB') { $mean = [double]$Matches[1] }
  if ($vd -match 'max_volume:\s*([-\d.]+)\s*dB') { $max = [double]$Matches[1] }
  if ($null -ne $mean -and $null -ne $max) {
    Write-Host ("level mean={0:N1} dB max={1:N1} dB ({2})" -f $mean, $max, $mic)
    # True silence: no speech peaks (max < -35) and very quiet overall.
    if ($max -lt -35 -and $mean -lt -50) {
      Write-Host ("Mic looks silent (mean {0:N1} max {1:N1} dB, device: {2})." -f $mean, $max, $mic)
      exit 5
    }
  }
} finally {
  Remove-Item -LiteralPath $vdPath -Force -ErrorAction SilentlyContinue
}

$lastCopy = Join-Path $env:TEMP "te-last-ptt.wav"
Copy-Item -LiteralPath $OutPath -Destination $lastCopy -Force -ErrorAction SilentlyContinue

Write-Output $OutPath
exit 0
