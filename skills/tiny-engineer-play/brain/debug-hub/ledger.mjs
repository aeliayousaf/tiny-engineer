/**
 * Persistent ChatGPT / Gemini Live / TTS spend totals (today + rolling week).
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

const MAX_ENTRIES = 400;
const KEEP_DAYS = 90;

function emptyTokens() {
  return { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0, usd: 0, calls: 0 };
}

/** Token-billed brains (ChatGPT, Gemini Live) share one shape. */
const TOKEN_KEYS = ["chatgpt", "gemini"];

function emptyBucket() {
  return {
    chatgpt: emptyTokens(),
    gemini: emptyTokens(),
    elevenlabs: { characters: 0, character_cost: 0, usd: 0, calls: 0 },
    openai_tts: { characters: 0, usd: 0, calls: 0 },
    fish_tts: { characters: 0, usd: 0, calls: 0 },
    deepgram_tts: { characters: 0, usd: 0, calls: 0 },
    deepgram_stt: { duration_sec: 0, usd: 0, calls: 0 },
  };
}

export function dayKey(ms = Date.now()) {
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

function addTokens(dst, src) {
  dst.prompt_tokens += Number(src.prompt_tokens) || 0;
  dst.completion_tokens += Number(src.completion_tokens) || 0;
  dst.total_tokens += Number(src.total_tokens) || 0;
  dst.usd = Math.round(((Number(dst.usd) || 0) + (Number(src.usd) || 0)) * 1e6) / 1e6;
  dst.calls += 1;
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

/** Rough OpenAI TTS list price; matches speak.mjs defaults. */
export function estimateOpenAiTtsUsd(o) {
  if (!o || typeof o !== "object") return 0;
  if (Number.isFinite(Number(o.usd)) && Number(o.usd) > 0) return Number(o.usd);
  const chars = Number(o.characters) || 0;
  const per1m = /hd/i.test(String(o.model || ""))
    ? Number(process.env.OPENAI_TTS_HD_USD_PER_1M) || 30
    : Number(process.env.OPENAI_TTS_USD_PER_1M) || 15;
  return Math.round((chars / 1e6) * per1m * 1e6) / 1e6;
}

function addOpenaiTts(bucket, o) {
  if (!o || typeof o !== "object") return;
  bucket.openai_tts.characters += Number(o.characters) || 0;
  bucket.openai_tts.usd =
    Math.round(
      ((Number(bucket.openai_tts.usd) || 0) + estimateOpenAiTtsUsd(o)) * 1e6
    ) / 1e6;
  bucket.openai_tts.calls += 1;
}

/** Rough Fish Audio list price; matches speak.mjs FISH_TTS_USD_PER_1K. */
export function estimateFishTtsUsd(o) {
  if (!o || typeof o !== "object") return 0;
  if (Number.isFinite(Number(o.usd)) && Number(o.usd) > 0) return Number(o.usd);
  const chars = Number(o.characters) || 0;
  const per1k = Number(process.env.FISH_TTS_USD_PER_1K) || 0.015;
  return Math.round((chars / 1000) * per1k * 1e6) / 1e6;
}

function addFishTts(bucket, o) {
  if (!o || typeof o !== "object") return;
  if (!bucket.fish_tts) {
    bucket.fish_tts = { characters: 0, usd: 0, calls: 0 };
  }
  bucket.fish_tts.characters += Number(o.characters) || 0;
  bucket.fish_tts.usd =
    Math.round(
      ((Number(bucket.fish_tts.usd) || 0) + estimateFishTtsUsd(o)) * 1e6
    ) / 1e6;
  bucket.fish_tts.calls += 1;
}

/** Rough Deepgram Aura list price; matches speak.mjs DEEPGRAM_TTS_USD_PER_1K. */
export function estimateDeepgramTtsUsd(o) {
  if (!o || typeof o !== "object") return 0;
  if (Number.isFinite(Number(o.usd)) && Number(o.usd) > 0) return Number(o.usd);
  const chars = Number(o.characters) || 0;
  const per1k = Number(process.env.DEEPGRAM_TTS_USD_PER_1K) || 0.015;
  return Math.round((chars / 1000) * per1k * 1e6) / 1e6;
}

function addDeepgramTts(bucket, o) {
  if (!o || typeof o !== "object") return;
  bucket.deepgram_tts.characters += Number(o.characters) || 0;
  bucket.deepgram_tts.usd =
    Math.round(
      ((Number(bucket.deepgram_tts.usd) || 0) + estimateDeepgramTtsUsd(o)) * 1e6
    ) / 1e6;
  bucket.deepgram_tts.calls += 1;
}

/** Rough Deepgram nova list price; override via DEEPGRAM_STT_USD_PER_MIN. */
export function estimateDeepgramSttUsd(o) {
  if (!o || typeof o !== "object") return 0;
  if (Number.isFinite(Number(o.usd)) && Number(o.usd) > 0) return Number(o.usd);
  const sec = Number(o.duration_sec) || 0;
  const perMin = Number(process.env.DEEPGRAM_STT_USD_PER_MIN) || 0.0077;
  return Math.round((sec / 60) * perMin * 1e6) / 1e6;
}

function addDeepgramStt(bucket, o) {
  if (!o || typeof o !== "object") return;
  if (!bucket.deepgram_stt) {
    bucket.deepgram_stt = { duration_sec: 0, usd: 0, calls: 0 };
  }
  bucket.deepgram_stt.duration_sec =
    Math.round(
      ((Number(bucket.deepgram_stt.duration_sec) || 0) +
        (Number(o.duration_sec) || 0)) *
        1000
    ) / 1000;
  bucket.deepgram_stt.usd =
    Math.round(
      ((Number(bucket.deepgram_stt.usd) || 0) + estimateDeepgramSttUsd(o)) * 1e6
    ) / 1e6;
  bucket.deepgram_stt.calls += 1;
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
    for (const k of TOKEN_KEYS) {
      if (!b[k]) continue;
      merged[k].prompt_tokens += Number(b[k].prompt_tokens) || 0;
      merged[k].completion_tokens += Number(b[k].completion_tokens) || 0;
      merged[k].total_tokens += Number(b[k].total_tokens) || 0;
      merged[k].usd += Number(b[k].usd) || 0;
      merged[k].calls += Number(b[k].calls) || 0;
    }
    if (b.elevenlabs) {
      const el = normalizeBucket(b).elevenlabs;
      merged.elevenlabs.characters += el.characters;
      merged.elevenlabs.character_cost += el.character_cost;
      merged.elevenlabs.usd += el.usd;
      merged.elevenlabs.calls += el.calls;
    }
    if (b.openai_tts) {
      const o = normalizeBucket(b).openai_tts;
      merged.openai_tts.characters += o.characters;
      merged.openai_tts.usd += o.usd;
      merged.openai_tts.calls += o.calls;
    }
    if (b.fish_tts) {
      const f = normalizeBucket(b).fish_tts;
      merged.fish_tts.characters += f.characters;
      merged.fish_tts.usd += f.usd;
      merged.fish_tts.calls += f.calls;
    }
    if (b.deepgram_tts) {
      const d = normalizeBucket(b).deepgram_tts;
      merged.deepgram_tts.characters += d.characters;
      merged.deepgram_tts.usd += d.usd;
      merged.deepgram_tts.calls += d.calls;
    }
    if (b.deepgram_stt) {
      const d = normalizeBucket(b).deepgram_stt;
      merged.deepgram_stt.duration_sec += d.duration_sec;
      merged.deepgram_stt.usd += d.usd;
      merged.deepgram_stt.calls += d.calls;
    }
  }
  for (const k of TOKEN_KEYS) merged[k].usd = Math.round(merged[k].usd * 1e6) / 1e6;
  merged.elevenlabs.usd = Math.round(merged.elevenlabs.usd * 1e6) / 1e6;
  merged.openai_tts.usd = Math.round(merged.openai_tts.usd * 1e6) / 1e6;
  merged.fish_tts.usd = Math.round(merged.fish_tts.usd * 1e6) / 1e6;
  merged.deepgram_tts.usd = Math.round(merged.deepgram_tts.usd * 1e6) / 1e6;
  merged.deepgram_stt.duration_sec =
    Math.round(merged.deepgram_stt.duration_sec * 1000) / 1000;
  merged.deepgram_stt.usd = Math.round(merged.deepgram_stt.usd * 1e6) / 1e6;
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

/**
 * Gemini Live turns were first booked under "chatgpt" (turn ids live-*).
 * Move them to the "gemini" bucket once.
 */
function migrateLiveSpend(data) {
  let moved = false;
  for (const e of data.entries) {
    if (!e?.chatgpt || e.gemini || !/^live-/.test(String(e.turnId || ""))) continue;
    const key = dayKey(Number(e.t) || Date.now());
    const day = normalizeBucket(data.days[key]);
    const src = e.chatgpt;
    for (const f of ["prompt_tokens", "completion_tokens", "total_tokens"]) {
      day.chatgpt[f] = Math.max(0, day.chatgpt[f] - (Number(src[f]) || 0));
    }
    day.chatgpt.usd = Math.max(0, Math.round((day.chatgpt.usd - (Number(src.usd) || 0)) * 1e6) / 1e6);
    day.chatgpt.calls = Math.max(0, day.chatgpt.calls - 1);
    addTokens(day.gemini, src);
    data.days[key] = day;
    e.gemini = src;
    e.chatgpt = null;
    moved = true;
  }
  if (moved) saveRaw(data);
  return data;
}

/** @type {{ days: Record<string, any>, entries: any[] }} */
let state = migrateLiveSpend(loadRaw());

export function recordSpend({ t = Date.now(), source = "jarvis", turnId = "", detail = {} } = {}) {
  const has =
    detail.chatgpt ||
    detail.gemini ||
    detail.elevenlabs ||
    detail.openai_tts ||
    detail.fish_tts ||
    detail.deepgram_tts ||
    detail.deepgram_stt;
  if (!has) return summary();

  const key = dayKey(t);
  // Normalize so older ledger days gain new fields (e.g. deepgram_stt).
  const bucket = normalizeBucket(state.days[key]);
  state.days[key] = bucket;

  for (const k of TOKEN_KEYS) {
    if (detail[k]) addTokens(bucket[k], detail[k]);
  }
  if (detail.elevenlabs) addEleven(bucket, detail.elevenlabs);
  if (detail.openai_tts) addOpenaiTts(bucket, detail.openai_tts);
  if (detail.fish_tts) addFishTts(bucket, detail.fish_tts);
  if (detail.deepgram_tts) addDeepgramTts(bucket, detail.deepgram_tts);
  if (detail.deepgram_stt) addDeepgramStt(bucket, detail.deepgram_stt);

  state.entries.push({
    t,
    source: String(source || "jarvis"),
    turnId: String(turnId || ""),
    chatgpt: detail.chatgpt || null,
    gemini: detail.gemini || null,
    elevenlabs: detail.elevenlabs || null,
    openai_tts: detail.openai_tts || null,
    fish_tts: detail.fish_tts || null,
    deepgram_tts: detail.deepgram_tts || null,
    deepgram_stt: detail.deepgram_stt || null,
  });
  while (state.entries.length > MAX_ENTRIES) state.entries.shift();

  // Prune days older than KEEP_DAYS (history kept for spend graph).
  const keep = new Set();
  for (let i = 0; i < KEEP_DAYS; i++) {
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

function normalizeBucket(raw) {
  const b = emptyBucket();
  if (!raw || typeof raw !== "object") return b;
  for (const k of TOKEN_KEYS) {
    if (!raw[k]) continue;
    b[k].prompt_tokens = Number(raw[k].prompt_tokens) || 0;
    b[k].completion_tokens = Number(raw[k].completion_tokens) || 0;
    b[k].total_tokens = Number(raw[k].total_tokens) || 0;
    b[k].usd = Number(raw[k].usd) || 0;
    b[k].calls = Number(raw[k].calls) || 0;
  }
  if (raw.elevenlabs) {
    b.elevenlabs.characters = Number(raw.elevenlabs.characters) || 0;
    b.elevenlabs.character_cost = Number(raw.elevenlabs.character_cost) || 0;
    b.elevenlabs.calls = Number(raw.elevenlabs.calls) || 0;
    const stored = Number(raw.elevenlabs.usd);
    b.elevenlabs.usd = Number.isFinite(stored) && stored > 0
      ? stored
      : estimateElevenUsd(raw.elevenlabs);
  }
  if (raw.openai_tts) {
    b.openai_tts.characters = Number(raw.openai_tts.characters) || 0;
    b.openai_tts.calls = Number(raw.openai_tts.calls) || 0;
    const stored = Number(raw.openai_tts.usd);
    b.openai_tts.usd =
      Number.isFinite(stored) && stored > 0
        ? stored
        : estimateOpenAiTtsUsd(b.openai_tts);
  }
  if (raw.fish_tts) {
    b.fish_tts.characters = Number(raw.fish_tts.characters) || 0;
    b.fish_tts.calls = Number(raw.fish_tts.calls) || 0;
    const stored = Number(raw.fish_tts.usd);
    b.fish_tts.usd =
      Number.isFinite(stored) && stored > 0
        ? stored
        : estimateFishTtsUsd(b.fish_tts);
  }
  if (raw.deepgram_tts) {
    b.deepgram_tts.characters = Number(raw.deepgram_tts.characters) || 0;
    b.deepgram_tts.calls = Number(raw.deepgram_tts.calls) || 0;
    const stored = Number(raw.deepgram_tts.usd);
    b.deepgram_tts.usd =
      Number.isFinite(stored) && stored > 0
        ? stored
        : estimateDeepgramTtsUsd(b.deepgram_tts);
  }
  if (raw.deepgram_stt) {
    b.deepgram_stt.duration_sec = Number(raw.deepgram_stt.duration_sec) || 0;
    b.deepgram_stt.calls = Number(raw.deepgram_stt.calls) || 0;
    const stored = Number(raw.deepgram_stt.usd);
    b.deepgram_stt.usd =
      Number.isFinite(stored) && stored > 0
        ? stored
        : estimateDeepgramSttUsd(b.deepgram_stt);
  }
  return b;
}

function bucketTotalUsd(bucket) {
  const b = normalizeBucket(bucket);
  return Math.round(
    (b.chatgpt.usd +
      b.gemini.usd +
      b.elevenlabs.usd +
      b.openai_tts.usd +
      b.fish_tts.usd +
      b.deepgram_tts.usd +
      b.deepgram_stt.usd) *
      1e6
  ) / 1e6;
}

/** Oldest → newest daily spend series for graphing (includes $0 days). */
export function daySeries(days = 30, now = Date.now()) {
  const n = Math.max(1, Math.min(KEEP_DAYS, Number(days) || 30));
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - i);
    const key = dayKey(d.getTime());
    const bucket = normalizeBucket(state.days[key]);
    out.push({
      day: key,
      label: `${d.getMonth() + 1}/${d.getDate()}`,
      chatgptUsd: bucket.chatgpt.usd,
      geminiUsd: bucket.gemini.usd,
      elevenUsd: bucket.elevenlabs.usd,
      openaiTtsUsd: bucket.openai_tts.usd,
      fishTtsUsd: bucket.fish_tts.usd,
      deepgramTtsUsd: bucket.deepgram_tts.usd,
      deepgramSttUsd: bucket.deepgram_stt.usd,
      totalUsd: bucketTotalUsd(bucket),
      chatgptTokens: bucket.chatgpt.total_tokens,
      geminiTokens: bucket.gemini.total_tokens,
      elevenCredits: bucket.elevenlabs.character_cost,
      calls:
        (bucket.chatgpt.calls || 0) +
        (bucket.gemini.calls || 0) +
        (bucket.elevenlabs.calls || 0) +
        (bucket.openai_tts.calls || 0) +
        (bucket.fish_tts.calls || 0) +
        (bucket.deepgram_tts.calls || 0) +
        (bucket.deepgram_stt.calls || 0),
    });
  }
  return out;
}

export function summary(now = Date.now()) {
  const todayKey = dayKey(now);
  const today = normalizeBucket(state.days[todayKey]);
  const week = sumDays(state.days, weekKeys(now));
  // Backfill EL usd on week merge when old days lack usd.
  if (!week.elevenlabs.usd && week.elevenlabs.character_cost) {
    week.elevenlabs.usd = estimateElevenUsd(week.elevenlabs);
  }
  return {
    path: LEDGER_PATH,
    todayKey,
    today,
    week,
    todayUsd: bucketTotalUsd(today),
    history: daySeries(30, now),
    entries: state.entries.slice(-80).reverse(),
  };
}

export function resetLedger() {
  state = { days: {}, entries: [] };
  saveRaw(state);
  return summary();
}
