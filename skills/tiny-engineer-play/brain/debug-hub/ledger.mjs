/**
 * Persistent ChatGPT / ElevenLabs spend totals (today + rolling week).
 * Stored under %APPDATA%/tiny-engineer/debug-spend.json
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const LEDGER_PATH = path.join(
  process.env.APPDATA || path.join(os.homedir(), ".tiny-engineer"),
  "tiny-engineer",
  "debug-spend.json"
);

const MAX_ENTRIES = 120;

function emptyBucket() {
  return {
    chatgpt: {
      prompt_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0,
      usd: 0,
      calls: 0,
    },
    elevenlabs: { characters: 0, character_cost: 0, usd: 0, calls: 0 },
    openai_tts: { characters: 0, calls: 0 },
  };
}

function dayKey(ms = Date.now()) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function estimateElevenUsd(el) {
  const credits =
    Number(el?.character_cost) || Number(el?.characters) || 0;
  if (Number.isFinite(Number(el?.usd))) return Number(el.usd);
  // Match speak.mjs default (Creator ≈ $0.22 / 1k credits).
  const per1k = Number(process.env.ELEVENLABS_USD_PER_1K_CREDITS) || 0.22;
  return Math.round((credits / 1000) * per1k * 1e6) / 1e6;
}

function addEleven(bucket, el) {
  if (!el || typeof el !== "object") return;
  bucket.elevenlabs.characters += Number(el.characters) || 0;
  bucket.elevenlabs.character_cost += Number(el.character_cost) || 0;
  bucket.elevenlabs.usd =
    Math.round(((Number(bucket.elevenlabs.usd) || 0) + estimateElevenUsd(el)) * 1e6) /
    1e6;
  bucket.elevenlabs.calls += 1;
}

function addOpenaiTts(bucket, o) {
  if (!o || typeof o !== "object") return;
  bucket.openai_tts.characters += Number(o.characters) || 0;
  bucket.openai_tts.calls += 1;
}

function loadRaw() {
  try {
    if (!fs.existsSync(LEDGER_PATH)) {
      return { days: {}, entries: [] };
    }
    const raw = JSON.parse(fs.readFileSync(LEDGER_PATH, "utf8"));
    return {
      days: raw.days && typeof raw.days === "object" ? raw.days : {},
      entries: Array.isArray(raw.entries) ? raw.entries : [],
    };
  } catch {
    return { days: {}, entries: [] };
  }
}

function saveRaw(data) {
  try {
    const dir = path.dirname(LEDGER_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(LEDGER_PATH, JSON.stringify(data, null, 2), "utf8");
  } catch {
    /* ignore disk errors — dashboard still works in-memory */
  }
}

function sumDays(days, keys) {
  const merged = emptyBucket();
  for (const key of keys) {
    const b = days[key];
    if (!b) continue;
    if (b.chatgpt) {
      merged.chatgpt.prompt_tokens += Number(b.chatgpt.prompt_tokens) || 0;
      merged.chatgpt.completion_tokens +=
        Number(b.chatgpt.completion_tokens) || 0;
      merged.chatgpt.total_tokens += Number(b.chatgpt.total_tokens) || 0;
      merged.chatgpt.usd += Number(b.chatgpt.usd) || 0;
      merged.chatgpt.calls += Number(b.chatgpt.calls) || 0;
    }
    if (b.elevenlabs) {
      merged.elevenlabs.characters += Number(b.elevenlabs.characters) || 0;
      merged.elevenlabs.character_cost +=
        Number(b.elevenlabs.character_cost) || 0;
      merged.elevenlabs.usd += Number(b.elevenlabs.usd) || 0;
      merged.elevenlabs.calls += Number(b.elevenlabs.calls) || 0;
    }
    if (b.openai_tts) {
      merged.openai_tts.characters += Number(b.openai_tts.characters) || 0;
      merged.openai_tts.calls += Number(b.openai_tts.calls) || 0;
    }
  }
  merged.chatgpt.usd = Math.round(merged.chatgpt.usd * 1e6) / 1e6;
  merged.elevenlabs.usd = Math.round(merged.elevenlabs.usd * 1e6) / 1e6;
  return merged;
}

function weekKeys(fromMs = Date.now()) {
  const keys = [];
  const start = new Date(fromMs);
  start.setHours(12, 0, 0, 0);
  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() - i);
    keys.push(dayKey(d.getTime()));
  }
  return keys;
}

/** @type {{ days: Record<string, any>, entries: any[] }} */
let state = loadRaw();

export function recordSpend({ t = Date.now(), source = "jarvis", turnId = "", detail = {} } = {}) {
  const has =
    detail.chatgpt || detail.elevenlabs || detail.openai_tts;
  if (!has) return summary();

  const key = dayKey(t);
  if (!state.days[key]) state.days[key] = emptyBucket();
  const bucket = state.days[key];

  if (detail.chatgpt) {
    bucket.chatgpt.prompt_tokens += Number(detail.chatgpt.prompt_tokens) || 0;
    bucket.chatgpt.completion_tokens +=
      Number(detail.chatgpt.completion_tokens) || 0;
    bucket.chatgpt.total_tokens += Number(detail.chatgpt.total_tokens) || 0;
    bucket.chatgpt.usd += Number(detail.chatgpt.usd) || 0;
    bucket.chatgpt.usd = Math.round(bucket.chatgpt.usd * 1e6) / 1e6;
    bucket.chatgpt.calls += 1;
  }
  if (detail.elevenlabs) addEleven(bucket, detail.elevenlabs);
  if (detail.openai_tts) addOpenaiTts(bucket, detail.openai_tts);

  state.entries.push({
    t,
    source: String(source || "jarvis"),
    turnId: String(turnId || ""),
    chatgpt: detail.chatgpt || null,
    elevenlabs: detail.elevenlabs || null,
    openai_tts: detail.openai_tts || null,
  });
  while (state.entries.length > MAX_ENTRIES) state.entries.shift();

  // Prune days older than ~60 days
  const keep = new Set(weekKeys(t));
  for (let i = 0; i < 60; i++) {
    const d = new Date(t);
    d.setDate(d.getDate() - i);
    keep.add(dayKey(d.getTime()));
  }
  for (const k of Object.keys(state.days)) {
    if (!keep.has(k)) delete state.days[k];
  }

  saveRaw(state);
  return summary(t);
}

export function summary(now = Date.now()) {
  const todayKey = dayKey(now);
  const today = state.days[todayKey]
    ? structuredClone(state.days[todayKey])
    : emptyBucket();
  const week = sumDays(state.days, weekKeys(now));
  return {
    path: LEDGER_PATH,
    todayKey,
    today,
    week,
    entries: state.entries.slice(-40).reverse(),
  };
}

export function resetLedger() {
  state = { days: {}, entries: [] };
  saveRaw(state);
  return summary();
}
