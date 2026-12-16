/**
 * After Jarvis asks a spoken question, global-ptt leaves the mic open for the
 * reply (no second "Hey Jarvis"). Flag file is one-shot and short-lived.
 */
import fs from "node:fs";
import path from "node:path";

const DATA_DIR = path.join(process.env.APPDATA || "", "tiny-engineer");
const FLAG_FILE = path.join(DATA_DIR, "await-reply.json");
/** Ignore stale flags (e.g. PTT restarted mid-turn). */
const MAX_AGE_MS = 90_000;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

export function replyLooksLikeQuestion(text) {
  return /\?\s*$/.test(String(text || "").trim());
}

export function setAwaitReplyListen() {
  ensureDataDir();
  const payload = { listen: true, t: Date.now() };
  fs.writeFileSync(FLAG_FILE, JSON.stringify(payload), "utf8");
  return payload;
}

export function clearAwaitReplyListen() {
  try {
    if (fs.existsSync(FLAG_FILE)) fs.unlinkSync(FLAG_FILE);
  } catch {
    /* ignore */
  }
}

/** True once if a follow-up listen was requested; clears the flag. */
export function consumeAwaitReplyListen() {
  if (!fs.existsSync(FLAG_FILE)) return false;
  try {
    const raw = JSON.parse(fs.readFileSync(FLAG_FILE, "utf8"));
    const listen = raw?.listen === true || raw?.listen === 1 || raw?.listen === "true";
    const t = Number(raw?.t) || 0;
    const fresh = t > 0 && Date.now() - t < MAX_AGE_MS;
    try {
      fs.unlinkSync(FLAG_FILE);
    } catch {
      /* ignore */
    }
    return !!(listen && fresh);
  } catch {
    try {
      fs.unlinkSync(FLAG_FILE);
    } catch {
      /* ignore */
    }
    return false;
  }
}

/** Arm or clear based on whether the spoken line ends with a question. */
export function syncAwaitReplyFromSpoken(text) {
  if (replyLooksLikeQuestion(text)) setAwaitReplyListen();
  else clearAwaitReplyListen();
}
