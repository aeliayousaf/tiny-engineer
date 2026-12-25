#!/usr/bin/env node
/**
 * Tiny Engineer live debug hub — stage events → SSE dashboard.
 * http://127.0.0.1:8766
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  recordSpend,
  summary as ledgerSummary,
  resetLedger,
  dayKey,
} from "./ledger.mjs";
import {
  getElevenQuotaCached,
  refreshElevenQuota,
} from "./elevenlabs-quota.mjs";
import {
  getSystemStatsCached,
  refreshSystemStats,
} from "./system-stats.mjs";
import { getTalkMode, setTalkMode } from "../talk-mode.mjs";
import { getMusicDance, setMusicDance } from "../music-dance.mjs";
import {
  getVoiceMode,
  setVoiceMode,
  getLiveVoice,
  setLiveVoice,
  getLiveSpeaker,
  setLiveSpeaker,
  ttsProvidersConfigured,
  geminiConfigured,
  LIVE_VOICES,
} from "../voice-mode.mjs";
import { audioTransport, setAudioTransport } from "../serial/robot-serial.mjs";
import { getActionsMode, setActionsMode } from "../actions-mode.mjs";
import { overlayTest } from "../live/overlay.mjs";
import {
  getTtsProvider,
  setTtsProvider,
  ttsProviderLabel,
} from "../tts-provider.mjs";
import {
  resolvePanel,
  spawnPanelWindow,
  requestPanelClose,
  listPanelCatalog,
} from "../panels.mjs";
import { ensureBambuCamera } from "../bambu-camera.mjs";
import {
  isModelId,
  listModels,
  model3dRoot,
  openModelFile,
  openModelFolder,
  readModelMeta,
} from "../model3d.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, "public");
const SPEAK_JS = path.join(__dirname, "..", "speak.mjs");
const BOOT_MORNING_JS = path.join(__dirname, "..", "boot-morning.mjs");
const RESTART_DASHBOARD_PS1 = path.join(
  __dirname,
  "..",
  "..",
  "scripts",
  "start-debug-dashboard.ps1"
);
const ENV_FILE = path.join(process.env.APPDATA || "", "tiny-engineer", "env");
const BOOT_MORNING_FLAG = path.join(
  process.env.APPDATA || "",
  "tiny-engineer",
  "boot-morning.json"
);
let rebootArmed = false;
/** Panel ids this hub process has opened (best-effort; focus reuses same id). */
const openPanels = new Set();
const PORT = Number(process.env.TINY_ENGINEER_DEBUG_PORT || 8766);
const HOST = "127.0.0.1";
const MAX_TURNS = 40;
const MAX_EVENTS = 2000;
const BOOT_SPEAK_COOLDOWN_MS = 8_000;
const BOOT_SPEAK_TEXT = "Welcome back, Sire. All systems are online.";
let lastBootSpeakAt = 0;
/** @type {{ volume: number, ok: boolean, error?: string, t: number }} */
let robotVolumeState = { volume: 70, ok: false, t: 0 };

function readEnvFile() {
  const map = {};
  if (!fs.existsSync(ENV_FILE)) return map;
  for (const line of fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    map[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  return map;
}

function env(name, fallback = "") {
  if (process.env[name]) return process.env[name];
  return readEnvFile()[name] || fallback;
}

function robotBaseUrl() {
  return (env("TINY_ENGINEER_URL", "http://tiny-engineer.local") || "").replace(
    /\/$/,
    ""
  );
}

function robotHeaders() {
  const headers = { Accept: "application/json" };
  const token = env("TINY_ENGINEER_TOKEN", "").trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

async function fetchRobotVolume() {
  const base = robotBaseUrl();
  if (!base) {
    robotVolumeState = {
      volume: robotVolumeState.volume,
      ok: false,
      error: "no robot url",
      t: Date.now(),
    };
    return robotVolumeState;
  }
  try {
    const res = await fetch(`${base}/settings`, {
      method: "GET",
      headers: robotHeaders(),
      signal: AbortSignal.timeout(4000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      robotVolumeState = {
        volume: robotVolumeState.volume,
        ok: false,
        error: body?.error || `HTTP ${res.status}`,
        t: Date.now(),
      };
      return robotVolumeState;
    }
    const volume = Math.max(
      0,
      Math.min(100, Number(body?.volume) || robotVolumeState.volume || 70)
    );
    robotVolumeState = { volume, ok: true, t: Date.now() };
    return robotVolumeState;
  } catch (err) {
    robotVolumeState = {
      volume: robotVolumeState.volume,
      ok: false,
      error: String(err?.message || err),
      t: Date.now(),
    };
    return robotVolumeState;
  }
}

async function setRobotVolume(volume) {
  const n = Math.max(0, Math.min(100, Math.round(Number(volume))));
  if (!Number.isFinite(n)) {
    return { ok: false, error: "invalid volume", volume: robotVolumeState.volume };
  }
  const base = robotBaseUrl();
  if (!base) {
    return { ok: false, error: "no robot url", volume: robotVolumeState.volume };
  }
  try {
    const res = await fetch(`${base}/settings`, {
      method: "POST",
      headers: { ...robotHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ volume: n }),
      signal: AbortSignal.timeout(5000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error: body?.error || `HTTP ${res.status}`,
        volume: robotVolumeState.volume,
      };
    }
    const volumeOut = Math.max(
      0,
      Math.min(100, Number(body?.volume) || n)
    );
    robotVolumeState = { volume: volumeOut, ok: true, t: Date.now() };
    broadcast({ type: "robotVolume", robotVolume: robotVolumeState });
    return robotVolumeState;
  } catch (err) {
    return {
      ok: false,
      error: String(err?.message || err),
      volume: robotVolumeState.volume,
    };
  }
}

function readBootMorningDay() {
  try {
    if (!fs.existsSync(BOOT_MORNING_FLAG)) return null;
    const raw = JSON.parse(fs.readFileSync(BOOT_MORNING_FLAG, "utf8"));
    return String(raw?.day || "") || null;
  } catch {
    return null;
  }
}

function writeBootMorningDay(day) {
  try {
    fs.mkdirSync(path.dirname(BOOT_MORNING_FLAG), { recursive: true });
    fs.writeFileSync(
      BOOT_MORNING_FLAG,
      JSON.stringify({ day, t: Date.now() }),
      "utf8"
    );
  } catch {
    /* ignore */
  }
}

/**
 * Morning boot ritual (once per calendar day): welcome → deploy X → announce.
 * Dashboard WebView POSTs /boot-speak on load (login / first open).
 */
function speakBootLine(text = BOOT_SPEAK_TEXT, { force = false } = {}) {
  const line = String(text || BOOT_SPEAK_TEXT).trim() || BOOT_SPEAK_TEXT;
  const now = Date.now();
  const today = dayKey(now);
  if (!force && now - lastBootSpeakAt < BOOT_SPEAK_COOLDOWN_MS) {
    return { ok: false, skipped: "cooldown", text: line, day: today };
  }
  if (!force && readBootMorningDay() === today) {
    return { ok: false, skipped: "already_today", text: line, day: today };
  }
  const script = fs.existsSync(BOOT_MORNING_JS) ? BOOT_MORNING_JS : SPEAK_JS;
  if (!fs.existsSync(script)) {
    return { ok: false, error: "boot script missing", text: line };
  }
  lastBootSpeakAt = now;
  writeBootMorningDay(today);
  try {
    const args =
      script === BOOT_MORNING_JS
        ? [BOOT_MORNING_JS]
        : [SPEAK_JS, line, "talking"];
    const child = spawn(process.execPath, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: {
        ...process.env,
        // Ensure boot line is never treated as Cursor quiet-mode chatter.
        TINY_ENGINEER_DEBUG_SOURCE: "speak",
        TINY_ENGINEER_BOOT_WELCOME: line,
      },
    });
    child.unref();
    return {
      ok: true,
      text: line,
      day: today,
      morning: script === BOOT_MORNING_JS,
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err), text: line };
  }
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".png": "image/png",
  ".glb": "model/gltf-binary",
  ".stl": "model/stl",
  ".3mf": "model/3mf",
  ".sculta": "text/plain; charset=utf-8",
};

const MODEL_VIEWER_JS = path.join(
  __dirname,
  "..",
  "model3d",
  "node_modules",
  "@google",
  "model-viewer",
  "dist",
  "model-viewer.min.js"
);
/** Latest make_3d_model progress (building / ready / failed) for late-opening viewers. */
let model3dState = { state: "idle", id: null, name: null, t: Date.now() };

/** @type {Map<string, object>} */
const turns = new Map();
/** @type {object[]} */
const eventLog = [];
/** @type {Set<http.ServerResponse>} */
const sseClients = new Set();
let currentTurnId = null;
/** @type {null | { turnId: string|null, levels: number[], hopMs: number, playing: boolean, startedAt: number, source: string|null, t: number }} */
let talkAmplitude = null;
/** Latest Jarvis eyes still for the dashboard camera panel. */
let eyesFrame = null;
/** @type {Buffer|null} */
let eyesFrameBuf = null;
/** Desired live camera preview (Jarvis voice / POST /camera). */
let cameraDesired = { on: false, seq: 0, t: 0 };
/** Embedded YouTube player in the camera panel (null when stopped). */
let youtubePlayer = null;
/**
 * On-demand still from the live dashboard camera (WebView holds the device,
 * so ffmpeg dshow cannot open it). Resolved when POST /eyes-frame carries X-Grab-Id.
 * @type {Map<string, { resolve: (v: any) => void, timer: NodeJS.Timeout }>}
 */
const pendingCameraGrabs = new Map();

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  });
  if (typeof body === "string" || Buffer.isBuffer(body)) {
    res.end(body);
    return;
  }
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function broadcast(obj) {
  const line = `data: ${JSON.stringify(obj)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(line);
    } catch {
      sseClients.delete(client);
    }
  }
}

function emptySpend() {
  return {
    chatgpt: null,
    gemini: null,
    elevenlabs: null,
    openai_tts: null,
    fish_tts: null,
    deepgram_tts: null,
    deepgram_stt: null,
  };
}

function mergeSpend(turn, detail) {
  if (!turn.spend) turn.spend = emptySpend();
  if (detail.chatgpt && typeof detail.chatgpt === "object") {
    turn.spend.chatgpt = { ...detail.chatgpt };
  }
  if (detail.gemini && typeof detail.gemini === "object") {
    turn.spend.gemini = { ...detail.gemini };
  }
  if (detail.elevenlabs && typeof detail.elevenlabs === "object") {
    const prev = turn.spend.elevenlabs || {
      characters: 0,
      character_cost: 0,
      usd: 0,
      calls: 0,
    };
    const elUsd =
      Number.isFinite(Number(detail.elevenlabs.usd))
        ? Number(detail.elevenlabs.usd)
        : ((Number(detail.elevenlabs.character_cost) ||
            Number(detail.elevenlabs.characters) ||
            0) /
            1000) *
          (Number(process.env.ELEVENLABS_USD_PER_1K_CREDITS) || 0.22);
    turn.spend.elevenlabs = {
      characters: (prev.characters || 0) + (Number(detail.elevenlabs.characters) || 0),
      character_cost:
        (prev.character_cost || 0) +
        (Number(detail.elevenlabs.character_cost) || 0),
      usd: Math.round(((Number(prev.usd) || 0) + elUsd) * 1e6) / 1e6,
      calls: (prev.calls || 0) + 1,
      model: detail.elevenlabs.model || prev.model || null,
      request_id: detail.elevenlabs.request_id || prev.request_id || null,
    };
  }
  if (detail.openai_tts && typeof detail.openai_tts === "object") {
    const prev = turn.spend.openai_tts || { characters: 0, usd: 0, calls: 0 };
    const per1m = /hd/i.test(String(detail.openai_tts.model || prev.model || ""))
      ? Number(process.env.OPENAI_TTS_HD_USD_PER_1M) || 30
      : Number(process.env.OPENAI_TTS_USD_PER_1M) || 15;
    const chars = Number(detail.openai_tts.characters) || 0;
    const addUsd = Number.isFinite(Number(detail.openai_tts.usd))
      ? Number(detail.openai_tts.usd)
      : Math.round((chars / 1e6) * per1m * 1e6) / 1e6;
    turn.spend.openai_tts = {
      characters: (prev.characters || 0) + chars,
      usd: Math.round(((Number(prev.usd) || 0) + addUsd) * 1e6) / 1e6,
      calls: (prev.calls || 0) + 1,
      model: detail.openai_tts.model || prev.model || null,
      voice: detail.openai_tts.voice || prev.voice || null,
    };
  }
  if (detail.fish_tts && typeof detail.fish_tts === "object") {
    const prev = turn.spend.fish_tts || { characters: 0, usd: 0, calls: 0 };
    const chars = Number(detail.fish_tts.characters) || 0;
    const per1k = Number(process.env.FISH_TTS_USD_PER_1K) || 0.015;
    const addUsd = Number.isFinite(Number(detail.fish_tts.usd))
      ? Number(detail.fish_tts.usd)
      : Math.round((chars / 1000) * per1k * 1e6) / 1e6;
    turn.spend.fish_tts = {
      characters: (prev.characters || 0) + chars,
      usd: Math.round(((Number(prev.usd) || 0) + addUsd) * 1e6) / 1e6,
      calls: (prev.calls || 0) + 1,
      model: detail.fish_tts.model || prev.model || null,
      voice: detail.fish_tts.voice || prev.voice || null,
    };
  }
  if (detail.deepgram_tts && typeof detail.deepgram_tts === "object") {
    const prev = turn.spend.deepgram_tts || { characters: 0, usd: 0, calls: 0 };
    const chars = Number(detail.deepgram_tts.characters) || 0;
    const per1k = Number(process.env.DEEPGRAM_TTS_USD_PER_1K) || 0.015;
    const addUsd = Number.isFinite(Number(detail.deepgram_tts.usd))
      ? Number(detail.deepgram_tts.usd)
      : Math.round((chars / 1000) * per1k * 1e6) / 1e6;
    turn.spend.deepgram_tts = {
      characters: (prev.characters || 0) + chars,
      usd: Math.round(((Number(prev.usd) || 0) + addUsd) * 1e6) / 1e6,
      calls: (prev.calls || 0) + 1,
      model: detail.deepgram_tts.model || prev.model || null,
      voice: detail.deepgram_tts.voice || prev.voice || null,
    };
  }
  if (detail.deepgram_stt && typeof detail.deepgram_stt === "object") {
    const prev = turn.spend.deepgram_stt || {
      duration_sec: 0,
      usd: 0,
      calls: 0,
    };
    const sec = Number(detail.deepgram_stt.duration_sec) || 0;
    const perMin = Number(process.env.DEEPGRAM_STT_USD_PER_MIN) || 0.0077;
    const addUsd = Number.isFinite(Number(detail.deepgram_stt.usd))
      ? Number(detail.deepgram_stt.usd)
      : Math.round((sec / 60) * perMin * 1e6) / 1e6;
    turn.spend.deepgram_stt = {
      duration_sec:
        Math.round(((Number(prev.duration_sec) || 0) + sec) * 1000) / 1000,
      usd: Math.round(((Number(prev.usd) || 0) + addUsd) * 1e6) / 1e6,
      calls: (prev.calls || 0) + 1,
      model: detail.deepgram_stt.model || prev.model || null,
    };
  }
}

function inferSource(turnId, raw, detail) {
  const fromRaw = String(raw.source || detail.source || "").trim().toLowerCase();
  if (fromRaw === "cursor" || fromRaw === "jarvis" || fromRaw === "speak") {
    return fromRaw;
  }
  if (String(turnId).startsWith("cursor-")) return "cursor";
  if (String(turnId).startsWith("speak-")) return "speak";
  if (String(turnId).startsWith("jarvis-") || String(turnId).startsWith("wake-")) {
    return "jarvis";
  }
  return "jarvis";
}

function ensureTurn(turnId, source = "jarvis") {
  if (!turns.has(turnId)) {
    turns.set(turnId, {
      id: turnId,
      source,
      startedAt: Date.now(),
      stages: {},
      question: null,
      answer: null,
      spend: emptySpend(),
      events: [],
    });
    // Evict oldest
    while (turns.size > MAX_TURNS) {
      const first = turns.keys().next().value;
      turns.delete(first);
    }
  }
  return turns.get(turnId);
}

/** Mark a still-active stage done when a later stage proves it finished. */
function closeLingeringStage(turn, id, t, closedBy) {
  const st = turn?.stages?.[id];
  if (!st || st.status !== "active") return false;
  st.status = "done";
  st.endedAt = t;
  if (st.ms == null && st.startedAt != null) {
    st.ms = Math.max(0, t - st.startedAt);
  }
  st.detail = { ...st.detail, closed_by: closedBy };
  return true;
}

function stagePastStart(st) {
  return st && st.status && st.status !== "pending";
}

/** Heal turns where tts/end was dropped but play/done already advanced. */
function healSpeechStages(turn) {
  if (!turn?.stages) return;
  const t =
    turn.stages.done?.endedAt ||
    turn.stages.done?.startedAt ||
    turn.stages.play?.endedAt ||
    turn.stages.play?.startedAt ||
    Date.now();
  if (stagePastStart(turn.stages.play) || stagePastStart(turn.stages.done)) {
    closeLingeringStage(turn, "tts", t, "heal");
  }
  if (stagePastStart(turn.stages.done)) {
    closeLingeringStage(turn, "play", t, "heal");
  }
}

function ingestEvent(raw) {
  const turnId = String(raw.turnId || "").trim();
  const stage = String(raw.stage || "").trim();
  const status = String(raw.status || "start").trim();
  if (!turnId || !stage) return null;

  const t = Number(raw.t) || Date.now();
  const detail = raw.detail && typeof raw.detail === "object" ? raw.detail : {};
  const source = inferSource(turnId, raw, detail);
  const event = {
    turnId,
    stage,
    status,
    t,
    ms: raw.ms != null ? Number(raw.ms) : undefined,
    detail,
    source,
  };

  const isNew = !turns.has(turnId);
  const turn = ensureTurn(turnId, source);
  if (!turn.source) turn.source = source;
  const cur = currentTurnId ? turns.get(currentTurnId) : null;
  if (isNew || !cur || turnId === currentTurnId || turn.startedAt >= cur.startedAt) {
    currentTurnId = turnId;
  }
  turn.events.push(event);

  if (!turn.stages[stage]) {
    turn.stages[stage] = {
      id: stage,
      status: "pending",
      startedAt: null,
      endedAt: null,
      ms: null,
      detail: {},
    };
  }
  const st = turn.stages[stage];
  if (status === "start") {
    st.status = "active";
    st.startedAt = t;
    st.detail = { ...st.detail, ...detail };
  } else if (status === "end") {
    st.status = "done";
    st.endedAt = t;
    if (st.startedAt != null) st.ms = t - st.startedAt;
    if (raw.ms != null) st.ms = Number(raw.ms);
    st.detail = { ...st.detail, ...detail };
  } else if (status === "error") {
    st.status = "error";
    st.endedAt = t;
    if (st.startedAt != null) st.ms = t - st.startedAt;
    st.detail = { ...st.detail, ...detail, error: detail.error || true };
  }

  // Safety: a dropped tts/end must not leave the card stuck "active" after play/done.
  if (
    (stage === "play" && (status === "start" || status === "end")) ||
    (stage === "done" && (status === "end" || status === "start"))
  ) {
    closeLingeringStage(turn, "tts", t, stage);
  }
  if (stage === "done" && (status === "end" || status === "start")) {
    closeLingeringStage(turn, "play", t, "done");
  }

  if (detail.transcript) turn.question = String(detail.transcript);
  if (detail.question) turn.question = String(detail.question);
  if (detail.reply) turn.answer = String(detail.reply);
  if (detail.answer) turn.answer = String(detail.answer);
  if (detail.hook) turn.question = turn.question || String(detail.hook);
  if (detail.tool) {
    turn.question = turn.question
      ? turn.question
      : `${detail.hook || "tool"} · ${detail.tool}`;
  }
  if (detail.text && (source === "cursor" || source === "speak")) {
    turn.answer = String(detail.text);
  }
  if (detail.line) turn.answer = String(detail.line);
  if (detail.pose || detail.anim) {
    const pose = detail.pose || detail.anim;
    if (!turn.answer) turn.answer = `pose: ${pose}`;
  }
  mergeSpend(turn, detail);

  let ledger = null;
  if (
    detail.chatgpt ||
    detail.gemini ||
    detail.elevenlabs ||
    detail.openai_tts ||
    detail.fish_tts ||
    detail.deepgram_tts ||
    detail.deepgram_stt
  ) {
    ledger = recordSpend({ t, source, turnId, detail });
  }

  eventLog.push(event);
  while (eventLog.length > MAX_EVENTS) eventLog.shift();

  broadcast({
    type: "event",
    event,
    turnId,
    currentTurnId,
    ledger: ledger || ledgerSummary(),
    elevenlabsQuota: getElevenQuotaCached(),
  });

  if (detail.elevenlabs) {
    refreshElevenQuota({ force: true })
      .then((q) => broadcast({ type: "elevenlabsQuota", elevenlabsQuota: q }))
      .catch(() => {});
  }
  return event;
}

/** Drop in-memory turns/events from previous calendar days (ledger history kept). */
function pruneTurnsToToday(now = Date.now()) {
  const today = dayKey(now);
  let removed = 0;
  for (const [id, turn] of turns) {
    if (dayKey(turn.startedAt || turn.t || now) !== today) {
      turns.delete(id);
      removed += 1;
    }
  }
  for (let i = eventLog.length - 1; i >= 0; i--) {
    if (dayKey(eventLog[i].t || now) !== today) {
      eventLog.splice(i, 1);
      removed += 1;
    }
  }
  if (currentTurnId && !turns.has(currentTurnId)) currentTurnId = null;
  return removed;
}

let lastSpendDayKey = dayKey();

function openaiDailyTokenBudget() {
  const n = Number(env("OPENAI_DAILY_TOKEN_BUDGET", "500000"));
  return Number.isFinite(n) && n > 0 ? n : 500_000;
}

/** Self-set soft daily cap for the Gemini Live ring (Google's free tier has no daily token quota to read). */
function geminiDailyTokenBudget() {
  const n = Number(env("GEMINI_DAILY_TOKEN_BUDGET", "500000"));
  return Number.isFinite(n) && n > 0 ? n : 500_000;
}

/**
 * High-memory warning. When used RAM reaches MEMORY_ALERT_GB (default 20, 0 = off)
 * the robot says so once; it re-arms after usage drops 1 GB below the limit, and
 * repeats every MEMORY_ALERT_REPEAT_MIN minutes (default 30) while still high.
 */
const GIB = 1024 ** 3;
let memAlertArmed = true;
let memAlertLastAt = 0;

function memoryAlertGb() {
  const n = Number(env("MEMORY_ALERT_GB", "20"));
  return Number.isFinite(n) && n >= 0 ? n : 20;
}

const MEM_ALERT_FILE = path.join(process.env.APPDATA || "", "tiny-engineer", "memory-alert");

/** Dashboard switch ("on" | "off" in %APPDATA%\tiny-engineer\memory-alert); default on. */
function memoryAlertEnabled() {
  try {
    const v = fs.readFileSync(MEM_ALERT_FILE, "utf8").trim().toLowerCase();
    if (v === "off") return false;
    if (v === "on") return true;
  } catch {}
  return true;
}

function setMemoryAlertEnabled(on) {
  fs.mkdirSync(path.dirname(MEM_ALERT_FILE), { recursive: true });
  fs.writeFileSync(MEM_ALERT_FILE, on ? "on\n" : "off\n", "utf8");
  if (on) memAlertArmed = true; // turning it back on warns again right away if still high
  return on;
}

function checkMemoryAlert(stats) {
  if (!memoryAlertEnabled()) return;
  const limit = memoryAlertGb();
  const used = Number(stats?.memUsed);
  if (!limit || !Number.isFinite(used) || used <= 0) return;
  const usedGb = used / GIB;
  if (usedGb < limit - 1) {
    memAlertArmed = true;
    return;
  }
  if (usedGb < limit) return;
  const now = Date.now();
  const repeatMs = Math.max(1, Number(env("MEMORY_ALERT_REPEAT_MIN", "30")) || 30) * 60_000;
  if (!memAlertArmed && now - memAlertLastAt < repeatMs) return;
  memAlertArmed = false;
  memAlertLastAt = now;
  const amount = usedGb.toFixed(1);
  const text = `Warning. Memory utilization is ${amount} gigabytes, and that is high.`;
  console.log(`debug-hub: memory alert — ${amount} GB used (limit ${limit} GB)`);
  broadcast({ type: "memoryAlert", memoryAlert: { usedGb: Number(amount), limitGb: limit, t: now } });
  try {
    const child = spawn(process.execPath, [SPEAK_JS, text, "talking"], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      // Source "speak" so Cursor quiet mode never mutes a warning.
      env: { ...process.env, TINY_ENGINEER_DEBUG_SOURCE: "speak" },
    });
    child.unref();
  } catch (err) {
    console.error("debug-hub: memory alert speak failed", err);
  }
}

function memoryAlertState() {
  return { enabled: memoryAlertEnabled(), limitGb: memoryAlertGb() };
}

let overlayState = { seq: 0, shapes: [] };
/** Which cable the last spoken clip took to the robot ("usb" | "wifi"); set by speak.mjs / live-session. */
let voiceLink = { link: null, reason: null, source: null, t: 0 };

/** Speech cable preference as the dashboard names it: "auto" | "usb" | "wifi". */
function audioTransportUi() {
  const t = audioTransport();
  return t === "serial" ? "usb" : t === "http" ? "wifi" : "auto";
}
let liveStatus = { state: "off", model: null, voice: null, reason: null, t: Date.now() };
/** Mic is open and waiting for speech (follow-up / F8 / wake). Drives the yellow Listening glow. */
let micLive = { on: false, kind: null, t: Date.now() };
let micLiveTimer = null;

function overlayPayload() {
  const now = Date.now();
  overlayState.shapes = overlayState.shapes.filter((s) => s.expiresAt > now);
  return {
    seq: overlayState.seq,
    shapes: overlayState.shapes.map(({ expiresAt, showAt, ...s }) => ({
      ...s,
      remainingMs: expiresAt - now,
      ...(showAt > now ? { delayMs: showAt - now } : {}),
    })),
  };
}

/** Windows shell / system processes the Open apps "End task" must never touch. */
const PROTECTED_APPS = new Set(
  [
    "explorer", "dwm", "csrss", "winlogon", "wininit", "lsass", "services", "smss", "svchost",
    "system", "idle", "fontdrvhost", "sihost", "ctfmon", "taskmgr", "msedgewebview2",
    "applicationframehost", "shellexperiencehost", "startmenuexperiencehost", "searchhost",
    "textinputhost", "lockapp", "systemsettings",
  ].map((s) => s.toLowerCase())
);

/**
 * End a task from the dashboard's Open apps list. Only PIDs in the latest app
 * sample are accepted (no arbitrary kills); plain taskkill asks the window to
 * close (it can prompt to save), force kills the process tree.
 */
function endAppTask(pid, force) {
  return new Promise((resolve) => {
    if (!Number.isInteger(pid) || pid <= 4) return resolve({ ok: false, error: "bad pid" });
    if (pid === process.pid || pid === process.ppid) return resolve({ ok: false, error: "protected" });
    const apps = getSystemStatsCached()?.apps || [];
    const app = apps.find((a) => Number(a.pid) === pid);
    if (!app) return resolve({ ok: false, error: "not in the open apps list" });
    const name = String(app.name || "").toLowerCase();
    if (PROTECTED_APPS.has(name) || /^tiny engineer debug/i.test(String(app.title || ""))) {
      return resolve({ ok: false, error: `${app.name} is protected` });
    }
    const args = ["/PID", String(pid)];
    if (force) args.push("/T", "/F");
    const child = spawn("taskkill", args, { windowsHide: true });
    let out = "";
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (out += d));
    child.on("error", (err) => resolve({ ok: false, error: String(err?.message || err) }));
    child.on("close", (code) => {
      const msg = out.trim().split(/\r?\n/).pop() || "";
      if (code === 0) {
        refreshSystemStats()
          .then((s) => broadcast({ type: "systemStats", systemStats: s }))
          .catch(() => {});
        resolve({ ok: true, name: app.name, pid, force, message: msg });
      } else {
        resolve({ ok: false, name: app.name, pid, error: msg || `taskkill exit ${code}` });
      }
    });
  });
}

function voiceModeState() {
  return {
    voiceMode: getVoiceMode(),
    liveVoice: getLiveVoice(),
    liveVoices: LIVE_VOICES,
    liveSpeaker: getLiveSpeaker(),
    ttsConfigured: ttsProvidersConfigured(),
    geminiConfigured: geminiConfigured(),
  };
}

function snapshot() {
  pruneTurnsToToday();
  for (const turn of turns.values()) healSpeechStages(turn);
  const list = [...turns.values()].sort((a, b) => b.startedAt - a.startedAt);
  return {
    currentTurnId,
    turns: list.slice(0, MAX_TURNS),
    recentEvents: eventLog.slice(-200),
    ledger: ledgerSummary(),
    openaiTokenBudget: openaiDailyTokenBudget(),
    geminiTokenBudget: geminiDailyTokenBudget(),
    voiceLink,
    audioTransport: audioTransportUi(),
    memoryAlertSetting: memoryAlertState(),
    elevenlabsQuota: getElevenQuotaCached(),
    systemStats: getSystemStatsCached(),
    talkAmplitude,
    talkMode: getTalkMode(),
    musicDance: getMusicDance(),
    ...voiceModeState(),
    actions: getActionsMode(),
    liveStatus,
    micLive,
    ttsProvider: getTtsProvider(),
    ttsProviderLabel: ttsProviderLabel(),
    eyesFrame,
    cameraDesired,
    youtubePlayer,
    robotVolume: robotVolumeState,
  };
}

function serveStatic(reqPath, res) {
  let rel = reqPath === "/" ? "/index.html" : reqPath;
  rel = rel.replace(/\?.*$/, "");
  if (rel.includes("..")) {
    send(res, 400, { error: "bad path" });
    return;
  }
  const file = path.join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    send(res, 404, { error: "not found" });
    return;
  }
  const ext = path.extname(file).toLowerCase();
  send(res, 200, fs.readFileSync(file), MIME[ext] || "application/octet-stream");
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);
  const p = url.pathname;

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Turn-Id, X-Sticky",
    });
    res.end();
    return;
  }

  if (req.method === "POST" && p === "/eyes-frame") {
    try {
      const buf = await readBody(req);
      if (!buf.length || buf.length > 8_000_000) {
        send(res, 400, { ok: false, error: "empty or too large" });
        return;
      }
      const ctype = String(req.headers["content-type"] || "image/jpeg")
        .split(";")[0]
        .trim()
        .toLowerCase();
      const turnId = String(req.headers["x-turn-id"] || "").trim() || null;
      const grabId = String(req.headers["x-grab-id"] || "").trim() || null;
      const sticky =
        String(req.headers["x-sticky"] || "").trim() === "1" ||
        String(req.headers["x-sticky"] || "").toLowerCase() === "true";
      eyesFrameBuf = buf;
      eyesFrame = {
        turnId,
        sticky,
        grabId,
        contentType: ctype.startsWith("image/") ? ctype : "image/jpeg",
        bytes: buf.length,
        t: Date.now(),
        url: `/eyes-frame?t=${Date.now()}`,
      };
      broadcast({ type: "eyesFrame", eyesFrame });
      if (grabId && pendingCameraGrabs.has(grabId)) {
        const pending = pendingCameraGrabs.get(grabId);
        pendingCameraGrabs.delete(grabId);
        clearTimeout(pending.timer);
        pending.resolve({
          ok: true,
          buf,
          contentType: eyesFrame.contentType,
        });
      }
      send(res, 200, { ok: true, ...eyesFrame });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  if (req.method === "GET" && p === "/eyes-frame") {
    if (!eyesFrameBuf || !eyesFrame) {
      send(res, 404, { error: "no frame" });
      return;
    }
    send(
      res,
      200,
      eyesFrameBuf,
      eyesFrame.contentType || "image/jpeg"
    );
    return;
  }

  if (req.method === "GET" && p === "/youtube") {
    send(res, 200, { ok: true, youtubePlayer });
    return;
  }

  if (req.method === "POST" && p === "/youtube/play") {
    try {
      const buf = await readBody(req);
      const raw = JSON.parse(buf.toString("utf8") || "{}");
      const videoId = String(raw.videoId || "")
        .trim()
        .match(/^[a-zA-Z0-9_-]{11}$/)?.[0];
      if (!videoId) {
        send(res, 400, { ok: false, error: "videoId required (11 chars)" });
        return;
      }
      const title = String(raw.title || "").trim().slice(0, 200) || null;
      const query = String(raw.query || "").trim().slice(0, 200) || null;
      const embedUrl =
        `https://www.youtube.com/embed/${videoId}` +
        `?autoplay=1&rel=0&modestbranding=1&playsinline=1`;
      youtubePlayer = {
        videoId,
        title,
        query,
        embedUrl,
        t: Date.now(),
      };
      broadcast({ type: "youtube", youtubePlayer });
      send(res, 200, { ok: true, ...youtubePlayer });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  if (req.method === "POST" && p === "/youtube/stop") {
    youtubePlayer = null;
    broadcast({ type: "youtube", youtubePlayer: null });
    send(res, 200, { ok: true, youtubePlayer: null });
    return;
  }

  // Ask the live dashboard WebView for one JPEG from its open camera stream.
  // Used when the device is busy with getUserMedia (ffmpeg dshow would fail).
  // Broadcast even if cameraDesired is stale — the WebView only answers when
  // its local preview is actually running.
  if (req.method === "POST" && p === "/camera/grab") {
    const grabId = `grab-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    const result = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingCameraGrabs.delete(grabId);
        resolve({ ok: false, error: "timeout" });
      }, 2800);
      pendingCameraGrabs.set(grabId, { resolve, timer });
      broadcast({ type: "cameraGrab", id: grabId, t: Date.now() });
    });
    if (!result?.ok || !result.buf) {
      send(res, 504, {
        ok: false,
        error: result?.error || "no_frame",
        cameraDesired: !!cameraDesired.on,
      });
      return;
    }
    send(res, 200, result.buf, result.contentType || "image/jpeg");
    return;
  }

  if (req.method === "POST" && p === "/event") {
    try {
      const buf = await readBody(req);
      const raw = JSON.parse(buf.toString("utf8") || "{}");
      const event = ingestEvent(raw);
      if (!event) {
        send(res, 400, { ok: false, error: "turnId and stage required" });
        return;
      }
      send(res, 200, { ok: true });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  if (req.method === "GET" && p === "/snapshot") {
    send(res, 200, snapshot());
    return;
  }

  if (req.method === "GET" && p === "/events") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": "*",
    });
    res.write(`data: ${JSON.stringify({ type: "snapshot", ...snapshot() })}\n\n`);
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
    return;
  }

  if (req.method === "POST" && p === "/boot-speak") {
    const force =
      url.searchParams.get("force") === "1" ||
      url.searchParams.get("force") === "true";
    send(res, 200, speakBootLine(BOOT_SPEAK_TEXT, { force }));
    return;
  }

  if (req.method === "GET" && p === "/talk-mode") {
    send(res, 200, { ok: true, mode: getTalkMode() });
    return;
  }

  if (req.method === "POST" && p === "/talk-mode") {
    try {
      const buf = await readBody(req);
      const raw = JSON.parse(buf.toString("utf8") || "{}");
      const mode = setTalkMode(raw.mode || raw.talkMode || "");
      broadcast({ type: "talkMode", talkMode: mode });
      send(res, 200, { ok: true, mode });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  if (req.method === "GET" && p === "/overlay") {
    send(res, 200, overlayPayload());
    return;
  }

  if (req.method === "POST" && p === "/overlay") {
    try {
      const buf = await readBody(req);
      const raw = JSON.parse(buf.toString("utf8") || "{}");
      // Diagrams (show_diagram) stay up for up to 30 minutes; screen marks are short.
      const ttl = Math.max(300, Math.min(1800000, Number(raw.ttlMs) || 8000));
      const now = Date.now();
      const num = (v) => v != null && Number.isFinite(Number(v));
      const incoming = (Array.isArray(raw.shapes) ? raw.shapes : [])
        .slice(0, 120)
        .filter((s) => s && num(s.x) && num(s.y))
        .map((s) => {
          const out = { kind: String(s.kind || "pointer").slice(0, 16), x: Number(s.x), y: Number(s.y) };
          for (const k of ["x2", "y2", "r", "size", "width", "lx", "ly"]) if (num(s[k])) out[k] = Number(s[k]);
          for (const k of ["color", "shape", "align", "weight"]) if (s[k]) out[k] = String(s[k]).slice(0, 32);
          if (s.label) out.label = String(s.label).slice(0, 200);
          if (s.arrow != null) out.arrow = !!s.arrow;
          if (Array.isArray(s.points)) {
            out.points = s.points
              .slice(0, 40)
              .filter((p) => Array.isArray(p) && num(p[0]) && num(p[1]))
              .map((p) => [Number(p[0]), Number(p[1])]);
          }
          out.showAt = now + (num(s.delayMs) ? Math.max(0, Math.min(60000, Number(s.delayMs))) : 0);
          out.expiresAt = now + ttl;
          return out;
        });
      const keep = raw.clear ? [] : overlayState.shapes.filter((s) => s.expiresAt > now);
      overlayState = { seq: overlayState.seq + 1, shapes: [...keep, ...incoming].slice(-120) };
      const payload = overlayPayload();
      broadcast({ type: "overlay", ...payload });
      send(res, 200, { ok: true, ...payload });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  if (req.method === "POST" && p === "/overlay/test") {
    // Do not await: overlayTest posts back to this server's /overlay route.
    overlayTest()
      .then((r) => send(res, 200, { ok: r.ok }))
      .catch((err) => send(res, 500, { ok: false, error: String(err?.message || err) }));
    return;
  }

  if (req.method === "POST" && p === "/mic-live") {
    try {
      const buf = await readBody(req);
      const raw = JSON.parse(buf.toString("utf8") || "{}");
      const on = raw.on === true || raw.on === "true" || raw.on === 1;
      micLive = { on, kind: on && raw.kind ? String(raw.kind).slice(0, 24) : null, t: Date.now() };
      if (micLiveTimer) clearTimeout(micLiveTimer);
      micLiveTimer = null;
      if (on) {
        // Safety net: never leave the glow stuck if the "off" post is lost.
        micLiveTimer = setTimeout(() => {
          micLive = { on: false, kind: null, t: Date.now() };
          broadcast({ type: "micLive", micLive });
        }, 25_000);
      }
      broadcast({ type: "micLive", micLive });
      send(res, 200, { ok: true, micLive });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  if (req.method === "GET" && p === "/live-status") {
    send(res, 200, { ok: true, liveStatus });
    return;
  }

  if (req.method === "POST" && p === "/live-status") {
    try {
      const buf = await readBody(req);
      const raw = JSON.parse(buf.toString("utf8") || "{}");
      const state = String(raw.state || "off").toLowerCase();
      if (!["off", "connecting", "listening", "thinking", "speaking"].includes(state)) {
        send(res, 400, { ok: false, error: "bad state" });
        return;
      }
      liveStatus = {
        state,
        model: raw.model ? String(raw.model).slice(0, 80) : liveStatus.model,
        voice: raw.voice ? String(raw.voice).slice(0, 40) : liveStatus.voice,
        reason: raw.reason ? String(raw.reason).slice(0, 40) : null,
        t: Date.now(),
      };
      broadcast({ type: "liveStatus", liveStatus });
      send(res, 200, { ok: true, liveStatus });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  if (req.method === "GET" && p === "/voice-mode") {
    send(res, 200, { ok: true, ...voiceModeState() });
    return;
  }

  if (req.method === "POST" && p === "/voice-mode") {
    try {
      const buf = await readBody(req);
      const raw = JSON.parse(buf.toString("utf8") || "{}");
      if (raw.mode != null || raw.voiceMode != null) setVoiceMode(raw.mode ?? raw.voiceMode);
      if (raw.voice != null || raw.liveVoice != null) setLiveVoice(raw.voice ?? raw.liveVoice);
      if (raw.speaker != null || raw.liveSpeaker != null) setLiveSpeaker(raw.speaker ?? raw.liveSpeaker);
      const state = voiceModeState();
      broadcast({ type: "voiceMode", ...state });
      send(res, 200, { ok: true, ...state });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  if (req.method === "GET" && p === "/actions") {
    send(res, 200, { ok: true, actions: getActionsMode() });
    return;
  }

  if (req.method === "POST" && p === "/actions") {
    try {
      const buf = await readBody(req);
      const raw = JSON.parse(buf.toString("utf8") || "{}");
      const actions = setActionsMode(raw);
      broadcast({ type: "actions", actions });
      send(res, 200, { ok: true, actions });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  if (req.method === "GET" && p === "/music-dance") {
    send(res, 200, { ok: true, mode: getMusicDance() });
    return;
  }

  if (req.method === "POST" && p === "/music-dance") {
    try {
      const buf = await readBody(req);
      const raw = JSON.parse(buf.toString("utf8") || "{}");
      const mode = setMusicDance(raw.mode ?? raw.musicDance ?? "");
      broadcast({ type: "musicDance", musicDance: mode });
      send(res, 200, { ok: true, mode });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  if (req.method === "GET" && p === "/tts-provider") {
    const provider = getTtsProvider();
    send(res, 200, {
      ok: true,
      provider,
      label: ttsProviderLabel(provider),
    });
    return;
  }

  if (req.method === "GET" && p === "/robot-volume") {
    const fresh = await fetchRobotVolume();
    send(res, fresh.ok ? 200 : 502, fresh);
    return;
  }

  if (req.method === "POST" && p === "/robot-volume") {
    try {
      const buf = await readBody(req);
      const raw = JSON.parse(buf.toString("utf8") || "{}");
      const result = await setRobotVolume(raw.volume ?? raw.value);
      send(res, result.ok ? 200 : 502, result);
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  if (req.method === "GET" && p === "/camera") {
    send(res, 200, { ok: true, ...cameraDesired });
    return;
  }

  if (req.method === "POST" && p === "/camera") {
    try {
      const buf = await readBody(req);
      const raw = JSON.parse(buf.toString("utf8") || "{}");
      const on =
        raw.on === true ||
        raw.on === 1 ||
        /^(1|true|on|enable|enabled)$/i.test(String(raw.on ?? raw.state ?? ""));
      const off =
        raw.on === false ||
        raw.on === 0 ||
        /^(0|false|off|disable|disabled)$/i.test(
          String(raw.on ?? raw.state ?? "")
        );
      const enabled = off ? false : on;
      const prevOn = !!cameraDesired.on;
      // Already off → no-op. Already on → still bump seq so a dead WebView
      // preview can recover (applyCameraDesired no-ops only if stream is live).
      if (prevOn === enabled && !enabled) {
        cameraDesired = { ...cameraDesired, t: Date.now() };
        send(res, 200, { ok: true, ...cameraDesired, unchanged: true });
        return;
      }
      cameraDesired = {
        on: enabled,
        seq: (Number(cameraDesired.seq) || 0) + 1,
        t: Date.now(),
      };
      broadcast({ type: "camera", on: enabled, seq: cameraDesired.seq });
      send(res, 200, { ok: true, ...cameraDesired });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  if (req.method === "GET" && p === "/memory-alert") {
    send(res, 200, { ok: true, memoryAlert: memoryAlertState() });
    return;
  }

  if (req.method === "POST" && p === "/memory-alert") {
    try {
      const raw = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      setMemoryAlertEnabled(Boolean(raw.enabled ?? raw.on));
      const memoryAlert = memoryAlertState();
      broadcast({ type: "memoryAlertSetting", memoryAlert });
      send(res, 200, { ok: true, memoryAlert });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  if (req.method === "GET" && p === "/audio-transport") {
    send(res, 200, { ok: true, audioTransport: audioTransportUi() });
    return;
  }

  if (req.method === "POST" && p === "/audio-transport") {
    try {
      const raw = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      setAudioTransport(raw.audioTransport ?? raw.transport);
      const audioTransport = audioTransportUi();
      broadcast({ type: "audioTransport", audioTransport });
      send(res, 200, { ok: true, audioTransport });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  if (req.method === "POST" && p === "/voice-link") {
    try {
      const raw = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      const link = raw.link === "usb" ? "usb" : "wifi";
      voiceLink = {
        link,
        reason: raw.reason ? String(raw.reason).slice(0, 200) : null,
        source: raw.source ? String(raw.source).slice(0, 40) : null,
        t: Date.now(),
      };
      broadcast({ type: "voiceLink", voiceLink });
      send(res, 200, { ok: true, voiceLink });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  if (req.method === "POST" && p === "/tts-provider") {
    try {
      const buf = await readBody(req);
      const raw = JSON.parse(buf.toString("utf8") || "{}");
      const provider = setTtsProvider(
        raw.provider || raw.ttsProvider || raw.mode || ""
      );
      const label = ttsProviderLabel(provider);
      broadcast({ type: "ttsProvider", ttsProvider: provider, label });
      send(res, 200, { ok: true, provider, label });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  // Jarvis 3D models (make_3d_model → Sculta) for the model3d HUD panel.
  if (req.method === "GET" && (p === "/model3d" || p === "/model3d/")) {
    serveStatic("/model3d.html", res);
    return;
  }
  if (req.method === "GET" && p === "/model3d/viewer.js") {
    if (!fs.existsSync(MODEL_VIEWER_JS)) {
      send(res, 404, { ok: false, error: "model-viewer not installed (npm install in brain/model3d)" });
      return;
    }
    send(res, 200, fs.readFileSync(MODEL_VIEWER_JS), MIME[".js"]);
    return;
  }
  if (req.method === "GET" && p === "/model3d/list") {
    const models = listModels(24).map(({ script, ...rest }) => rest);
    send(res, 200, { ok: true, state: model3dState, models });
    return;
  }
  if (req.method === "GET" && p.startsWith("/model3d/file/")) {
    const [id, file] = p.slice("/model3d/file/".length).split("/").map((s) => decodeURIComponent(s));
    const meta = readModelMeta(id);
    // Only files the build recorded in model.json are served.
    if (!isModelId(id) || !meta || !Object.values(meta.files || {}).includes(file)) {
      send(res, 404, { ok: false, error: "not found" });
      return;
    }
    const full = path.join(model3dRoot(), id, file);
    if (!fs.existsSync(full)) {
      send(res, 404, { ok: false, error: "not found" });
      return;
    }
    const ext = path.extname(full).toLowerCase();
    send(res, 200, fs.readFileSync(full), MIME[ext] || "application/octet-stream");
    return;
  }
  if (req.method === "POST" && p === "/model3d/notify") {
    try {
      const raw = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      model3dState = {
        state: ["building", "ready", "failed"].includes(raw.state) ? raw.state : "idle",
        id: isModelId(raw.id) ? raw.id : null,
        name: raw.name ? String(raw.name).slice(0, 80) : null,
        request: raw.request ? String(raw.request).slice(0, 300) : null,
        error: raw.error ? String(raw.error).slice(0, 300) : null,
        t: Date.now(),
      };
      broadcast({ type: "model3d", ...model3dState });
      send(res, 200, { ok: true });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }
  if (req.method === "POST" && p === "/model3d/folder") {
    try {
      const raw = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      openModelFolder(isModelId(raw.id) ? raw.id : "");
      send(res, 200, { ok: true });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }
  if (req.method === "POST" && p === "/model3d/open") {
    try {
      const raw = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      const fmt = ["3mf", "stl", "glb"].includes(raw.fmt) ? raw.fmt : "3mf";
      const result = isModelId(raw.id) ? openModelFile(raw.id, fmt) : { ok: false, error: "bad id" };
      send(res, result.ok ? 200 : 404, result);
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  // Bambu Lab LAN camera (go2rtc MJPEG) for the printer HUD panel.
  if (
    (req.method === "GET" || req.method === "POST") &&
    (p === "/bambu-camera/status" || p === "/bambu-camera/start")
  ) {
    try {
      const result = await ensureBambuCamera();
      send(res, result.ok ? 200 : 503, result);
    } catch (err) {
      send(res, 500, {
        ok: false,
        error: String(err?.message || err),
      });
    }
    return;
  }

  if (req.method === "GET" && (p === "/bambu-camera" || p === "/bambu-camera/")) {
    serveStatic("/bambu-camera.html", res);
    return;
  }

  // Frameless HUD satellite panels (Instagram / X / Facebook / Chrome / Printer).
  if (req.method === "GET" && p === "/panel/list") {
    send(res, 200, {
      ok: true,
      panels: listPanelCatalog([...openPanels]),
    });
    return;
  }

  if (req.method === "POST" && p === "/panel/open") {
    try {
      const buf = await readBody(req);
      const raw = JSON.parse(buf.toString("utf8") || "{}");
      const resolved = resolvePanel(raw.id || raw.panel, raw.url || "");
      if (!resolved.ok) {
        send(res, 400, resolved);
        return;
      }
      const already = openPanels.has(resolved.id);
      // Do not await go2rtc download/start here — brain deploy uses a short
      // fetch timeout; bambu-camera.html POSTs /bambu-camera/status to warm.
      if (resolved.id === "printer") {
        void ensureBambuCamera().catch(() => {});
      }
      const spawned = spawnPanelWindow({
        id: resolved.id,
        url: resolved.url,
        title: resolved.title,
      });
      if (!spawned.ok) {
        send(res, 500, spawned);
        return;
      }
      openPanels.add(resolved.id);
      send(res, 200, {
        ok: true,
        id: resolved.id,
        title: resolved.title,
        url: resolved.url,
        already,
      });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  if (req.method === "POST" && p === "/panel/close") {
    try {
      const buf = await readBody(req);
      const raw = JSON.parse(buf.toString("utf8") || "{}");
      const closed = requestPanelClose(raw.id || raw.panel);
      if (!closed.ok) {
        send(res, 400, closed);
        return;
      }
      openPanels.delete(closed.id);
      send(res, 200, closed);
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  // Kill hub + WebView and relaunch via start-debug-dashboard.ps1 -Restart.
  if (req.method === "POST" && p === "/reboot") {
    if (rebootArmed) {
      send(res, 200, { ok: true, rebooting: true, already: true });
      return;
    }
    if (!fs.existsSync(RESTART_DASHBOARD_PS1)) {
      send(res, 500, {
        ok: false,
        error: `restart script missing: ${RESTART_DASHBOARD_PS1}`,
      });
      return;
    }
    rebootArmed = true;
    send(res, 200, { ok: true, rebooting: true });
    setTimeout(() => {
      try {
        const child = spawn(
          "powershell.exe",
          [
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            RESTART_DASHBOARD_PS1,
            "-Restart",
          ],
          {
            detached: true,
            stdio: "ignore",
            windowsHide: true,
          }
        );
        child.unref();
      } catch (err) {
        console.error("debug-hub: reboot spawn failed", err);
        rebootArmed = false;
      }
    }, 150);
    return;
  }

  if (req.method === "POST" && p === "/clear") {
    turns.clear();
    eventLog.length = 0;
    currentTurnId = null;
    broadcast({ type: "snapshot", ...snapshot() });
    send(res, 200, { ok: true });
    return;
  }

  if (req.method === "POST" && p === "/ledger/reset") {
    resetLedger();
    broadcast({ type: "ledger", ledger: ledgerSummary() });
    send(res, 200, { ok: true, ledger: ledgerSummary() });
    return;
  }

  if (req.method === "GET" && p === "/ledger") {
    send(res, 200, ledgerSummary());
    return;
  }

  if (req.method === "POST" && p === "/apps/end") {
    try {
      const buf = await readBody(req);
      const raw = JSON.parse(buf.toString("utf8") || "{}");
      const r = await endAppTask(Number(raw.pid), raw.force === true);
      send(res, r.ok ? 200 : 400, r);
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  if (req.method === "GET" && p === "/system-stats") {
    const cached = getSystemStatsCached();
    // Prefer a recent sample; refresh if hub just started or cache is empty.
    if (cached?.ok && cached.t && Date.now() - cached.t < 4000) {
      send(res, 200, cached);
      return;
    }
    const fresh = await refreshSystemStats();
    send(res, 200, fresh);
    return;
  }

  if (req.method === "GET" && p === "/elevenlabs/quota") {
    const q = await refreshElevenQuota({ force: true });
    broadcast({ type: "elevenlabsQuota", elevenlabsQuota: q });
    send(res, 200, q);
    return;
  }

  if (req.method === "POST" && p === "/amplitude") {
    try {
      const buf = await readBody(req);
      const raw = JSON.parse(buf.toString("utf8") || "{}");
      const playing =
        raw.playing !== false &&
        Array.isArray(raw.levels) &&
        raw.levels.length > 0;
      const ampId =
        raw.ampId != null && String(raw.ampId).trim()
          ? String(raw.ampId).trim()
          : null;
      // Ignore stale end from a previous clip after a newer envelope started
      // (queued speaks prep TTS while the prior sentence is still playing).
      if (
        !playing &&
        ampId &&
        talkAmplitude?.playing &&
        talkAmplitude.ampId &&
        talkAmplitude.ampId !== ampId
      ) {
        send(res, 200, { ok: true, ignored: true });
        return;
      }
      talkAmplitude = playing
        ? {
            turnId: raw.turnId || null,
            ampId,
            levels: raw.levels
              .map((v) => Math.max(0, Math.min(1, Number(v) || 0)))
              .slice(0, 800),
            hopMs: Math.max(16, Number(raw.hopMs) || 40),
            playing: true,
            startedAt: Number(raw.startedAt) || Date.now(),
            source: raw.source || null,
            t: Date.now(),
          }
        : {
            turnId: raw.turnId || null,
            ampId,
            levels: [],
            hopMs: 40,
            playing: false,
            startedAt: Date.now(),
            source: raw.source || null,
            t: Date.now(),
          };
      broadcast({ type: "amplitude", talkAmplitude });
      send(res, 200, { ok: true });
    } catch (err) {
      send(res, 400, { ok: false, error: String(err?.message || err) });
    }
    return;
  }

  if (req.method === "GET") {
    serveStatic(p, res);
    return;
  }

  send(res, 405, { error: "method not allowed" });
});

server.listen(PORT, HOST, () => {
  console.log(`Tiny Engineer debug dashboard http://${HOST}:${PORT}`);
  refreshElevenQuota({ force: true })
    .then((q) => {
      if (q?.ok) {
        console.log(
          `ElevenLabs quota ${q.character_remaining}/${q.character_limit} chars left (${q.tier || "tier?"})`
        );
      }
      broadcast({ type: "elevenlabsQuota", elevenlabsQuota: q });
    })
    .catch(() => {});
  setInterval(() => {
    refreshElevenQuota({ force: true })
      .then((q) => broadcast({ type: "elevenlabsQuota", elevenlabsQuota: q }))
      .catch(() => {});
  }, 120_000).unref?.();

  const pushSystemStats = () =>
    refreshSystemStats()
      .then((s) => {
        broadcast({ type: "systemStats", systemStats: s });
        checkMemoryAlert(s);
      })
      .catch(() => {});
  pushSystemStats();
  setInterval(pushSystemStats, 2000).unref?.();

  fetchRobotVolume()
    .then((v) => broadcast({ type: "robotVolume", robotVolume: v }))
    .catch(() => {});
  setInterval(() => {
    fetchRobotVolume()
      .then((v) => broadcast({ type: "robotVolume", robotVolume: v }))
      .catch(() => {});
  }, 15_000).unref?.();

  // Calendar-day rollover: clear today's turn strip; keep ledger days for the graph.
  setInterval(() => {
    const key = dayKey();
    if (key === lastSpendDayKey) return;
    lastSpendDayKey = key;
    pruneTurnsToToday();
    broadcast({ type: "snapshot", ...snapshot() });
    console.log(`debug-hub: new day ${key} — recent turns reset (spend history kept)`);
  }, 30_000).unref?.();
});
