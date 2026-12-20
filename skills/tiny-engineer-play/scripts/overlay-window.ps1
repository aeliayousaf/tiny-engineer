# Jarvis screen overlay: full-screen, transparent, topmost, click-through window
# that draws the pointers / arrows / circles / boxes / labels posted to the
# debug hub (POST /overlay). Polls GET /overlay; exits after 10 idle minutes
# (brain/live/overlay.mjs relaunches it on demand).
#
# Drawn natively (GDI+ on a color-keyed layered window) rather than in WebView2:
# a WebView2 child cannot be color-keyed or click-through, so it would cover the
# desktop. brain/debug-hub/public/overlay.html renders the same shapes for a
# browser preview.
#
# Shape coordinates are physical screen pixels (this process is DPI aware).
param(
  [string]$HubUrl = "http://127.0.0.1:8766",
  [int]$IdleExitMinutes = 10
)

$ErrorActionPreference = "Stop"

if ([System.Threading.Thread]::CurrentThread.GetApartmentState() -ne "STA") {
  Start-Process -FilePath "powershell.exe" -ArgumentList @(
    "-STA", "-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden",
    "-File", "`"$PSCommandPath`"", "-HubUrl", $HubUrl, "-IdleExitMinutes", $IdleExitMinutes
  ) -WindowStyle Hidden | Out-Null
  exit 0
}

$created = $false
$mutex = New-Object System.Threading.Mutex($true, "Local\TinyEngineerOverlay", [ref]$created)
if (-not $created) { exit 0 }

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Web.Extensions

Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing, System.Web.Extensions -TypeDefinition @"
using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

public class TeOverlayShape {
  public string Kind = "pointer";
  public float X, Y;
  public float? X2, Y2, R;
  public string Label;
  public Color Color = Color.FromArgb(61, 214, 198);
  public DateTime Expires;
  public DateTime Born;
}

public class TeOverlayForm : Form {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);

  static readonly Color Key = Color.FromArgb(255, 1, 0, 1);
  readonly object gate = new object();
  List<TeOverlayShape> shapes = new List<TeOverlayShape>();
  long seq = -1;
  readonly string hub;
  readonly int idleExitMin;
  DateTime lastShapeAt = DateTime.UtcNow;
  System.Windows.Forms.Timer anim;
  Thread poller;
  volatile bool quit;

  public static void EnableDpi() {
    try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); }
    catch { try { SetProcessDPIAware(); } catch { } }
  }

  public TeOverlayForm(string hubUrl, int idleExitMinutes) {
    hub = hubUrl.TrimEnd('/');
    idleExitMin = Math.Max(1, idleExitMinutes);
    FormBorderStyle = FormBorderStyle.None;
    ShowInTaskbar = false;
    TopMost = true;
    StartPosition = FormStartPosition.Manual;
    Bounds = SystemInformation.VirtualScreen;
    BackColor = Key;
    TransparencyKey = Key;
    DoubleBuffered = true;
    Text = "Tiny Engineer Overlay";
    anim = new System.Windows.Forms.Timer();
    anim.Interval = 50;
    anim.Tick += delegate { OnTick(); };
    anim.Start();
    poller = new Thread(PollLoop);
    poller.IsBackground = true;
    poller.Start();
  }

  protected override CreateParams CreateParams {
    get {
      var cp = base.CreateParams;
      // WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST
      cp.ExStyle |= 0x80000 | 0x20 | 0x80 | 0x08000000 | 0x8;
      return cp;
    }
  }
  protected override bool ShowWithoutActivation { get { return true; } }

  protected override void OnFormClosed(FormClosedEventArgs e) {
    quit = true;
    base.OnFormClosed(e);
  }

  void OnTick() {
    bool any;
    lock (gate) {
      var now = DateTime.UtcNow;
      shapes.RemoveAll(s => s.Expires <= now);
      any = shapes.Count > 0;
    }
    bool dirty = needsClear;
    needsClear = false;
    if (any) lastShapeAt = DateTime.UtcNow;
    // Keep animating while shapes exist; one more repaint wipes the last one.
    if (any || dirty || hadShapes) Invalidate();
    hadShapes = any;
    if (!any && (DateTime.UtcNow - lastShapeAt).TotalMinutes > idleExitMin) Close();
  }
  volatile bool needsClear;
  bool hadShapes;

  void PollLoop() {
    var json = new JavaScriptSerializer();
    while (!quit) {
      try {
        var req = (HttpWebRequest)WebRequest.Create(hub + "/overlay");
        req.Timeout = 800;
        req.Proxy = null;
        string body;
        using (var res = req.GetResponse())
        using (var sr = new StreamReader(res.GetResponseStream())) body = sr.ReadToEnd();
        var obj = json.DeserializeObject(body) as Dictionary<string, object>;
        if (obj != null) {
          long s = Convert.ToInt64(obj.ContainsKey("seq") ? obj["seq"] : 0);
          if (s != seq) {
            seq = s;
            var list = new List<TeOverlayShape>();
            var arr = obj.ContainsKey("shapes") ? obj["shapes"] as object[] : null;
            if (arr == null && obj.ContainsKey("shapes")) {
              var al = obj["shapes"] as ArrayList;
              if (al != null) arr = al.ToArray();
            }
            if (arr != null) foreach (var o in arr) {
              var d = o as Dictionary<string, object>;
              if (d == null) continue;
              list.Add(ParseShape(d));
            }
            lock (gate) { shapes = list; }
            needsClear = true;
          }
        }
      } catch { }
      Thread.Sleep(120);
    }
  }

  static float F(Dictionary<string, object> d, string k, float fb) {
    object v;
    if (d.TryGetValue(k, out v) && v != null) {
      try { return Convert.ToSingle(v, System.Globalization.CultureInfo.InvariantCulture); } catch { }
    }
    return fb;
  }
  static float? FN(Dictionary<string, object> d, string k) {
    object v;
    if (d.TryGetValue(k, out v) && v != null) {
      try { return Convert.ToSingle(v, System.Globalization.CultureInfo.InvariantCulture); } catch { }
    }
    return null;
  }

  TeOverlayShape ParseShape(Dictionary<string, object> d) {
    var vs = SystemInformation.VirtualScreen;
    var s = new TeOverlayShape();
    object v;
    if (d.TryGetValue("kind", out v) && v != null) s.Kind = v.ToString();
    s.X = F(d, "x", 0) - vs.X;
    s.Y = F(d, "y", 0) - vs.Y;
    var x2 = FN(d, "x2"); var y2 = FN(d, "y2");
    if (x2.HasValue && y2.HasValue) { s.X2 = x2.Value - vs.X; s.Y2 = y2.Value - vs.Y; }
    s.R = FN(d, "r");
    if (d.TryGetValue("label", out v) && v != null) s.Label = v.ToString();
    if (d.TryGetValue("color", out v) && v != null) {
      try { s.Color = ColorTranslator.FromHtml(v.ToString()); } catch { }
    }
    if (s.Color.ToArgb() == Key.ToArgb()) s.Color = Color.Cyan;
    s.Born = DateTime.UtcNow;
    s.Expires = DateTime.UtcNow.AddMilliseconds(Math.Max(300, F(d, "remainingMs", 8000)));
    return s;
  }

  protected override void OnPaint(PaintEventArgs e) {
    var g = e.Graphics;
    g.Clear(Key);
    // No antialiasing: blended edge pixels would not match the color key.
    g.SmoothingMode = SmoothingMode.None;
    g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.SingleBitPerPixelGridFit;
    List<TeOverlayShape> snap;
    lock (gate) { snap = new List<TeOverlayShape>(shapes); }
    double t = (DateTime.UtcNow - DateTime.UtcNow.Date).TotalSeconds;
    foreach (var s in snap) DrawShape(g, s, t);
  }

  void DrawLabel(Graphics g, string text, float x, float y, Color c) {
    if (string.IsNullOrEmpty(text)) return;
    using (var font = new Font("Segoe UI Semibold", 15f, GraphicsUnit.Pixel))
    using (var bg = new SolidBrush(Color.FromArgb(255, 12, 22, 38)))
    using (var pen = new Pen(c, 2f))
    using (var fg = new SolidBrush(Color.White)) {
      var sz = g.MeasureString(text, font);
      var rect = new RectangleF(x, y, sz.Width + 16, sz.Height + 8);
      g.FillRectangle(bg, rect);
      g.DrawRectangle(pen, rect.X, rect.Y, rect.Width, rect.Height);
      g.DrawString(text, font, fg, x + 8, y + 4);
    }
  }

  void DrawShape(Graphics g, TeOverlayShape s, double t) {
    using (var pen = new Pen(s.Color, 4f)) {
      switch (s.Kind) {
        case "circle": {
          float r = s.R ?? 44f;
          g.DrawEllipse(pen, s.X - r, s.Y - r, r * 2, r * 2);
          DrawLabel(g, s.Label, s.X + r + 8, s.Y - 14, s.Color);
          break;
        }
        case "box": {
          float x1 = s.X, y1 = s.Y, x2 = s.X2 ?? s.X + 160, y2 = s.Y2 ?? s.Y + 80;
          if (!s.X2.HasValue) { x1 -= 80; y1 -= 40; x2 -= 80; y2 -= 40; }
          var rx = Math.Min(x1, x2); var ry = Math.Min(y1, y2);
          g.DrawRectangle(pen, rx, ry, Math.Abs(x2 - x1), Math.Abs(y2 - y1));
          DrawLabel(g, s.Label, rx, ry - 34, s.Color);
          break;
        }
        case "arrow": {
          float tx = s.X2 ?? s.X - 120, ty = s.Y2 ?? s.Y - 120;
          pen.Width = 5f;
          pen.CustomEndCap = new AdjustableArrowCap(5f, 5f, true);
          g.DrawLine(pen, tx, ty, s.X, s.Y);
          DrawLabel(g, s.Label, tx - 20, ty - 38, s.Color);
          break;
        }
        case "label": {
          DrawLabel(g, s.Label ?? "", s.X, s.Y, s.Color);
          break;
        }
        default: {
          // pointer: pulsing double ring + center dot
          float pulse = (float)((t * 1.6) % 1.0);
          float r1 = 14f + pulse * 22f;
          g.DrawEllipse(pen, s.X - r1, s.Y - r1, r1 * 2, r1 * 2);
          using (var thin = new Pen(s.Color, 2f)) g.DrawEllipse(thin, s.X - 34, s.Y - 34, 68, 68);
          using (var b = new SolidBrush(s.Color)) g.FillEllipse(b, s.X - 6, s.Y - 6, 12, 12);
          DrawLabel(g, s.Label, s.X + 40, s.Y - 16, s.Color);
          break;
        }
      }
    }
  }
}
"@

[TeOverlayForm]::EnableDpi()
[System.Windows.Forms.Application]::EnableVisualStyles()
try {
  $form = New-Object TeOverlayForm($HubUrl, $IdleExitMinutes)
  [System.Windows.Forms.Application]::Run($form)
} finally {
  try { $mutex.ReleaseMutex() } catch {}
  $mutex.Dispose()
}
