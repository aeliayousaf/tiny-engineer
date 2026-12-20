/**
 * Jarvis conversational session after wake / PTT.
 * Keeps the mic open for follow-ups (~45s idle) until hard-stop, timeout, or turn cap.
 * Flag: %APPDATA%\tiny-engineer\conversation-session.json
 */
import fs from "node:fs";
import path from "node:path";

const DATA_DIR = path.join(process.env.APPDATA || "", "tiny-engineer");
const SESSION_FILE = path.join(DATA_DIR, "conversation-session.json");
/** Legacy one-shot question flag — cleared when ending a session. */
const AWAIT_REPLY_FILE = path.join(DATA_DIR, "await-reply.json");
/** One-shot: brain hard-stop so global-ptt skips follow-up listen. */
const STOP_FLAG_FILE = path.join(DATA_DIR, "session-stop.json");

const DEFAULT_IDLE_MS = 45_000;
const DEFAULT_MAX_TURNS = 12;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function idleMs() {
  const n = Number(process.env.TINY_ENGINEER_SESSION_IDLE_MS || DEFAULT_IDLE_MS);
  return Number.isFinite(n) && n >= 5_000 ? n : DEFAULT_IDLE_MS;
}

function maxTurns() {
  const n = Number(process.env.TINY_ENGINEER_SESSION_MAX_TURNS || DEFAULT_MAX_TURNS);
  return Number.isFinite(n) && n >= 1 ? Math.min(40, Math.floor(n)) : DEFAULT_MAX_TURNS;
}

function readSession() {
  if (!fs.existsSync(SESSION_FILE)) return null;
  try {
    return JSON.parse(fs.readFileSync(SESSION_FILE, "utf8"));
  } catch {
    return null;
  }
}

function writeSession(payload) {
  ensureDataDir();
  fs.writeFileSync(SESSION_FILE, JSON.stringify(payload), "utf8");
}

function unlinkQuiet(file) {
  try {
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch {
    /* ignore */
  }
}

const HARD_STOP_LEAD =
  /^(?:(?:hey\s+)?(?:jarvis|jarviis|jarvii)|okay|ok|alright|all\s+right|right|so|well|now|please|just|thanks|thank\s+you)[\s,.:;!?]+/i;
const HARD_STOP_TAIL =
  /[\s,.:;!?]+(?:now|please|then|thanks|thank\s+you|jarvis|jarviis|jarvii)$/i;

/** Normalize STT fluff so "Alright. Hey Jarvis, please stand down now." still counts. */
function normalizeHardStopText(text) {
  let t = String(text || "")
    .trim()
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[.!?]+$/g, "")
    .trim();
  for (let prev = ""; prev !== t; ) {
    prev = t;
    t = t.replace(HARD_STOP_LEAD, "").replace(HARD_STOP_TAIL, "").trim();
    t = t.replace(/[.!?]+$/g, "").trim();
  }
  return t;
}

/**
 * Hard stop — end conversational session. Allows light STT fluff
 * ("please stand down") but not "say goodbye to them".
 */
export function looksLikeHardStop(text) {
  const t = normalizeHardStopText(text);
  if (!t) return false;
  return /^(stand?[\s-]*down|go\s+to\s+sleep|stop\s+listen(?:ing)?|that'?s\s+all|good\s*bye(\s+(jarvis|jarviis|jarvii))?|goodbye(\s+(jarvis|jarviis|jarvii))?)$/i.test(
    t
  );
}

/** Short spoken ack for a hard-stop phrase. */
export function hardStopAck(_text) {
  return "Okay.";
}

export function endSession() {
  unlinkQuiet(SESSION_FILE);
  unlinkQuiet(AWAIT_REPLY_FILE);
}

/** Signal PTT that the session must not re-open after this turn. */
export function markSessionStopped() {
  ensureDataDir();
  try {
    fs.writeFileSync(
      STOP_FLAG_FILE,
      JSON.stringify({ stop: true, t: Date.now() }),
      "utf8"
    );
  } catch {
    /* ignore */
  }
  endSession();
}

/**
 * True if a conversational follow-up listen should open (no second wake).
 * Does not clear the session.
 */
export function sessionShouldListen() {
  const s = readSession();
  if (!s) return false;
  const until = Number(s.activeUntil) || 0;
  const turns = Number(s.turns) || 0;
  if (until <= Date.now()) {
    endSession();
    return false;
  }
  if (turns >= maxTurns()) {
    endSession();
    return false;
  }
  return true;
}

/**
 * After a successful Jarvis reply: open or refresh the idle window and bump turn count.
 * @returns {{ ok: boolean, turns?: number, activeUntil?: number, ended?: boolean }}
 */
export function openOrRefreshSession() {
  const idle = idleMs();
  const max = maxTurns();
  const now = Date.now();
  const prev = readSession();
  const stillActive = prev && Number(prev.activeUntil) > now;
  let turns = stillActive ? Number(prev.turns) || 0 : 0;
  turns += 1;
  if (turns > max) {
    endSession();
    return { ok: false, ended: true, turns };
  }
  const payload = {
    activeUntil: now + idle,
    turns,
    t: now,
    idleMs: idle,
    maxTurns: max,
  };
  writeSession(payload);
  unlinkQuiet(AWAIT_REPLY_FILE);
  return { ok: true, ...payload };
}

/** @deprecated Prefer openOrRefreshSession — kept for old imports. */
export function replyLooksLikeQuestion(text) {
  return /\?\s*$/.test(String(text || "").trim());
}

/** @deprecated */
export function setAwaitReplyListen() {
  return openOrRefreshSession();
}

/** @deprecated */
export function clearAwaitReplyListen() {
  endSession();
}

/** @deprecated Use sessionShouldListen — one-shot consume no longer used. */
export function consumeAwaitReplyListen() {
  return sessionShouldListen();
}

/**
 * After TTS from the chat brain: keep the session open for follow-ups
 * (every reply, not only questions). Hard-stop clears via endSession elsewhere.
 */
export function syncAwaitReplyFromSpoken(_text) {
  openOrRefreshSession();
}
