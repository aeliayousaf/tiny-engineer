# Jarvis PC actions: click, double/right click, scroll, type text, hotkeys.
# Coordinates are physical screen pixels (per-monitor DPI aware), the same space
# as capture-screenshot.ps1 -Json and overlay-window.ps1.
# Called only through brain/live/actions-gate.mjs (allowActions + ask-first gate).
#
# Usage:
#   actions.ps1 -Action click -X 1200 -Y 640
#   actions.ps1 -Action double_click|right_click -X .. -Y ..
#   actions.ps1 -Action scroll -Delta -3 [-X .. -Y ..]
#   actions.ps1 -Action type -TextB64 <base64 utf8>
#   actions.ps1 -Action keys -Keys "ctrl+shift+esc"
# Prints one JSON line: {"ok":true,...} or {"ok":false,"error":"..."}
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("click", "double_click", "right_click", "scroll", "type", "keys")]
  [string]$Action,
  [int]$X = [int]::MinValue,
  [int]$Y = [int]::MinValue,
  [int]$Delta = 0,
  [string]$TextB64 = "",
  [string]$Keys = ""
)

$ErrorActionPreference = "Stop"

Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

public static class TeActions {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, int dx, int dy, int data, UIntPtr extra);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);

  [StructLayout(LayoutKind.Sequential)]
  struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)]
  struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)]
  struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)]
  struct INPUT { public uint type; public INPUTUNION u; }

  const uint LEFTDOWN = 0x02, LEFTUP = 0x04, RIGHTDOWN = 0x08, RIGHTUP = 0x10, WHEEL = 0x0800;
  const uint KEYUP = 0x2, EXTENDED = 0x1, UNICODE = 0x4;

  public static void EnableDpi() {
    try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); }
    catch { try { SetProcessDPIAware(); } catch { } }
  }

  public static void Click(bool right, int count) {
    for (int i = 0; i < count; i++) {
      mouse_event(right ? RIGHTDOWN : LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
      Thread.Sleep(30);
      mouse_event(right ? RIGHTUP : LEFTUP, 0, 0, 0, UIntPtr.Zero);
      if (i + 1 < count) Thread.Sleep(70);
    }
  }

  public static void Wheel(int notches) {
    mouse_event(WHEEL, 0, 0, notches * 120, UIntPtr.Zero);
  }

  static bool IsExtended(byte vk) {
    return vk == 0x2D || vk == 0x2E || vk == 0x24 || vk == 0x23 || vk == 0x21 || vk == 0x22 ||
           (vk >= 0x25 && vk <= 0x28) || vk == 0x5B || vk == 0x5C || vk == 0xA3 || vk == 0xA5;
  }

  public static void Combo(byte[] vks) {
    foreach (var vk in vks) { keybd_event(vk, 0, IsExtended(vk) ? EXTENDED : 0, UIntPtr.Zero); Thread.Sleep(15); }
    for (int i = vks.Length - 1; i >= 0; i--) {
      keybd_event(vks[i], 0, (IsExtended(vks[i]) ? EXTENDED : 0) | KEYUP, UIntPtr.Zero);
      Thread.Sleep(15);
    }
  }

  // Unicode SendInput: types any character regardless of keyboard layout.
  public static uint TypeText(string text) {
    uint sent = 0;
    foreach (char ch in text) {
      if (ch == '\r') continue;
      if (ch == '\n') { Combo(new byte[] { 0x0D }); sent++; continue; }
      var down = new INPUT { type = 1 };
      down.u.ki = new KEYBDINPUT { wVk = 0, wScan = ch, dwFlags = UNICODE };
      var up = new INPUT { type = 1 };
      up.u.ki = new KEYBDINPUT { wVk = 0, wScan = ch, dwFlags = UNICODE | KEYUP };
      sent += SendInput(2, new[] { down, up }, Marshal.SizeOf(typeof(INPUT))) / 2;
      Thread.Sleep(6);
    }
    return sent;
  }
}
"@

function Out-Json($obj) { $obj | ConvertTo-Json -Compress }

$named = @{
  ctrl = 0x11; control = 0x11; shift = 0x10; alt = 0x12; win = 0x5B; windows = 0x5B; cmd = 0x5B; super = 0x5B
  enter = 0x0D; return = 0x0D; esc = 0x1B; escape = 0x1B; tab = 0x09; space = 0x20; backspace = 0x08
  delete = 0x2E; del = 0x2E; insert = 0x2D; home = 0x24; end = 0x23; pageup = 0x21; pagedown = 0x22
  pgup = 0x21; pgdn = 0x22; up = 0x26; down = 0x28; left = 0x25; right = 0x27
  printscreen = 0x2C; prtsc = 0x2C; capslock = 0x14; menu = 0x5D; apps = 0x5D
  volumeup = 0xAF; volumedown = 0xAE; mute = 0xAD; playpause = 0xB3; nexttrack = 0xB0; prevtrack = 0xB1
}

function ConvertTo-Vk([string]$name) {
  $k = $name.Trim().ToLowerInvariant() -replace '\s', ''
  if ($named.ContainsKey($k)) { return [byte]$named[$k] }
  if ($k -match '^f([1-9]|1[0-9]|2[0-4])$') { return [byte](0x70 + [int]$Matches[1] - 1) }
  if ($k -match '^[a-z0-9]$') { return [byte][int][char]$k.ToUpperInvariant() }
  throw "unknown key '$name'"
}

try {
  [TeActions]::EnableDpi()
  $hasPoint = ($X -ne [int]::MinValue -and $Y -ne [int]::MinValue)
  switch ($Action) {
    { $_ -in @("click", "double_click", "right_click") } {
      if (-not $hasPoint) { throw "click needs -X and -Y" }
      [void][TeActions]::SetCursorPos($X, $Y)
      Start-Sleep -Milliseconds 40
      [TeActions]::Click(($Action -eq "right_click"), $(if ($Action -eq "double_click") { 2 } else { 1 }))
      Out-Json @{ ok = $true; action = $Action; x = $X; y = $Y }
    }
    "scroll" {
      if ($hasPoint) { [void][TeActions]::SetCursorPos($X, $Y); Start-Sleep -Milliseconds 30 }
      $n = [Math]::Max(-30, [Math]::Min(30, $Delta))
      [TeActions]::Wheel($n)
      Out-Json @{ ok = $true; action = "scroll"; notches = $n }
    }
    "type" {
      $text = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($TextB64))
      if ($text.Length -gt 2000) { throw "text too long (2000 max)" }
      $sent = [TeActions]::TypeText($text)
      Out-Json @{ ok = $true; action = "type"; chars = [int]$sent }
    }
    "keys" {
      $parts = @($Keys -split '\+' | Where-Object { $_.Trim() })
      if (-not $parts.Count) { throw "no keys" }
      $vks = [byte[]]@($parts | ForEach-Object { ConvertTo-Vk $_ })
      [TeActions]::Combo($vks)
      Out-Json @{ ok = $true; action = "keys"; keys = $Keys }
    }
  }
} catch {
  Out-Json @{ ok = $false; error = [string]$_.Exception.Message }
  exit 1
}
