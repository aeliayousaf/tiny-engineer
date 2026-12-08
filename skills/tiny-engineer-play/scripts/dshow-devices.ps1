# Shared DirectShow device helpers for Tiny Engineer see-chat.
# Dot-source: . "$PSScriptRoot\dshow-devices.ps1"

function Resolve-FfmpegPath {
  $cmd = Get-Command ffmpeg -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) { return $cmd.Source }

  $wingetRoot = Join-Path $env:LOCALAPPDATA "Microsoft\WinGet\Packages"
  if (Test-Path -LiteralPath $wingetRoot) {
    $hit = Get-ChildItem -Path $wingetRoot -Filter ffmpeg.exe -Recurse -ErrorAction SilentlyContinue |
      Where-Object { $_.FullName -match '\\bin\\ffmpeg\.exe$' } |
      Select-Object -First 1
    if ($hit) { return $hit.FullName }
  }

  foreach ($root in @(
      "$env:ProgramFiles\ffmpeg\bin\ffmpeg.exe",
      "${env:ProgramFiles(x86)}\ffmpeg\bin\ffmpeg.exe",
      "$env:LOCALAPPDATA\Microsoft\WinGet\Links\ffmpeg.exe"
    )) {
    if (Test-Path -LiteralPath $root) { return $root }
  }
  return $null
}

function Test-FfmpegAvailable {
  return [bool](Resolve-FfmpegPath)
}

function Assert-Ffmpeg {
  $p = Resolve-FfmpegPath
  if ($p) { return $p }
  throw "ffmpeg not found on PATH. Install with: winget install Gyan.FFmpeg"
}

function Invoke-FfmpegCaptureOutput {
  param([Parameter(Mandatory)][string[]]$ArgumentList)
  $ffmpeg = Assert-Ffmpeg
  $tmp = Join-Path $env:TEMP ("te-ffmpeg-out-{0}.txt" -f [guid]::NewGuid().ToString("n"))
  try {
    $p = Start-Process -FilePath $ffmpeg -ArgumentList $ArgumentList `
      -NoNewWindow -Wait -PassThru `
      -RedirectStandardError $tmp -RedirectStandardOutput "$tmp.stdout"
    $text = ""
    if (Test-Path -LiteralPath $tmp) { $text = Get-Content -LiteralPath $tmp -Raw -ErrorAction SilentlyContinue }
    return [pscustomobject]@{ ExitCode = $p.ExitCode; Text = $text }
  } finally {
    Remove-Item -LiteralPath $tmp, "$tmp.stdout" -Force -ErrorAction SilentlyContinue
  }
}

function Get-DshowDeviceList {
  $res = Invoke-FfmpegCaptureOutput -ArgumentList @(
    "-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy"
  )
  $stderr = [string]$res.Text
  $video = New-Object System.Collections.Generic.List[string]
  $audio = New-Object System.Collections.Generic.List[string]
  $section = $null

  foreach ($line in ($stderr -split "`r?`n")) {
    if ($line -match 'DirectShow\s+video\s+devices') { $section = "video"; continue }
    if ($line -match 'DirectShow\s+audio\s+devices') { $section = "audio"; continue }

    # ffmpeg 7+/9 style: "Name" (video|audio|none)
    if ($line -match '"([^"]+)"\s*\((video|audio|none)\)') {
      $name = $Matches[1]
      $kind = $Matches[2]
      if ($name -match '^@device_') { continue }
      if ($kind -eq "video") { [void]$video.Add($name) }
      elseif ($kind -eq "audio") { [void]$audio.Add($name) }
      continue
    }

    # Older style under a section header: "Name"
    if ($null -ne $section -and $line -match '"([^"]+)"') {
      $name = $Matches[1]
      if ($name -match '^@device_') { continue }
      if ($section -eq "video") { [void]$video.Add($name) }
      elseif ($section -eq "audio") { [void]$audio.Add($name) }
    }
  }

  return [pscustomobject]@{ Video = @($video); Audio = @($audio) }
}

function Resolve-DshowVideoDevice([string]$Preferred = "") {
  $list = Get-DshowDeviceList
  if ($list.Video.Count -eq 0) {
    throw "No DirectShow video devices found. Plug in a webcam and retry."
  }
  if ($Preferred) {
    $hit = $list.Video | Where-Object { $_ -eq $Preferred } | Select-Object -First 1
    if (-not $hit) {
      $hit = $list.Video | Where-Object { $_ -like "*$Preferred*" } | Select-Object -First 1
    }
    if ($hit) { return $hit }
    throw "Video device not found: $Preferred. Available: $($list.Video -join '; ')"
  }
  return $list.Video[0]
}

function Get-DshowAudioScore([string]$Name) {
  # Higher = better for speech. Arena/speakers often expose a silent "Microphone".
  if ($Name -match '(?i)stereo\s*mix|what\s*u\s*hear|wave\s*out|cable\s*output') { return -100 }
  if ($Name -match '(?i)arena|speaker(?!phone)|output') { return -80 }
  if ($Name -match '(?i)arctis|headset|hyperx|yeti|snowball|fifine|rode|blue\s*usb|realtek.*mic') { return 100 }
  if ($Name -match '(?i)webcam|camera|logi|logitech|c\d{3}|hd\s*web') { return 70 }
  if ($Name -match '(?i)mic|microphone|array') { return 40 }
  return 0
}

function Resolve-DshowAudioDevice([string]$Preferred = "") {
  $list = Get-DshowDeviceList
  if ($list.Audio.Count -eq 0) {
    throw "No DirectShow audio devices found. Check the PC microphone."
  }
  if ($Preferred) {
    $hit = $list.Audio | Where-Object { $_ -eq $Preferred } | Select-Object -First 1
    if (-not $hit) {
      $hit = $list.Audio | Where-Object { $_ -like "*$Preferred*" } | Select-Object -First 1
    }
    if ($hit) { return $hit }
    throw "Audio device not found: $Preferred. Available: $($list.Audio -join '; ')"
  }
  $best = $list.Audio |
    Sort-Object -Property @{ Expression = { Get-DshowAudioScore $_ } ; Descending = $true },
                  @{ Expression = { $_ } } |
    Select-Object -First 1
  return $best
}
