/**
 * Primary-monitor screenshot + pending follow-up state for Jarvis.
 * State: %APPDATA%\tiny-engineer\screenshot-pending.json
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(process.env.APPDATA || "", "tiny-engineer");
const PENDING_FILE = path.join(DATA_DIR, "screenshot-pending.json");
const LAST_FILE = path.join(DATA_DIR, "screenshot-last.json");
const CAPTURE_PS1 = path.join(__dirname, "..", "scripts", "capture-screenshot.ps1");
const PENDING_TTL_MS = 15 * 60 * 1000;
const LAST_TTL_MS = 30 * 60 * 1000;

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

/** Read JSON that may carry a PowerShell UTF-8 BOM. */
function readJsonFile(filePath) {
  const text = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  return JSON.parse(text);
}

function readShotRecord(filePath, ttlMs) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = readJsonFile(filePath);
    const shotPath = String(raw?.path || "").trim();
    const t = Number(raw?.t) || 0;
    if (!shotPath || !fs.existsSync(shotPath)) {
      try {
        fs.unlinkSync(filePath);
      } catch {
        /* ignore */
      }
      return null;
    }
    if (t && Date.now() - t > ttlMs) {
      try {
        fs.unlinkSync(filePath);
      } catch {
        /* ignore */
      }
      return null;
    }
    return {
      path: shotPath,
      t: t || Date.now(),
      listen: raw?.listen === true,
    };
  } catch {
    return null;
  }
}

export function getPendingScreenshot() {
  return readShotRecord(PENDING_FILE, PENDING_TTL_MS);
}

/** Most recent capture — survives describe so "save to desktop" still works. */
export function getLastScreenshot() {
  return readShotRecord(LAST_FILE, LAST_TTL_MS);
}

function rememberLastScreenshot(filePath) {
  ensureDataDir();
  const p = String(filePath || "").trim();
  if (!p || !fs.existsSync(p)) return;
  fs.writeFileSync(
    LAST_FILE,
    JSON.stringify({ path: p, t: Date.now() }, null, 2),
    "utf8"
  );
}

export function clearLastScreenshot() {
  try {
    if (fs.existsSync(LAST_FILE)) fs.unlinkSync(LAST_FILE);
  } catch {
    /* ignore */
  }
}

export function setPendingScreenshot(filePath, { listen = true } = {}) {
  ensureDataDir();
  const p = String(filePath || "").trim();
  if (!p || !fs.existsSync(p)) throw new Error("screenshot file missing");
  const payload = { path: p, t: Date.now(), listen: !!listen };
  fs.writeFileSync(PENDING_FILE, JSON.stringify(payload, null, 2), "utf8");
  rememberLastScreenshot(p);
  return payload;
}

/** True once if a follow-up listen was requested; clears the listen flag. */
export function consumeScreenshotListenFlag() {
  const pending = getPendingScreenshot();
  if (!pending?.listen) return false;
  try {
    ensureDataDir();
    fs.writeFileSync(
      PENDING_FILE,
      JSON.stringify(
        { path: pending.path, t: pending.t || Date.now(), listen: false },
        null,
        2
      ),
      "utf8"
    );
  } catch {
    /* ignore */
  }
  return true;
}

export function clearPendingScreenshot() {
  try {
    if (fs.existsSync(PENDING_FILE)) fs.unlinkSync(PENDING_FILE);
  } catch {
    /* ignore */
  }
}

export function capturePrimaryScreenshot() {
  if (!fs.existsSync(CAPTURE_PS1)) {
    throw new Error("capture-screenshot.ps1 missing");
  }
  const out = path.join(
    os.tmpdir(),
    `te-screen-${Date.now()}-${process.pid}.jpg`
  );
  const r = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      CAPTURE_PS1,
      "-OutPath",
      out,
      "-MaxEdge",
      "1920",
    ],
    { encoding: "utf8", windowsHide: true, timeout: 20000 }
  );
  if (r.status !== 0) {
    throw new Error(
      (r.stderr || r.stdout || `screenshot exit ${r.status}`).trim().slice(0, 240)
    );
  }
  const line = String(r.stdout || "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .pop();
  const filePath = line && fs.existsSync(line) ? line : out;
  if (!fs.existsSync(filePath) || fs.statSync(filePath).size < 200) {
    throw new Error("screenshot produced no file");
  }
  return filePath;
}

export function desktopDir() {
  return (
    process.env.USERPROFILE
      ? path.join(process.env.USERPROFILE, "Desktop")
      : path.join(os.homedir(), "Desktop")
  );
}

export function saveScreenshotToDesktop(srcPath) {
  const src = String(srcPath || "").trim();
  if (!src || !fs.existsSync(src)) throw new Error("no screenshot to save");
  const desk = desktopDir();
  fs.mkdirSync(desk, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const dest = path.join(desk, `TinyEngineer-screenshot-${stamp}.jpg`);
  fs.copyFileSync(src, dest);
  return dest;
}

export function looksLikeTakeScreenshot(text) {
  const t = String(text || "").toLowerCase();
  return (
    /\b(take|grab|capture|make|get)\b.{0,24}\b(screen\s*shot|screenshot|screen\s*cap)\b/.test(
      t
    ) ||
    /\b(screen\s*shot|screenshot)\b.{0,16}\b(please|now|for me)?\s*$/.test(t) ||
    /^(screen\s*shot|screenshot)\b/.test(t.trim())
  );
}

export function looksLikeSaveScreenshot(text) {
  const t = String(text || "").toLowerCase();
  return (
    /\b(save|store|put|send|move|copy)\b.{0,48}\b(desktop|desk top|downloads?|folder|disk|file)\b/.test(
      t
    ) ||
    /\b(desktop|downloads?)\b.{0,24}\b(save|store|put)\b/.test(t) ||
    /\bsave\s+(it|that|this|the\s+screenshot|the\s+screen\s*shot)\b/.test(t) ||
    /\b(screenshot|screen\s*shot|shot)\b.{0,24}\b(to|on)\b.{0,16}\b(desktop|desk top|downloads?)\b/.test(
      t
    )
  );
}

export function looksLikeDescribeScreenshot(text) {
  const t = String(text || "").toLowerCase();
  return (
    /\b(what('|i)?s|what is|whats)\b.{0,40}\b(on|in)\b.{0,24}\b(screen|screenshot|shot|image|picture|that|it)\b/.test(
      t
    ) ||
    /\b(tell|describe|explain|read|analyze|summarize)\b.{0,40}\b(screen|screenshot|shot|image|picture|that|it)\b/.test(
      t
    ) ||
    /\b(what\s+do\s+you\s+see|can\s+you\s+see)\b.{0,20}\b(screen|screenshot|shot|it|that)?/.test(
      t
    ) ||
    /\b(look\s+at|check)\b.{0,16}\b(the\s+)?(screen|screenshot|shot)\b/.test(t) ||
    /\b(what('|i)?s|what is|whats)\s+on\s+it\b/.test(t) ||
    /\bdescribe\s+(it|that|this)\b/.test(t)
  );
}

export function looksLikeCancelScreenshot(text) {
  const t = String(text || "").toLowerCase();
  return (
    /\b(cancel|never\s*mind|forget\s+it|discard|delete)\b.{0,24}\b(screen|screenshot|shot)?/.test(
      t
    ) || /\b(never\s*mind|forget\s+it)\b/.test(t)
  );
}
