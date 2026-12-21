# Open the live debug dashboard (or a HUD panel) in a borderless WebView2 window.
# Drag from the top bar, resize from edges/corners, right-click → maximize on any monitor.
# Main: %APPDATA%\tiny-engineer\debug-window.json
# Panel: %APPDATA%\tiny-engineer\panel-<id>.json  (-Panel instagram|x|facebook|chrome)
param(
  [string]$Url = "http://127.0.0.1:8766",
  [int]$Width = 1280,
  [int]$Height = 860,
  [int]$Left = 72,
  [int]$Top = 48,
  # 0.40–1.00; omitted → load saved value or 0.94
  [double]$Opacity = -1,
  # Satellite HUD panel id (empty = main debug dashboard)
  [string]$Panel = "",
  [string]$Title = ""
)

$ErrorActionPreference = "Stop"
$grip = 6
$barH = 34
$script:minOpacity = 0.40
$script:maxOpacity = 1.00
# Deploy panels need a clearly frosted look; 0.94 was barely visible.
$script:defaultOpacity = 0.78

function Write-PanelTrace([string]$msg) {
  try {
    $dir = Join-Path $env:APPDATA "tiny-engineer"
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    $p = Join-Path $dir "panel-launch-trace.txt"
    Add-Content -LiteralPath $p -Value "$(Get-Date -Format o) $msg" -Encoding UTF8 -ErrorAction SilentlyContinue
  } catch {}
}

$panelId = ([string]$Panel).Trim().ToLowerInvariant() -replace '[^a-z0-9_-]', ''
$script:isPanel = [bool]$panelId
# Built-in titles (avoid passing spaced -Title through Start-Process; it does not quote).
$panelTitles = @{
  instagram = "Tiny Engineer · Instagram"
  x         = "Tiny Engineer · X"
  facebook  = "Tiny Engineer · Facebook"
  chrome    = "Tiny Engineer · Chrome"
  browser   = "Tiny Engineer · Chrome"
  twitter   = "Tiny Engineer · X"
  printer   = "Tiny Engineer · Printer"
  bambu     = "Tiny Engineer · Printer"
  x2d       = "Tiny Engineer · Printer"
}
if ($script:isPanel) {
  if ($Title -and $Title.Trim().Length -gt 0 -and $Title -notmatch '\s') {
    # Single-token override only (safe on the command line).
    $script:windowTitle = "Tiny Engineer · $($Title.Trim())"
  } elseif ($panelTitles.ContainsKey($panelId)) {
    $script:windowTitle = $panelTitles[$panelId]
  } else {
    $nice = $panelId.Substring(0, 1).ToUpper() + $panelId.Substring(1)
    $script:windowTitle = "Tiny Engineer · $nice"
  }
  $mutexName = "Local\TinyEngineerPanel-$panelId"
  $settingsPath = Join-Path $env:APPDATA "tiny-engineer\panel-$panelId.json"
  $script:titleBarText = $script:windowTitle -replace '^Tiny Engineer ·\s*', ''
  if (-not $PSBoundParameters.ContainsKey("Width")) { $Width = 960 }
  if (-not $PSBoundParameters.ContainsKey("Height")) { $Height = 720 }
  $script:closeFlagPath = Join-Path $env:APPDATA "tiny-engineer\panel-$panelId.close"
} else {
  $mutexName = "Local\TinyEngineerDebugWindow"
  $settingsPath = Join-Path $env:APPDATA "tiny-engineer\debug-window.json"
  $script:windowTitle = "Tiny Engineer Debug"
  $script:titleBarText = "Debug"
  $script:closeFlagPath = $null
}

Write-PanelTrace "boot panel='$panelId' isPanel=$($script:isPanel) url='$Url' sta=$([System.Threading.Thread]::CurrentThread.GetApartmentState())"

# WinForms + WebView2 require STA.
if ([System.Threading.Thread]::CurrentThread.GetApartmentState() -ne "STA") {
  # Avoid Start-Process -ArgumentList array joining bugs: use cmd /c start with a
  # response-style arg list via -EncodedCommand so -Panel/-Url survive intact.
  $relaunch = @"
`$ErrorActionPreference = 'Stop'
& '$($PSCommandPath.Replace("'","''"))' -Url '$($Url.Replace("'","''"))' -Width $Width -Height $Height -Left $Left -Top $Top$(if ($Opacity -ge 0) { " -Opacity $Opacity" } else { "" })$(if ($panelId) { " -Panel '$panelId'" } else { "" })
"@
  $bytes = [System.Text.Encoding]::Unicode.GetBytes($relaunch)
  $encoded = [Convert]::ToBase64String($bytes)
  Write-PanelTrace "relaunch STA encodedLen=$($encoded.Length) panel=$panelId"
  Start-Process -FilePath "powershell.exe" -ArgumentList @(
    "-STA", "-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden",
    "-EncodedCommand", $encoded
  ) -WindowStyle Hidden | Out-Null
  exit 0
}

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class TeDbgConsole {
  [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  public static void Hide() {
    var h = GetConsoleWindow();
    if (h != IntPtr.Zero) ShowWindow(h, 0); // SW_HIDE
  }
}
"@
[TeDbgConsole]::Hide()

Write-PanelTrace "past-STA mutex=$mutexName title=$($script:windowTitle)"

$created = $false
$mutex = New-Object System.Threading.Mutex($true, $mutexName, [ref]$created)
Write-PanelTrace "mutex created=$created"
if (-not $created) {
  Write-PanelTrace "mutex busy — raise existing and exit"
  Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class TeDbgWinFind {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
}
"@
  $script:found = [IntPtr]::Zero
  $cb = [TeDbgWinFind+EnumProc]{
    param([IntPtr]$h, [IntPtr]$lp)
    if (-not [TeDbgWinFind]::IsWindowVisible($h)) { return $true }
    $sb = New-Object System.Text.StringBuilder 512
    [void][TeDbgWinFind]::GetWindowText($h, $sb, $sb.Capacity)
    if ($sb.ToString() -eq $script:windowTitle) {
      $script:found = $h
      return $false
    }
    return $true
  }
  [void][TeDbgWinFind]::EnumWindows($cb, [IntPtr]::Zero)
  if ($script:found -ne [IntPtr]::Zero) {
    Add-Type -AssemblyName System.Windows.Forms
    $raiseSettingsPath = $settingsPath
    $raiseDevice = $null
    $raiseW = 0
    $raiseH = 0
    $raiseX = [int]::MinValue
    $raiseY = [int]::MinValue
    try {
      if (Test-Path -LiteralPath $raiseSettingsPath) {
        $rj = Get-Content -LiteralPath $raiseSettingsPath -Raw -ErrorAction Stop | ConvertFrom-Json
        if ($rj.monitorDevice) { $raiseDevice = [string]$rj.monitorDevice }
        if ($rj.restoreW) { $raiseW = [int]$rj.restoreW }
        if ($rj.restoreH) { $raiseH = [int]$rj.restoreH }
        if ($null -ne $rj.restoreX) { $raiseX = [int]$rj.restoreX }
        if ($null -ne $rj.restoreY) { $raiseY = [int]$rj.restoreY }
      }
    } catch {}
    $raiseScreen = $null
    if ($raiseDevice) {
      $raiseScreen = [System.Windows.Forms.Screen]::AllScreens |
        Where-Object { $_.DeviceName -eq $raiseDevice } |
        Select-Object -First 1
    }
    if (-not $raiseScreen) {
      $raiseScreen = [System.Windows.Forms.Screen]::FromPoint([System.Windows.Forms.Cursor]::Position)
    }
    $wa = $raiseScreen.WorkingArea
    Add-Type @"
using System; using System.Runtime.InteropServices;
public static class TeDbgWinRaise {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int cx, int cy, uint f);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
}
"@
    [void][TeDbgWinRaise]::ShowWindow($script:found, 9)
    # Panels: restore saved size. Main debug: fill working area (legacy).
    if ($script:isPanel -and $raiseW -ge 400 -and $raiseH -ge 300 -and $raiseX -ne [int]::MinValue) {
      [void][TeDbgWinRaise]::SetWindowPos(
        $script:found,
        [IntPtr]::new(-1),
        $raiseX, $raiseY, $raiseW, $raiseH,
        0x0040
      )
    } else {
      [void][TeDbgWinRaise]::SetWindowPos(
        $script:found,
        [IntPtr]::new(-1),
        $wa.X, $wa.Y, $wa.Width, $wa.Height,
        0x0040
      )
    }
    Start-Sleep -Milliseconds 150
    [void][TeDbgWinRaise]::SetWindowPos($script:found, [IntPtr]::new(-2), 0, 0, 0, 0, 0x0003 -bor 0x0040)
    [void][TeDbgWinRaise]::SetForegroundWindow($script:found)
  }
  exit 0
}

function Ensure-WebView2Assemblies {
  $root = Join-Path $env:APPDATA "tiny-engineer\lib\webview2"
  $ver = "1.0.2903.40"
  $pkg = Join-Path $root $ver
  $winForms = Join-Path $pkg "lib\net462\Microsoft.Web.WebView2.WinForms.dll"
  $core = Join-Path $pkg "lib\net462\Microsoft.Web.WebView2.Core.dll"
  $loaderSrc = Join-Path $pkg "runtimes\win-x64\native\WebView2Loader.dll"
  if (-not [Environment]::Is64BitProcess) {
    $loaderSrc = Join-Path $pkg "runtimes\win-x86\native\WebView2Loader.dll"
  }

  if (-not (Test-Path -LiteralPath $winForms)) {
    New-Item -ItemType Directory -Path $root -Force | Out-Null
    $nupkg = Join-Path $root "wv2.nupkg"
    $uri = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$ver/microsoft.web.webview2.$ver.nupkg"
    Invoke-WebRequest -Uri $uri -OutFile $nupkg -UseBasicParsing
    if (Test-Path -LiteralPath $pkg) { Remove-Item -LiteralPath $pkg -Recurse -Force }
    Expand-Archive -LiteralPath $nupkg -DestinationPath $pkg -Force
  }

  $bindir = Join-Path $root "bin"
  New-Item -ItemType Directory -Path $bindir -Force | Out-Null
  $coreDest = Join-Path $bindir "Microsoft.Web.WebView2.Core.dll"
  $wfDest = Join-Path $bindir "Microsoft.Web.WebView2.WinForms.dll"
  $loaderDest = Join-Path $bindir "WebView2Loader.dll"
  # Another Tiny Engineer window may lock these DLLs — skip overwrite if locked.
  foreach ($pair in @(
      @{ Src = $core; Dst = $coreDest },
      @{ Src = $winForms; Dst = $wfDest },
      @{ Src = $loaderSrc; Dst = $loaderDest }
    )) {
    if (-not (Test-Path -LiteralPath $pair.Dst)) {
      Copy-Item -LiteralPath $pair.Src -Destination $pair.Dst -Force
    } else {
      try {
        Copy-Item -LiteralPath $pair.Src -Destination $pair.Dst -Force -ErrorAction Stop
      } catch {
        # In use by the main HUD or another panel; existing file is fine to load.
      }
    }
  }

  Add-Type -Path $coreDest
  Add-Type -Path $wfDest
  return $bindir
}

Write-PanelTrace "Add-Type WinForms…"
Add-Type -AssemblyName System.Windows.Forms
Write-PanelTrace "Add-Type Drawing…"
Add-Type -AssemblyName System.Drawing
Write-PanelTrace "Add-Type TeDbgWin…"
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class TeDbgWin {
  public const int WM_NCLBUTTONDOWN = 0xA1;
  public const int HTCAPTION = 0x2;
  public const int HTLEFT = 10;
  public const int HTRIGHT = 11;
  public const int HTTOP = 12;
  public const int HTTOPLEFT = 13;
  public const int HTTOPRIGHT = 14;
  public const int HTBOTTOM = 15;
  public const int HTBOTTOMLEFT = 16;
  public const int HTBOTTOMRIGHT = 17;
  public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
  public static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);
  [DllImport("user32.dll")] public static extern bool ReleaseCapture();
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, int Msg, int wParam, int lParam);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);

  [StructLayout(LayoutKind.Sequential)]
  public struct MARGINS { public int cxLeftWidth, cxRightWidth, cyTopHeight, cyBottomHeight; }
  [DllImport("dwmapi.dll")] static extern int DwmExtendFrameIntoClientArea(IntPtr hWnd, ref MARGINS pMarInset);
  [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

  [StructLayout(LayoutKind.Sequential)]
  struct AccentPolicy {
    public int AccentState;
    public int AccentFlags;
    public int GradientColor;
    public int AnimationId;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct WindowCompositionAttributeData {
    public int Attribute;
    public IntPtr Data;
    public int SizeOfData;
  }
  [DllImport("user32.dll")]
  static extern int SetWindowCompositionAttribute(IntPtr hwnd, ref WindowCompositionAttributeData data);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
  [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr hwnd, uint crKey, byte bAlpha, uint dwFlags);
  [DllImport("user32.dll")] static extern bool GetLayeredWindowAttributes(IntPtr hwnd, out uint pCrKey, out byte pbAlpha, out uint pdwFlags);

  // Win11 system backdrop often looks opaque on secondary monitors after a DPI
  // hop — always also apply Win10 acrylic blur so frost survives monitor moves.
  public static string EnableFrostedGlass(IntPtr hwnd) {
    int backdropHr = -1;
    int accentHr = -1;
    try {
      int dark = 1;
      DwmSetWindowAttribute(hwnd, 20, ref dark, sizeof(int)); // DWMWA_USE_IMMERSIVE_DARK_MODE
      int acrylic = 3; // DWMSBT_TRANSIENTWINDOW
      backdropHr = DwmSetWindowAttribute(hwnd, 38, ref acrylic, sizeof(int)); // DWMWA_SYSTEMBACKDROP_TYPE
      var margins = new MARGINS { cxLeftWidth = -1, cxRightWidth = -1, cyTopHeight = -1, cyBottomHeight = -1 };
      DwmExtendFrameIntoClientArea(hwnd, ref margins);
    } catch { }

    try {
      // ACCENT_ENABLE_ACRYLICBLURBEHIND = 4; color is ABGR (alpha << 24 | B | G << 8 | R << 16)
      var accent = new AccentPolicy {
        AccentState = 4,
        AccentFlags = 2,
        GradientColor = unchecked((int)0xCC121820),
        AnimationId = 0
      };
      int size = Marshal.SizeOf(accent);
      IntPtr ptr = Marshal.AllocHGlobal(size);
      try {
        Marshal.StructureToPtr(accent, ptr, false);
        var data = new WindowCompositionAttributeData {
          Attribute = 19, // WCA_ACCENT_POLICY
          Data = ptr,
          SizeOfData = size
        };
        accentHr = SetWindowCompositionAttribute(hwnd, ref data);
      } finally {
        Marshal.FreeHGlobal(ptr);
      }
    } catch { }
    return "backdropHr=" + backdropHr + ";accentHr=" + accentHr;
  }

  // Force WS_EX_LAYERED + alpha — Form.Opacity can report 0.94 while the style bit is gone after DPI hops.
  public static string ForceLayeredAlpha(IntPtr hwnd, byte alpha) {
    const int GWL_EXSTYLE = -20;
    const int WS_EX_LAYERED = 0x80000;
    const uint LWA_ALPHA = 0x2;
    int style = GetWindowLong(hwnd, GWL_EXSTYLE);
    bool hadLayered = (style & WS_EX_LAYERED) != 0;
    if (!hadLayered) {
      SetWindowLong(hwnd, GWL_EXSTYLE, style | WS_EX_LAYERED);
    }
    bool ok = SetLayeredWindowAttributes(hwnd, 0, alpha, LWA_ALPHA);
    int styleAfter = GetWindowLong(hwnd, GWL_EXSTYLE);
    byte gotAlpha = 0;
    uint key = 0, flags = 0;
    bool got = GetLayeredWindowAttributes(hwnd, out key, out gotAlpha, out flags);
    return "hadLayered=" + hadLayered + ";setOk=" + ok + ";layeredAfter=" + ((styleAfter & WS_EX_LAYERED) != 0) + ";alpha=" + gotAlpha + ";got=" + got;
  }

  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr hWndParent, EnumProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] static extern int GetClassName(IntPtr hWnd, System.Text.StringBuilder lpClassName, int nMaxCount);

  // WebView2's "Intermediate D3D Window" keeps WS_EX_LAYERED after a monitor/DPI hop and
  // stops compositing through the parent Form.Opacity — strip that bit on restore.
  public static string FixWebViewD3DLayered(IntPtr parent) {
    const int GWL_EXSTYLE = -20;
    const int WS_EX_LAYERED = 0x80000;
    int fixedCount = 0;
    int seen = 0;
    EnumChildWindows(parent, (h, l) => {
      var cls = new System.Text.StringBuilder(256);
      GetClassName(h, cls, cls.Capacity);
      string name = cls.ToString();
      if (name.IndexOf("Intermediate D3D", StringComparison.OrdinalIgnoreCase) >= 0 ||
          name.IndexOf("Chrome_WidgetWin", StringComparison.OrdinalIgnoreCase) >= 0) {
        seen++;
        int style = GetWindowLong(h, GWL_EXSTYLE);
        if ((style & WS_EX_LAYERED) != 0) {
          SetWindowLong(h, GWL_EXSTYLE, style & ~WS_EX_LAYERED);
          fixedCount++;
        }
      }
      return true;
    }, IntPtr.Zero);
    return "seen=" + seen + ";stripped=" + fixedCount;
  }

  public static void DisableFrostedGlass(IntPtr hwnd) {
    try {
      int none = 1; // DWMSBT_NONE
      DwmSetWindowAttribute(hwnd, 38, ref none, sizeof(int));
      var margins = new MARGINS { cxLeftWidth = 0, cxRightWidth = 0, cyTopHeight = 0, cyBottomHeight = 0 };
      DwmExtendFrameIntoClientArea(hwnd, ref margins);
    } catch { }
    try {
      var accent = new AccentPolicy {
        AccentState = 0, // ACCENT_DISABLED
        AccentFlags = 0,
        GradientColor = 0,
        AnimationId = 0
      };
      int size = Marshal.SizeOf(accent);
      IntPtr ptr = Marshal.AllocHGlobal(size);
      try {
        Marshal.StructureToPtr(accent, ptr, false);
        var data = new WindowCompositionAttributeData {
          Attribute = 19,
          Data = ptr,
          SizeOfData = size
        };
        SetWindowCompositionAttribute(hwnd, ref data);
      } finally {
        Marshal.FreeHGlobal(ptr);
      }
    } catch { }
  }
}
"@
Write-PanelTrace "TeDbgWin type ready"

try {
  Write-PanelTrace "Ensure-WebView2Assemblies…"
  $null = Ensure-WebView2Assemblies
  Write-PanelTrace "WebView2 assemblies OK"
} catch {
  Write-PanelTrace "WebView2 failed: $($_.Exception.Message) — Edge fallback"
  $edge = Join-Path ${env:ProgramFiles(x86)} "Microsoft\Edge\Application\msedge.exe"
  if (-not (Test-Path -LiteralPath $edge)) {
    $edge = Join-Path $env:ProgramFiles "Microsoft\Edge\Application\msedge.exe"
  }
  if (Test-Path -LiteralPath $edge) {
    $profile = Join-Path $env:APPDATA "tiny-engineer\debug-edge-profile"
    Start-Process -FilePath $edge -ArgumentList @(
      "--user-data-dir=$profile",
      "--app=$Url",
      "--window-size=$Width,$Height",
      "--window-position=$Left,$Top",
      "--no-first-run",
      "--disable-features=TranslateUI"
    ) | Out-Null
  } else {
    Start-Process $Url | Out-Null
  }
  exit 0
}

if ($script:isPanel) {
  $userData = Join-Path $env:APPDATA "tiny-engineer\panel-webview-$panelId"
} else {
  $userData = Join-Path $env:APPDATA "tiny-engineer\debug-webview-profile"
}
Write-PanelTrace "userData=$userData"
New-Item -ItemType Directory -Path $userData -Force | Out-Null
# Clear stale close flag from a prior session.
if ($script:closeFlagPath -and (Test-Path -LiteralPath $script:closeFlagPath)) {
  Remove-Item -LiteralPath $script:closeFlagPath -Force -ErrorAction SilentlyContinue
}

$script:restoreBounds = $null
$script:isCustomMax = $false
$script:opacitySaveTimer = $null

function Get-DebugWindowSettings {
  $s = @{
    opacity = $script:defaultOpacity
    monitorDevice = $null
    maximized = $true
    restoreX = $null
    restoreY = $null
    restoreW = $null
    restoreH = $null
  }
  try {
    if (Test-Path -LiteralPath $settingsPath) {
      $j = Get-Content -LiteralPath $settingsPath -Raw -ErrorAction Stop | ConvertFrom-Json
      if ($null -ne $j.opacity) { $s.opacity = [double]$j.opacity }
      if ($j.monitorDevice) { $s.monitorDevice = [string]$j.monitorDevice }
      if ($null -ne $j.maximized) { $s.maximized = [bool]$j.maximized }
      if ($null -ne $j.restoreX) { $s.restoreX = [int]$j.restoreX }
      if ($null -ne $j.restoreY) { $s.restoreY = [int]$j.restoreY }
      if ($null -ne $j.restoreW) { $s.restoreW = [int]$j.restoreW }
      if ($null -ne $j.restoreH) { $s.restoreH = [int]$j.restoreH }
    }
  } catch {}
  return $s
}

function Resolve-DebugScreen {
  param(
    [string]$DeviceName,
    [int]$HintX = [int]::MinValue,
    [int]$HintY = [int]::MinValue
  )
  $screens = [System.Windows.Forms.Screen]::AllScreens
  if ($DeviceName) {
    $match = $screens | Where-Object { $_.DeviceName -eq $DeviceName } | Select-Object -First 1
    if ($match) { return $match }
  }
  if ($HintX -ne [int]::MinValue -and $HintY -ne [int]::MinValue) {
    return [System.Windows.Forms.Screen]::FromPoint(
      (New-Object System.Drawing.Point $HintX, $HintY)
    )
  }
  return [System.Windows.Forms.Screen]::FromPoint([System.Windows.Forms.Cursor]::Position)
}

function Save-DebugWindowSettings {
  param(
    [double]$OpacityValue = -1,
    [string]$MonitorDevice = $null,
    [object]$Maximized = $null,
    [object]$RestoreBounds = $null
  )
  try {
    $cur = Get-DebugWindowSettings
    if ($OpacityValue -ge 0) { $cur.opacity = [Math]::Round($OpacityValue, 2) }
    if ($null -ne $MonitorDevice -and $MonitorDevice -ne "") {
      $cur.monitorDevice = $MonitorDevice
    }
    if ($null -ne $Maximized) { $cur.maximized = [bool]$Maximized }
    if ($RestoreBounds) {
      $cur.restoreX = [int]$RestoreBounds.X
      $cur.restoreY = [int]$RestoreBounds.Y
      $cur.restoreW = [int]$RestoreBounds.Width
      $cur.restoreH = [int]$RestoreBounds.Height
    }
    $dir = Split-Path -Parent $settingsPath
    if (-not (Test-Path -LiteralPath $dir)) {
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    $payload = @{
      opacity = [Math]::Round([double]$cur.opacity, 2)
      monitorDevice = $cur.monitorDevice
      maximized = [bool]$cur.maximized
      restoreX = $cur.restoreX
      restoreY = $cur.restoreY
      restoreW = $cur.restoreW
      restoreH = $cur.restoreH
    } | ConvertTo-Json -Compress
    Set-Content -LiteralPath $settingsPath -Value $payload -Encoding utf8
  } catch {}
}

function Persist-DebugWindowPlacement {
  try {
    if (-not $form -or $form.IsDisposed) { return }
    $screen = [System.Windows.Forms.Screen]::FromControl($form)
    $rb = $null
    if ($script:isCustomMax -and $script:restoreBounds) {
      $rb = $script:restoreBounds
    } elseif (-not $script:isCustomMax) {
      $rb = $form.Bounds
    }
    Save-DebugWindowSettings `
      -OpacityValue ([double]$form.Opacity) `
      -MonitorDevice $screen.DeviceName `
      -Maximized $script:isCustomMax `
      -RestoreBounds $rb
  } catch {}
}

function Clamp-Opacity([double]$v) {
  if ($v -lt $script:minOpacity) { return $script:minOpacity }
  if ($v -gt $script:maxOpacity) { return $script:maxOpacity }
  return $v
}

function Push-OpacityToWeb([int]$Pct) {
  try {
    if ($webview -and $webview.CoreWebView2) {
      $n = [Math]::Max(40, [Math]::Min(100, $Pct))
      $js = "window.__teSetOpacity && window.__teSetOpacity($n);"
      [void]$webview.CoreWebView2.ExecuteScriptAsync($js)
    }
  } catch {}
}

function Set-WindowOpacity {
  param(
    [double]$Value,
    [switch]$Persist,
    [switch]$SyncWeb
  )
  $v = Clamp-Opacity $Value
  $script:windowOpacity = $v
  $form.Opacity = $v
  $pct = [int][Math]::Round($v * 100)
  if ($SyncWeb) { Push-OpacityToWeb $pct }
  if ($Persist) {
    if ($script:opacitySaveTimer) {
      $script:opacitySaveTimer.Stop()
      $script:opacitySaveTimer.Start()
    } else {
      Persist-DebugWindowPlacement
    }
  }
}

# Re-apply DWM acrylic + Form.Opacity after a monitor/DPI hop (Windows drops both).
function Restore-GlassAndOpacity {
  if (-not $form -or $form.IsDisposed) { return }
  if ($script:isCustomMax) { return }
  try {
    if ($webview) {
      $webview.DefaultBackgroundColor = [System.Drawing.Color]::Transparent
    }
    $form.BackColor = [System.Drawing.Color]::Black
    [void][TeDbgWin]::EnableFrostedGlass($form.Handle)
    $v = Clamp-Opacity ([double]$script:windowOpacity)
    $script:windowOpacity = $v
    # Prefer native layered alpha — more reliable across monitors than Form.Opacity alone.
    $alphaByte = [byte][Math]::Max(1, [Math]::Min(255, [int][Math]::Round($v * 255)))
    [void][TeDbgWin]::ForceLayeredAlpha($form.Handle, $alphaByte)
    [void][TeDbgWin]::FixWebViewD3DLayered($form.Handle)
    # Re-assert parent alpha after stripping child layered bits.
    [void][TeDbgWin]::ForceLayeredAlpha($form.Handle, $alphaByte)
    $form.Opacity = $v
    try {
      if ($webview) {
        $webview.Visible = $false
        $webview.Visible = $true
      }
    } catch {}
  } catch {}
}

$saved = Get-DebugWindowSettings
if ($Opacity -ge 0) {
  $script:windowOpacity = Clamp-Opacity $Opacity
} else {
  $script:windowOpacity = Clamp-Opacity ([double]$saved.opacity)
}

# Prefer last monitor; fall back to cursor screen.
# Main debug launches maximized; panels start windowed so they can sit beside the HUD.
$hintX = if ($null -ne $saved.restoreX) { [int]$saved.restoreX } else { [int]::MinValue }
$hintY = if ($null -ne $saved.restoreY) { [int]$saved.restoreY } else { [int]::MinValue }
$targetScreen = Resolve-DebugScreen -DeviceName $saved.monitorDevice -HintX $hintX -HintY $hintY
$wa = $targetScreen.WorkingArea
$startMaximized = -not $script:isPanel
$minW = if ($script:isPanel) { 480 } else { 720 }
$minH = if ($script:isPanel) { 360 } else { 480 }

$initW = [Math]::Min($Width, [Math]::Max($minW, $wa.Width - 80))
$initH = [Math]::Min($Height, [Math]::Max($minH, $wa.Height - 80))
$initX = $wa.X + [Math]::Max(0, [int](($wa.Width - $initW) / 2))
$initY = $wa.Y + [Math]::Max(0, [int](($wa.Height - $initH) / 2))
if ($null -ne $saved.restoreW -and $null -ne $saved.restoreH -and
    $saved.restoreW -ge $minW -and $saved.restoreH -ge $minH) {
  $initW = [Math]::Min([int]$saved.restoreW, $wa.Width)
  $initH = [Math]::Min([int]$saved.restoreH, $wa.Height)
  if ($null -ne $saved.restoreX -and $null -ne $saved.restoreY) {
    $initX = [int]$saved.restoreX
    $initY = [int]$saved.restoreY
    # Keep restore rect on the target monitor's working area.
    if ($initX -lt $wa.X -or $initX -gt ($wa.Right - 80)) {
      $initX = $wa.X + [Math]::Max(0, [int](($wa.Width - $initW) / 2))
    }
    if ($initY -lt $wa.Y -or $initY -gt ($wa.Bottom - 80)) {
      $initY = $wa.Y + [Math]::Max(0, [int](($wa.Height - $initH) / 2))
    }
  } else {
    $initX = $wa.X + [Math]::Max(0, [int](($wa.Width - $initW) / 2))
    $initY = $wa.Y + [Math]::Max(0, [int](($wa.Height - $initH) / 2))
  }
}
# Explicit -Left/-Top: place there without forcing maximize.
if ($PSBoundParameters.ContainsKey("Left") -or $PSBoundParameters.ContainsKey("Top")) {
  $initX = $Left
  $initY = $Top
  $startMaximized = $false
}

$form = New-Object System.Windows.Forms.Form
$form.Text = $script:windowTitle
$form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$form.Bounds = New-Object System.Drawing.Rectangle $initX, $initY, $initW, $initH
# Near-black so DWM acrylic/mica can show through frame + transparent WebView.
$form.BackColor = [System.Drawing.Color]::Black
$form.ShowInTaskbar = $true
$form.KeyPreview = $true
$form.MinimumSize = New-Object System.Drawing.Size $minW, $minH
$form.Padding = New-Object System.Windows.Forms.Padding 0
$form.TopMost = $true
$form.Opacity = $script:windowOpacity

$form.Add_HandleCreated({
  [TeDbgWin]::EnableFrostedGlass($form.Handle)
})

$script:startMaximized = $startMaximized
$script:targetScreen = $targetScreen
$script:initX = $initX
$script:initY = $initY
$script:initW = $initW
$script:initH = $initH

$form.Add_Shown({
  [TeDbgWin]::EnableFrostedGlass($form.Handle)
  Set-WindowOpacity -Value $script:windowOpacity
  $form.WindowState = [System.Windows.Forms.FormWindowState]::Normal
  if ($script:startMaximized) {
    $script:restoreBounds = New-Object System.Drawing.Rectangle `
      $script:initX, $script:initY, $script:initW, $script:initH
    Maximize-OnScreen $script:targetScreen
  }
  $form.Show()
  $form.Activate()
  $form.BringToFront()
  [void][TeDbgWin]::ShowWindow($form.Handle, 9) # SW_RESTORE
  [void][TeDbgWin]::BringWindowToTop($form.Handle)
  [void][TeDbgWin]::SetForegroundWindow($form.Handle)
  Persist-DebugWindowPlacement
  # Stay topmost briefly so a hidden-console launch is not buried, then release.
  $script:teTopTimer = New-Object System.Windows.Forms.Timer
  $script:teTopTimer.Interval = 800
  $script:teTopTimer.Add_Tick({
    $form.TopMost = $false
    if ($script:teTopTimer) {
      $script:teTopTimer.Stop()
      $script:teTopTimer.Dispose()
      $script:teTopTimer = $null
    }
  })
  $script:teTopTimer.Start()

  # Debounced persist while dragging the alpha slider.
  $script:opacitySaveTimer = New-Object System.Windows.Forms.Timer
  $script:opacitySaveTimer.Interval = 400
  $script:opacitySaveTimer.Add_Tick({
    $script:opacitySaveTimer.Stop()
    Persist-DebugWindowPlacement
  })

  # Debounced persist after move/resize settles.
  $script:placeSaveTimer = New-Object System.Windows.Forms.Timer
  $script:placeSaveTimer.Interval = 500
  $script:placeSaveTimer.Add_Tick({
    $script:placeSaveTimer.Stop()
    Persist-DebugWindowPlacement
  })

  # Multi-monitor / DPI hops strip layered opacity + DWM acrylic — re-apply after settle.
  $script:glassRestoreTimer = New-Object System.Windows.Forms.Timer
  $script:glassRestoreTimer.Interval = 180
  $script:glassRestoreTimer.Add_Tick({
    $script:glassRestoreTimer.Stop()
    Restore-GlassAndOpacity
    # Second pass: DPI scale often finishes a beat after LocationChanged.
    if ($script:glassRestoreRetryTimer) {
      $script:glassRestoreRetryTimer.Stop()
      $script:glassRestoreRetryTimer.Start()
    }
  })
  $script:glassRestoreRetryTimer = New-Object System.Windows.Forms.Timer
  $script:glassRestoreRetryTimer.Interval = 450
  $script:glassRestoreRetryTimer.Add_Tick({
    $script:glassRestoreRetryTimer.Stop()
    Restore-GlassAndOpacity
  })
})

function Queue-GlassRestore {
  if ($script:glassRestoreTimer) {
    $script:glassRestoreTimer.Stop()
    $script:glassRestoreTimer.Start()
  } else {
    Restore-GlassAndOpacity
  }
}

$form.Add_LocationChanged({
  if ($script:placeSaveTimer) {
    $script:placeSaveTimer.Stop()
    $script:placeSaveTimer.Start()
  }
  Queue-GlassRestore
})
$form.Add_SizeChanged({
  if ($script:placeSaveTimer) {
    $script:placeSaveTimer.Stop()
    $script:placeSaveTimer.Start()
  }
  Queue-GlassRestore
})
try {
  # Present on .NET 4.7+ WinForms when PerMonitorV2 aware.
  $form.Add_DpiChanged({
    Queue-GlassRestore
  })
} catch {}
$form.Add_FormClosing({
  Persist-DebugWindowPlacement
})

function Start-HitDrag([int]$ht) {
  [void][TeDbgWin]::ReleaseCapture()
  [void][TeDbgWin]::SendMessage($form.Handle, [TeDbgWin]::WM_NCLBUTTONDOWN, $ht, 0)
}

function Set-MaximizedChrome([bool]$Maximized) {
  try {
    if ($Maximized) {
      # Opaque WebView + no DWM acrylic — stops full-screen compositor flicker.
      [TeDbgWin]::DisableFrostedGlass($form.Handle)
      if ($webview) {
        $webview.DefaultBackgroundColor = [System.Drawing.Color]::FromArgb(255, 14, 17, 22)
      }
      $form.BackColor = [System.Drawing.Color]::FromArgb(255, 14, 17, 22)
    } else {
      if ($webview) {
        $webview.DefaultBackgroundColor = [System.Drawing.Color]::Transparent
      }
      $form.BackColor = [System.Drawing.Color]::Black
      [TeDbgWin]::EnableFrostedGlass($form.Handle)
    }
  } catch {}
}

function Maximize-OnScreen([System.Windows.Forms.Screen]$screen) {
  if (-not $script:isCustomMax) {
    $script:restoreBounds = $form.Bounds
  }
  $form.WindowState = [System.Windows.Forms.FormWindowState]::Normal
  $wa = $screen.WorkingArea
  $form.Bounds = $wa
  $script:isCustomMax = $true
  $script:targetScreen = $screen
  Set-MaximizedChrome $true
  Persist-DebugWindowPlacement
}

function Restore-WindowSize {
  if ($script:restoreBounds) {
    $form.Bounds = $script:restoreBounds
  } else {
    $form.Bounds = New-Object System.Drawing.Rectangle $Left, $Top, $Width, $Height
  }
  $script:isCustomMax = $false
  Set-MaximizedChrome $false
  Persist-DebugWindowPlacement
}

function Show-WindowMenu {
  param($mouseArgs)
  $menu = New-Object System.Windows.Forms.ContextMenuStrip
  $menu.ShowImageMargin = $false

  if ($script:isCustomMax) {
    $restore = New-Object System.Windows.Forms.ToolStripMenuItem "Restore"
    $restore.Add_Click({ Restore-WindowSize })
    [void]$menu.Items.Add($restore)
    [void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
  }

  $screens = [System.Windows.Forms.Screen]::AllScreens
  for ($i = 0; $i -lt $screens.Length; $i++) {
    $s = $screens[$i]
    $n = $i + 1
    $label = "Maximize on Monitor $n ($($s.Bounds.Width)×$($s.Bounds.Height))"
    if ($s.Primary) { $label += " · Primary" }
    $item = New-Object System.Windows.Forms.ToolStripMenuItem $label
    $item.Tag = $s
    $handler = {
      param($sender, $e)
      Maximize-OnScreen ([System.Windows.Forms.Screen]$sender.Tag)
    }.GetNewClosure()
    $item.Add_Click($handler)
    [void]$menu.Items.Add($item)
  }

  [void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
  $opacityMenu = New-Object System.Windows.Forms.ToolStripMenuItem ("Opacity · {0}%" -f [int][Math]::Round($form.Opacity * 100))
  foreach ($pct in @(40, 50, 60, 70, 80, 90, 94, 100)) {
    $item = New-Object System.Windows.Forms.ToolStripMenuItem ("{0}%" -f $pct)
    if ([int][Math]::Round($form.Opacity * 100) -eq $pct) { $item.Checked = $true }
    $item.Tag = $pct
    $item.Add_Click({
      param($sender, $e)
      Set-WindowOpacity -Value (([double]$sender.Tag) / 100.0) -Persist -SyncWeb
    }.GetNewClosure())
    [void]$opacityMenu.DropDownItems.Add($item)
  }
  [void]$menu.Items.Add($opacityMenu)
  $minItem = New-Object System.Windows.Forms.ToolStripMenuItem "Minimize"
  $minItem.Add_Click({ $form.WindowState = "Minimized" })
  [void]$menu.Items.Add($minItem)
  $closeItem = New-Object System.Windows.Forms.ToolStripMenuItem "Close"
  $closeItem.Add_Click({ $form.Close() })
  [void]$menu.Items.Add($closeItem)

  $pt = if ($mouseArgs -and $mouseArgs.GetType().GetProperty("Location")) {
    $form.PointToClient([System.Windows.Forms.Cursor]::Position)
  } else {
    $form.PointToClient([System.Windows.Forms.Cursor]::Position)
  }
  $menu.Show($form, $pt)
}

$gripBottom = New-Object System.Windows.Forms.Panel
$gripBottom.Height = $grip
$gripBottom.Dock = [System.Windows.Forms.DockStyle]::Bottom
$gripBottom.BackColor = [System.Drawing.Color]::FromArgb(32, 18, 24, 32)
$gripBottom.Cursor = [System.Windows.Forms.Cursors]::SizeNS
$gripBottom.Add_MouseDown({
  param($s, $e)
  if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left -and -not $script:isCustomMax) {
    $cx = $e.X; $w = $s.Width
    if ($cx -lt ($grip * 2)) { Start-HitDrag 16 }
    elseif ($cx -gt ($w - ($grip * 2))) { Start-HitDrag 17 }
    else { Start-HitDrag 15 }
  } elseif ($e.Button -eq [System.Windows.Forms.MouseButtons]::Right) { Show-WindowMenu $e }
})

$gripTopEdge = New-Object System.Windows.Forms.Panel
$gripTopEdge.Height = $grip
$gripTopEdge.Dock = [System.Windows.Forms.DockStyle]::Top
$gripTopEdge.BackColor = [System.Drawing.Color]::FromArgb(32, 18, 24, 32)
$gripTopEdge.Cursor = [System.Windows.Forms.Cursors]::SizeNS
$gripTopEdge.Add_MouseDown({
  param($s, $e)
  if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left -and -not $script:isCustomMax) {
    $cx = $e.X; $w = $s.Width
    if ($cx -lt ($grip * 2)) { Start-HitDrag 13 }
    elseif ($cx -gt ($w - ($grip * 2))) { Start-HitDrag 14 }
    else { Start-HitDrag 12 }
  } elseif ($e.Button -eq [System.Windows.Forms.MouseButtons]::Right) { Show-WindowMenu $e }
})

$gripLeft = New-Object System.Windows.Forms.Panel
$gripLeft.Width = $grip
$gripLeft.Dock = [System.Windows.Forms.DockStyle]::Left
$gripLeft.BackColor = [System.Drawing.Color]::FromArgb(32, 18, 24, 32)
$gripLeft.Cursor = [System.Windows.Forms.Cursors]::SizeWE
$gripLeft.Add_MouseDown({
  param($s, $e)
  if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left -and -not $script:isCustomMax) { Start-HitDrag 10 }
  elseif ($e.Button -eq [System.Windows.Forms.MouseButtons]::Right) { Show-WindowMenu $e }
})

$gripRight = New-Object System.Windows.Forms.Panel
$gripRight.Width = $grip
$gripRight.Dock = [System.Windows.Forms.DockStyle]::Right
$gripRight.BackColor = [System.Drawing.Color]::FromArgb(32, 18, 24, 32)
$gripRight.Cursor = [System.Windows.Forms.Cursors]::SizeWE
$gripRight.Add_MouseDown({
  param($s, $e)
  if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left -and -not $script:isCustomMax) { Start-HitDrag 11 }
  elseif ($e.Button -eq [System.Windows.Forms.MouseButtons]::Right) { Show-WindowMenu $e }
})

# Title / drag bar
$topBar = New-Object System.Windows.Forms.Panel
$topBar.Height = $barH
$topBar.Dock = [System.Windows.Forms.DockStyle]::Top
$topBar.BackColor = [System.Drawing.Color]::FromArgb(140, 18, 26, 36)
$topBar.Cursor = [System.Windows.Forms.Cursors]::SizeAll

# Note: do not use $title — it collides with the -Title param (case-insensitive).
$titleLabel = New-Object System.Windows.Forms.Label
$titleLabel.Text = $script:titleBarText
$titleLabel.ForeColor = [System.Drawing.Color]::FromArgb(230, 237, 243)
$titleLabel.Font = New-Object System.Drawing.Font "Segoe UI Semibold", 9.5
$titleLabel.AutoSize = $false
$titleLabel.Dock = [System.Windows.Forms.DockStyle]::Fill
$titleLabel.TextAlign = [System.Drawing.ContentAlignment]::MiddleLeft
$titleLabel.Padding = New-Object System.Windows.Forms.Padding 12, 0, 0, 0
$titleLabel.Cursor = [System.Windows.Forms.Cursors]::SizeAll

$btnClose = New-Object System.Windows.Forms.Button
$btnClose.Text = "×"
$btnClose.Width = 40
$btnClose.Dock = [System.Windows.Forms.DockStyle]::Right
$btnClose.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
$btnClose.FlatAppearance.BorderSize = 0
$chromeBtnBg = [System.Drawing.Color]::FromArgb(0, 18, 26, 36)
$btnClose.BackColor = $chromeBtnBg
$btnClose.ForeColor = [System.Drawing.Color]::FromArgb(230, 237, 243)
$btnClose.Cursor = [System.Windows.Forms.Cursors]::Hand
$btnClose.Add_Click({ $form.Close() })
$btnClose.Add_MouseEnter({ $btnClose.BackColor = [System.Drawing.Color]::FromArgb(240, 113, 120); $btnClose.ForeColor = [System.Drawing.Color]::FromArgb(14, 17, 22) })
$btnClose.Add_MouseLeave({ $btnClose.BackColor = $chromeBtnBg; $btnClose.ForeColor = [System.Drawing.Color]::FromArgb(230, 237, 243) })

$btnMin = New-Object System.Windows.Forms.Button
$btnMin.Text = "–"
$btnMin.Width = 40
$btnMin.Dock = [System.Windows.Forms.DockStyle]::Right
$btnMin.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
$btnMin.FlatAppearance.BorderSize = 0
$btnMin.BackColor = $chromeBtnBg
$btnMin.ForeColor = [System.Drawing.Color]::FromArgb(230, 237, 243)
$btnMin.Cursor = [System.Windows.Forms.Cursors]::Hand
$btnMin.Add_Click({ $form.WindowState = "Minimized" })
$btnMin.Add_MouseEnter({ $btnMin.BackColor = [System.Drawing.Color]::FromArgb(90, 42, 51, 64) })
$btnMin.Add_MouseLeave({ $btnMin.BackColor = $chromeBtnBg })

$btnMax = New-Object System.Windows.Forms.Button
$btnMax.Text = "□"
$btnMax.Width = 40
$btnMax.Dock = [System.Windows.Forms.DockStyle]::Right
$btnMax.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
$btnMax.FlatAppearance.BorderSize = 0
$btnMax.BackColor = $chromeBtnBg
$btnMax.ForeColor = [System.Drawing.Color]::FromArgb(230, 237, 243)
$btnMax.Cursor = [System.Windows.Forms.Cursors]::Hand
$btnMax.Add_Click({
  if ($script:isCustomMax) {
    Restore-WindowSize
  } else {
    Maximize-OnScreen ([System.Windows.Forms.Screen]::FromControl($form))
  }
})
$btnMax.Add_MouseEnter({ $btnMax.BackColor = [System.Drawing.Color]::FromArgb(90, 42, 51, 64) })
$btnMax.Add_MouseLeave({ $btnMax.BackColor = $chromeBtnBg })

$dragHandler = {
  param($s, $e)
  if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
    if ($script:isCustomMax) {
      # Pull out of maximized: restore then drag.
      $cursor = [System.Windows.Forms.Cursor]::Position
      $rb = $script:restoreBounds
      if (-not $rb) { $rb = New-Object System.Drawing.Rectangle $Left, $Top, $Width, $Height }
      $nx = [Math]::Max(0, $cursor.X - [int]($rb.Width / 2))
      $ny = [Math]::Max(0, $cursor.Y - 16)
      $script:isCustomMax = $false
      $form.Bounds = New-Object System.Drawing.Rectangle $nx, $ny, $rb.Width, $rb.Height
    }
    Start-HitDrag 2
  } elseif ($e.Button -eq [System.Windows.Forms.MouseButtons]::Right) {
    Show-WindowMenu $e
  }
}
$topBar.Add_MouseDown($dragHandler)
$titleLabel.Add_MouseDown($dragHandler)
$topBar.Add_MouseDoubleClick({
  if ($script:isCustomMax) { Restore-WindowSize }
  else { Maximize-OnScreen ([System.Windows.Forms.Screen]::FromControl($form)) }
})
$titleLabel.Add_MouseDoubleClick({
  if ($script:isCustomMax) { Restore-WindowSize }
  else { Maximize-OnScreen ([System.Windows.Forms.Screen]::FromControl($form)) }
})

$topBar.Controls.Add($titleLabel)
$topBar.Controls.Add($btnClose)
$topBar.Controls.Add($btnMax)
$topBar.Controls.Add($btnMin)

# Main dashboard: no native title bar. The page header is the drag area (double-click
# toggles maximize) and Settings has Minimize / Close app. Satellite panels keep the bar.
if (-not $script:isPanel) { $topBar.Visible = $false }

# Start a window drag from a page-side mousedown (same behaviour as the title bar).
function Start-PageDrag {
  if ($script:isCustomMax) {
    $cursor = [System.Windows.Forms.Cursor]::Position
    $rb = $script:restoreBounds
    if (-not $rb) { $rb = New-Object System.Drawing.Rectangle $Left, $Top, $Width, $Height }
    $nx = [Math]::Max(0, $cursor.X - [int]($rb.Width / 2))
    $ny = [Math]::Max(0, $cursor.Y - 16)
    $script:isCustomMax = $false
    Set-MaximizedChrome $false
    $form.Bounds = New-Object System.Drawing.Rectangle $nx, $ny, $rb.Width, $rb.Height
  }
  Start-HitDrag 2
}

function Toggle-PageMaximize {
  # Header double-click: fill the monitor the pointer is on (where the window is being grabbed).
  if ($script:isCustomMax) { Restore-WindowSize }
  else { Maximize-OnScreen ([System.Windows.Forms.Screen]::FromPoint([System.Windows.Forms.Cursor]::Position)) }
  Send-ScreensToPage
}

# Settings → monitor list in the page (replaces the old right-click window menu).
function Send-ScreensToPage {
  try {
    if (-not $webview -or -not $webview.CoreWebView2) { return }
    $screens = [System.Windows.Forms.Screen]::AllScreens
    $cur = [System.Windows.Forms.Screen]::FromControl($form)
    $list = @()
    for ($i = 0; $i -lt $screens.Length; $i++) {
      $s = $screens[$i]
      $list += [ordered]@{
        index = $i
        label = "Monitor $($i + 1) ($($s.Bounds.Width)×$($s.Bounds.Height))"
        primary = [bool]$s.Primary
        current = ($s.DeviceName -eq $cur.DeviceName)
      }
    }
    $payload = [ordered]@{ type = "screens"; maximized = [bool]$script:isCustomMax; screens = $list }
    $webview.CoreWebView2.PostWebMessageAsJson(($payload | ConvertTo-Json -Compress -Depth 4))
  } catch {}
}

$webview = New-Object Microsoft.Web.WebView2.WinForms.WebView2
$webview.Dock = [System.Windows.Forms.DockStyle]::Fill
$webview.DefaultBackgroundColor = [System.Drawing.Color]::Transparent

# Dock order: Fill first, then sides, then top/bottom last in reverse of desired visual…
# WinForms Dock: last added gets outer priority. Add Fill first, then L/R, then Bottom, then Top bars.
$form.Controls.Add($webview)
$form.Controls.Add($gripLeft)
$form.Controls.Add($gripRight)
$form.Controls.Add($gripBottom)
$form.Controls.Add($topBar)
$form.Controls.Add($gripTopEdge)

$form.Add_KeyDown({
  param($sender, $e)
  if ($e.KeyCode -eq [System.Windows.Forms.Keys]::Escape) { $form.Close() }
})

# Right-click menu + frosted glass page chrome (transparent WebView over acrylic).
# Inject saved window opacity so the in-page α slider matches the host.
$bootOpacity = ([Math]::Round((Clamp-Opacity $script:windowOpacity) * 100) / 100.0).ToString([System.Globalization.CultureInfo]::InvariantCulture)
$bootJs = "window.__teWindowOpacity = $bootOpacity;`n" + @'
(() => {
  if (window.__teDbgChrome) return;
  window.__teDbgChrome = true;
  const style = document.createElement("style");
  style.id = "te-frost-style";
  style.textContent = `
    html, body {
      background: transparent !important;
      background-image: none !important;
      overflow: hidden !important;
      width: 100% !important;
      height: 100% !important;
    }
    .app {
      position: fixed !important;
      inset: 0 !important;
      width: auto !important;
      height: auto !important;
      max-width: none !important;
      max-height: none !important;
      overflow: hidden !important;
      background: transparent !important;
    }
    * {
      scrollbar-width: none !important;
      -ms-overflow-style: none !important;
    }
    *::-webkit-scrollbar {
      width: 0 !important;
      height: 0 !important;
      display: none !important;
    }
    body::before {
      content: "";
      position: fixed;
      inset: 0;
      width: 100% !important;
      height: 100% !important;
      z-index: -1;
      pointer-events: none;
      background:
        radial-gradient(900px 480px at 12% -8%, rgba(61, 214, 198, 0.10), transparent 55%),
        linear-gradient(180deg, rgba(14, 17, 22, 0.42), rgba(14, 17, 22, 0.62));
      backdrop-filter: blur(28px) saturate(1.25);
      -webkit-backdrop-filter: blur(28px) saturate(1.25);
    }
    .glass, .card, .stage, .hero-answer, .turn-chip {
      background: rgba(12, 22, 38, 0.42) !important;
      border-color: rgba(70, 180, 255, 0.28) !important;
      backdrop-filter: blur(18px) saturate(1.25);
      -webkit-backdrop-filter: blur(18px) saturate(1.25);
    }
    .stage.active {
      background: rgba(40, 32, 12, 0.55) !important;
    }
    button {
      background: rgba(20, 40, 70, 0.45) !important;
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
    }
  `;
  const mount = () => {
    if (!document.getElementById("te-frost-style")) {
      (document.head || document.documentElement).appendChild(style);
    }
    document.documentElement.classList.add("te-frost");
  };
  if (document.head) mount();
  else document.addEventListener("DOMContentLoaded", mount);

  // No browser context menu; window options (monitor / opacity) live under Settings.
  document.addEventListener("contextmenu", (ev) => ev.preventDefault());
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      try {
        chrome.webview.postMessage(JSON.stringify({ type: "close" }));
      } catch (_) {}
    }
  });
})();
'@

function Wait-Task($task) {
  while (-not $task.IsCompleted) {
    [System.Windows.Forms.Application]::DoEvents()
    Start-Sleep -Milliseconds 15
  }
  if ($task.IsFaulted) { throw $task.Exception }
  $prop = $task.GetType().GetProperty("Result")
  if ($prop) { return $prop.GetValue($task) }
  return $null
}

try {
  # WebView2's GPU "Intermediate D3D Window" ignores parent Form.Opacity after a
  # monitor/DPI hop (chrome stays translucent, page goes solid). Disable GPU
  # compositing so the page composites through the layered parent on every display.
  $browserArgs = "--disable-gpu-compositing"
  $wvOpts = [Microsoft.Web.WebView2.Core.CoreWebView2EnvironmentOptions]::new($browserArgs)
  $envTask = [Microsoft.Web.WebView2.Core.CoreWebView2Environment]::CreateAsync($null, $userData, $wvOpts)
  $env = Wait-Task $envTask
  $initTask = $webview.EnsureCoreWebView2Async($env)
  Wait-Task $initTask | Out-Null

  $webview.CoreWebView2.Settings.AreDefaultContextMenusEnabled = $false
  $webview.CoreWebView2.Settings.AreDevToolsEnabled = $true
  $webview.CoreWebView2.Settings.IsStatusBarEnabled = $false
  # Frost/chrome inject is for the local debug dashboard only — external sites break.
  if (-not $script:isPanel) {
    Wait-Task ($webview.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync($bootJs)) | Out-Null
  }

  # WebView2 denies getUserMedia unless Handled=true + State=Allow (no system prompt here).
  if (-not $script:isPanel) {
    try {
      $origin = ([Uri]$Url).GetLeftPart([System.UriPartial]::Authority)
      if (-not $origin) { $origin = "http://127.0.0.1:8766" }
      $profile = $webview.CoreWebView2.Profile
      if ($profile) {
        $camKind = [Microsoft.Web.WebView2.Core.CoreWebView2PermissionKind]::Camera
        $micKind = [Microsoft.Web.WebView2.Core.CoreWebView2PermissionKind]::Microphone
        $allowState = [Microsoft.Web.WebView2.Core.CoreWebView2PermissionState]::Allow
        Wait-Task ($profile.SetPermissionStateAsync($camKind, $origin, $allowState)) | Out-Null
        Wait-Task ($profile.SetPermissionStateAsync($micKind, $origin, $allowState)) | Out-Null
      }
    } catch {}
  }
  # NOTE: never name the event-args param $args — that is PowerShell's automatic
  # variable and shadows the real CoreWebView2 event args (breaks opacity / menus).
  $webview.CoreWebView2.add_PermissionRequested({
    param($sender, $e)
    try {
      $kindName = [string]$e.PermissionKind
      if ($kindName -match '(?i)^(Camera|Microphone)$') {
        $e.State = [Microsoft.Web.WebView2.Core.CoreWebView2PermissionState]::Allow
        $e.Handled = $true
        try { $e.SavesInProfile = $true } catch {}
      }
    } catch {}
  })

  $webview.add_WebMessageReceived({
    param($sender, $e)
    try {
      $msg = $e.TryGetWebMessageAsString()
      if (-not $msg) { return }
      $obj = $msg | ConvertFrom-Json
      switch ($obj.type) {
        "close" { $form.Close() }
        "getScreens" { Send-ScreensToPage }
        "maximizeOn" {
          $screens = [System.Windows.Forms.Screen]::AllScreens
          $i = [int]$obj.index
          if ($i -ge 0 -and $i -lt $screens.Length) { Maximize-OnScreen $screens[$i] }
          Send-ScreensToPage
        }
        "restore" {
          if ($script:isCustomMax) { Restore-WindowSize }
          Send-ScreensToPage
        }
        "minimize" { $form.WindowState = [System.Windows.Forms.FormWindowState]::Minimized }
        "drag" { Start-PageDrag }
        "toggleMax" { Toggle-PageMaximize }
        "opacity" {
          if ($null -ne $obj.value) {
            Set-WindowOpacity -Value ([double]$obj.value) -Persist
          }
        }
      }
    } catch {}
  })

  $webview.Source = [Uri]$Url

  if (-not $script:isPanel) {
    # Poll hub camera desired-state and drive the page (SSE alone is easy to miss
    # on a stale WebView tab; getUserMedia also needs a host-triggered script call).
    $script:lastCameraSeq = -1
    $camTimer = New-Object System.Windows.Forms.Timer
    $camTimer.Interval = 700
    $camTimer.Add_Tick({
      try {
        if (-not $webview -or -not $webview.CoreWebView2) { return }
        $json = & curl.exe -s --connect-timeout 1 --max-time 1 "http://127.0.0.1:8766/camera" 2>$null
        if (-not $json) { return }
        $obj = $json | ConvertFrom-Json
        $seq = 0
        try { $seq = [int]$obj.seq } catch { $seq = 0 }
        if ($seq -le $script:lastCameraSeq) { return }
        $script:lastCameraSeq = $seq
        $onLit = if ($obj.on) { "true" } else { "false" }
        $js = "window.__teSetCamera && window.__teSetCamera($onLit, $seq);"
        [void]$webview.CoreWebView2.ExecuteScriptAsync($js)
        if ($obj.on) {
          try {
            $form.Show()
            $form.Activate()
            $form.BringToFront()
            [void][TeDbgWin]::ShowWindow($form.Handle, 9)
          } catch {}
        }
      } catch {}
    })
    $camTimer.Start()
    $form.Add_FormClosed({
      try { $camTimer.Stop(); $camTimer.Dispose() } catch {}
    })
  } else {
    # Voice "close panel" writes panel-<id>.close; poll and exit.
    $closeTimer = New-Object System.Windows.Forms.Timer
    $closeTimer.Interval = 500
    $closeTimer.Add_Tick({
      try {
        if ($script:closeFlagPath -and (Test-Path -LiteralPath $script:closeFlagPath)) {
          Remove-Item -LiteralPath $script:closeFlagPath -Force -ErrorAction SilentlyContinue
          $form.Close()
        }
      } catch {}
    })
    $closeTimer.Start()
    $form.Add_FormClosed({
      try { $closeTimer.Stop(); $closeTimer.Dispose() } catch {}
      if ($script:closeFlagPath -and (Test-Path -LiteralPath $script:closeFlagPath)) {
        Remove-Item -LiteralPath $script:closeFlagPath -Force -ErrorAction SilentlyContinue
      }
    })
  }

  [System.Windows.Forms.Application]::EnableVisualStyles()
  [System.Windows.Forms.Application]::Run($form)
} finally {
  try { $mutex.ReleaseMutex() } catch {}
  $mutex.Dispose()
}
