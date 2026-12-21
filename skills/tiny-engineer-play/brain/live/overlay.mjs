/**
 * Screen overlay (point / draw / highlight) + look_at_screen for Gemini Live.
 *
 * Model coordinates are pixels in the latest look_at_screen image. They map to
 * physical screen pixels through %TEMP%\te-screen-map.json (written on capture),
 * so DPI scaling and image downscaling line up with the overlay and actions.ps1.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = path.join(__dirname, "..", "..", "scripts");
const CAPTURE_PS1 = path.join(SCRIPTS, "capture-screenshot.ps1");
const OVERLAY_PS1 = path.join(SCRIPTS, "overlay-window.ps1");
const MAP_FILE = path.join(os.tmpdir(), "te-screen-map.json");
const HUB = (process.env.TINY_ENGINEER_DEBUG_URL || "http://127.0.0.1:8766").replace(/\/$/, "");
const LOOK_MAX_EDGE = 1600;

const SHAPE_SCHEMA = {
  type: "object",
  properties: {
    kind: { type: "string", enum: ["arrow", "circle", "box", "label", "pointer"] },
    x: { type: "number", description: "x in screenshot pixels (center, or arrow tip)" },
    y: { type: "number", description: "y in screenshot pixels (center, or arrow tip)" },
    x2: { type: "number", description: "arrow tail x / box right edge" },
    y2: { type: "number", description: "arrow tail y / box bottom edge" },
    r: { type: "number", description: "circle radius in screenshot pixels" },
    label: { type: "string" },
    color: { type: "string", description: "CSS color, default cyan" },
  },
  required: ["kind", "x", "y"],
};

const MONITORS_CACHE = path.join(os.tmpdir(), "te-monitors.json");

/** {monitors:[{index,x,y,width,height,primary}], mouseIndex, primaryIndex} from capture-screenshot.ps1 -List. */
function listMonitorsSync() {
  const r = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", CAPTURE_PS1, "-List"],
    { encoding: "utf8", windowsHide: true, timeout: 15000 }
  );
  const line = String(r.stdout || "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.startsWith("{"))
    .pop();
  if (!line) return null;
  const info = JSON.parse(line);
  info.monitors = (info.monitors || []).map((m) => ({ ...m, name: "" }));
  nameMonitors(info.monitors);
  try {
    fs.writeFileSync(MONITORS_CACHE, JSON.stringify(info), "utf8");
  } catch {
    /* ignore */
  }
  return info;
}

function cachedMonitors() {
  try {
    const info = JSON.parse(fs.readFileSync(MONITORS_CACHE, "utf8"));
    if (Array.isArray(info?.monitors) && info.monitors.length) return info;
  } catch {
    /* ignore */
  }
  try {
    return listMonitorsSync();
  } catch {
    return null;
  }
}

/** Human names relative to the main monitor: "main", "top", "bottom-left", "left (portrait)"... */
function nameMonitors(list) {
  const p = list.find((m) => m.primary) || list[0];
  if (!p) return;
  const third = p.width / 3;
  const rows = { top: [], bottom: [] };
  for (const m of list) {
    if (m === p) {
      m.name = m.width / m.height > 2.2 ? "main (ultrawide)" : "main";
      continue;
    }
    const cx = m.x + m.width / 2;
    const cy = m.y + m.height / 2;
    const v = cy < p.y ? "top" : cy > p.y + p.height ? "bottom" : "";
    let h = "";
    if (cx < p.x) h = v ? "far-left" : "left";
    else if (cx > p.x + p.width) h = v ? "far-right" : "right";
    else if (v) h = cx < p.x + third ? "left" : cx > p.x + 2 * third ? "right" : "middle";
    m.base = v && h ? `${v}-${h}` : v || h || "other";
    if (v) rows[v].push(m);
  }
  // A lone monitor above (or below) the main one is just "top" / "bottom".
  for (const [v, row] of Object.entries(rows)) if (row.length === 1) row[0].base = v;
  for (const m of list) {
    if (m === p) continue;
    const tags = [];
    if (m.height > m.width) tags.push("portrait");
    if (m.width * m.height < 1280 * 720) tags.push(`small ${m.width}x${m.height}`);
    m.name = tags.length ? `${m.base} (${tags.join(", ")})` : m.base;
    delete m.base;
  }
}

function monitorSummary() {
  const info = cachedMonitors();
  if (!info?.monitors?.length || info.monitors.length < 2) return "";
  return info.monitors.map((m) => `${m.index}=${m.name}`).join(", ");
}

const WORD_NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };

/**
 * User/model phrase -> monitor index. Empty or unclear -> the main (Windows
 * primary) monitor; "this / mouse / here" -> the monitor under the mouse.
 */
export function resolveMonitor(phrase, info) {
  const list = info?.monitors || [];
  const fallback = info?.primaryIndex || 1;
  const s = String(phrase ?? "").toLowerCase().trim();
  if (!s) return { index: fallback, how: "main" };
  if (/\b(mouse|cursor|this|current|here)\b/.test(s)) {
    return { index: info?.mouseIndex || fallback, how: "mouse" };
  }
  // Number words only after monitor/screen ("the top one" is not monitor 1).
  const num =
    s.match(/\b(\d+)\b/)?.[1] ||
    Object.entries(WORD_NUM).find(([w]) => new RegExp(`\\b(monitor|screen|display|number)\\s+${w}\\b`).test(s))?.[1];
  if (num && Number(num) >= 1 && Number(num) <= list.length) return { index: Number(num), how: "number" };
  if (/\b(main|primary|center|centre|ultrawide|big)\b/.test(s)) return { index: info.primaryIndex || 1, how: "main" };
  const words = s
    .replace(/\babove|upper|up\b/g, "top")
    .replace(/\bbelow|lower|down|under(neath)?\b/g, "bottom")
    .replace(/\bcent(er|re)\b/g, "middle")
    .split(/[^a-z]+/)
    .filter(Boolean);
  let best = null;
  let bestScore = 0;
  for (const m of list) {
    const name = m.name.toLowerCase();
    let score = 0;
    for (const w of words) if (w.length > 2 && name.includes(w)) score += 1;
    if (/\bfar\b/.test(s) === name.includes("far")) score += 0.25;
    if (score > bestScore) {
      best = m;
      bestScore = score;
    }
  }
  if (best && bestScore >= 1) return { index: best.index, how: "name" };
  return { index: fallback, how: "main" };
}

/** Phrase -> {index, how, name, x, y, width, height} in physical screen pixels. */
export function monitorRect(phrase) {
  const info = listMonitorsSync() || cachedMonitors();
  const pick = resolveMonitor(phrase, info);
  const m = info?.monitors?.find((x) => x.index === pick.index) || info?.monitors?.[0];
  if (!m) return { index: 1, how: "main", name: "main", x: 0, y: 0, width: 1920, height: 1080 };
  return { index: m.index, how: pick.how, name: m.name || `monitor ${m.index}`, x: m.x, y: m.y, width: m.width, height: m.height };
}

export const OVERLAY_TOOL_DEFS = [
  {
    type: "function",
    function: {
      name: "look_at_screen",
      get description() {
        const mons = monitorSummary();
        return (
          "Take a screenshot of one of the user's monitors and see it. Call before point_at, draw or click so you know where things are. Coordinates for other screen tools are pixels in this image." +
          (mons
            ? ` The user has several monitors: ${mons}. Their main monitor is the primary ultrawide — that is the default: leave monitor empty unless they name another one ("left monitor", "screen 3", "the top one"); pass "mouse" only when they say this screen / where my mouse is. After looking, briefly say which monitor you looked at so they can correct you.`
            : "")
        );
      },
      parameters: {
        type: "object",
        properties: {
          monitor: {
            type: "string",
            description:
              "Which monitor: a number from the list, a name like 'top', 'bottom-left', 'left portrait', 'mouse' for the one under the mouse, or empty for the main ultrawide (default).",
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "point_at",
      description:
        "Show an animated pointer with an optional label on the user's screen at x,y (pixels in the latest look_at_screen image).",
      parameters: {
        type: "object",
        properties: {
          x: { type: "number" },
          y: { type: "number" },
          label: { type: "string" },
        },
        required: ["x", "y"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "draw",
      description:
        "Draw arrows, circles, boxes or labels on the user's screen to highlight things (pixels in the latest look_at_screen image). Shapes fade after a few seconds.",
      parameters: {
        type: "object",
        properties: {
          shapes: { type: "array", items: SHAPE_SCHEMA },
          seconds: { type: "number", description: "how long to show, default 8" },
        },
        required: ["shapes"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "clear_overlay",
      description: "Remove everything drawn on the user's screen.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
];

function readMap() {
  try {
    const m = JSON.parse(fs.readFileSync(MAP_FILE, "utf8"));
    if (m?.width > 0 && m?.imageWidth > 0) return m;
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * Capture one monitor (index, "mouse", or empty = primary).
 * Returns {path, x, y, width, height, imageWidth, imageHeight, index, primary}.
 */
export function captureScreen({ maxEdge = LOOK_MAX_EDGE, monitor = "" } = {}) {
  const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", CAPTURE_PS1, "-Json", "-MaxEdge", String(maxEdge)];
  if (monitor !== "" && monitor != null) args.push("-Monitor", String(monitor));
  const r = spawnSync(
    "powershell.exe",
    args,
    { encoding: "utf8", windowsHide: true, timeout: 20000 }
  );
  const line = String(r.stdout || "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.startsWith("{"))
    .pop();
  if (!line) throw new Error(`screenshot failed: ${String(r.stderr || r.status).trim()}`);
  const info = JSON.parse(line);
  fs.writeFileSync(MAP_FILE, JSON.stringify({ ...info, t: Date.now() }), "utf8");
  return info;
}

function ensureMap() {
  return readMap() || captureScreen({ maxEdge: LOOK_MAX_EDGE });
}

/** Screenshot-image pixels → physical screen pixels. */
export function imageToScreen(x, y) {
  const m = ensureMap();
  const sx = m.width / m.imageWidth;
  const sy = m.height / m.imageHeight;
  return {
    x: Math.round(m.x + Number(x) * sx),
    y: Math.round(m.y + Number(y) * sy),
    scale: (sx + sy) / 2,
  };
}

let overlaySpawnedAt = 0;
export function ensureOverlayWindow() {
  // overlay-window.ps1 holds a mutex, so extra launches exit at once.
  if (Date.now() - overlaySpawnedAt < 10000) return;
  overlaySpawnedAt = Date.now();
  try {
    // Launch through Start-Process so the overlay outlives this session even when
    // the caller sits in a kill-on-close job. (A detached powershell.exe gets no
    // console and exits at once.)
    const ps1 = OVERLAY_PS1.replace(/'/g, "''");
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `Start-Process powershell.exe -WindowStyle Hidden -ArgumentList '-STA','-NoProfile','-ExecutionPolicy','Bypass','-WindowStyle','Hidden','-File','"${ps1}"'`,
      ],
      { stdio: "ignore", windowsHide: true }
    );
    child.unref();
  } catch {
    /* ignore */
  }
}

/** Post shapes (already in physical screen pixels) to the hub overlay channel. */
export async function postOverlay({ shapes = [], clear = false, ttlMs = 8000 } = {}) {
  ensureOverlayWindow();
  try {
    const res = await fetch(`${HUB}/overlay`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shapes, clear, ttlMs }),
      signal: AbortSignal.timeout(1500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Dashboard "Overlay" button: pointer + ring at the primary monitor centre. */
export async function overlayTest() {
  const m = ensureMap();
  const cx = m.imageWidth / 2;
  const cy = m.imageHeight / 2;
  const shapes = [
    mapShape({ kind: "pointer", x: cx, y: cy, label: "Jarvis overlay test" }),
    mapShape({ kind: "circle", x: cx, y: cy, r: Math.round(m.imageHeight / 6) }),
  ];
  const ok = await postOverlay({ shapes, ttlMs: 5000 });
  return { ok, shapes };
}

function mapShape(s) {
  const p = imageToScreen(s.x, s.y);
  const out = {
    kind: s.kind || "pointer",
    x: p.x,
    y: p.y,
    label: s.label ? String(s.label).slice(0, 80) : undefined,
    color: s.color || undefined,
  };
  if (s.x2 != null && s.y2 != null) {
    const q = imageToScreen(s.x2, s.y2);
    out.x2 = q.x;
    out.y2 = q.y;
  }
  if (s.r != null) out.r = Math.round(Number(s.r) * p.scale);
  return out;
}

export async function runOverlayTool(name, args = {}, ctx = {}) {
  if (name === "look_at_screen") {
    // Fresh list: the mouse may have moved, monitors may have changed.
    const mons = listMonitorsSync() || cachedMonitors();
    const pick = resolveMonitor(args.monitor, mons);
    const info = captureScreen({ maxEdge: LOOK_MAX_EDGE, monitor: pick.index });
    const mon = mons?.monitors?.find((m) => m.index === info.index);
    const jpeg = fs.readFileSync(info.path);
    try {
      fs.unlinkSync(info.path);
    } catch {
      /* ignore */
    }
    if (ctx.sendImage) await ctx.sendImage(jpeg.toString("base64"), "image/jpeg");
    return {
      ok: true,
      image_width: info.imageWidth,
      image_height: info.imageHeight,
      monitor: info.index,
      monitor_name: mon?.name || (info.primary ? "main" : `monitor ${info.index}`),
      picked_by: pick.how,
      monitor_count: info.count,
      note:
        "Screenshot sent as image input. Use its pixel coordinates for point_at, draw and click (they land on this monitor)." +
        (info.count > 1 ? " Briefly tell the user which monitor you looked at." : ""),
    };
  }
  if (name === "clear_overlay") {
    const ok = await postOverlay({ clear: true });
    return { ok, cleared: true };
  }
  if (name === "point_at") {
    const shape = mapShape({ kind: "pointer", x: args.x, y: args.y, label: args.label });
    const ok = await postOverlay({ shapes: [shape], ttlMs: 8000 });
    return { ok, pointed: { x: args.x, y: args.y } };
  }
  if (name === "draw") {
    const list = Array.isArray(args.shapes) ? args.shapes.slice(0, 20) : [];
    if (!list.length) return { ok: false, error: "no shapes" };
    const shapes = list
      .filter((s) => Number.isFinite(Number(s?.x)) && Number.isFinite(Number(s?.y)))
      .map(mapShape);
    const secs = Math.max(1, Math.min(60, Number(args.seconds) || 8));
    const ok = await postOverlay({ shapes, ttlMs: secs * 1000 });
    return { ok, drawn: shapes.length };
  }
  return { ok: false, error: `unknown overlay tool ${name}` };
}
