#!/usr/bin/env node
/**
 * STT for Tiny Engineer see-chat / see-ui / global-ptt.
 * Prefers Deepgram nova-3 when STT_PROVIDER=deepgram (or auto + key);
 * falls back to OpenAI gpt-4o-mini-transcribe / whisper.
 *
 * Writes spend sidecar to %TEMP%\te-last-stt-spend.json for the dashboard.
 *
 * Usage: node transcribe.mjs <wav-or-mp3-path>
 * Prints transcript on stdout.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ENV_FILE = path.join(process.env.APPDATA || "", "tiny-engineer", "env");
const SPEND_SIDECAR = path.join(os.tmpdir(), "te-last-stt-spend.json");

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

function openaiKey() {
  return env("OPENAI_API_KEY", "");
}

function deepgramKey() {
  return env("DEEPGRAM_API_KEY", "").trim();
}

function openaiModel() {
  // gpt-4o-mini-transcribe is usually snappier than whisper-1 for short desk clips.
  return env("OPENAI_TRANSCRIBE_MODEL", "gpt-4o-mini-transcribe");
}

function deepgramModel() {
  return env("DEEPGRAM_STT_MODEL", "nova-3").trim() || "nova-3";
}

/** @returns {"deepgram"|"openai"} */
function preferSttProvider() {
  const forced = env("STT_PROVIDER", "auto").trim().toLowerCase();
  if (forced === "openai" || forced === "whisper") return "openai";
  if (forced === "deepgram" || forced === "dg" || forced === "nova") {
    return "deepgram";
  }
  return deepgramKey() ? "deepgram" : "openai";
}

function mimeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".mp3") return "audio/mpeg";
  if (ext === ".m4a") return "audio/mp4";
  if (ext === ".webm") return "audio/webm";
  if (ext === ".ogg") return "audio/ogg";
  return "audio/wav";
}

/** Estimate seconds from a PCM WAV header; 0 if unknown. */
function wavDurationSec(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44) return 0;
  if (buf.toString("ascii", 0, 4) !== "RIFF") return 0;
  const channels = buf.readUInt16LE(22);
  const rate = buf.readUInt32LE(24);
  const bits = buf.readUInt16LE(34);
  if (!channels || !rate || !bits) return 0;
  const bytesPerSec = rate * channels * (bits / 8);
  if (bytesPerSec <= 0) return 0;
  // Prefer data chunk size when present.
  let dataSize = 0;
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === "data") {
      dataSize = size;
      break;
    }
    offset += 8 + size + (size % 2);
  }
  if (!dataSize) dataSize = Math.max(0, buf.length - 44);
  return dataSize / bytesPerSec;
}

function estimateDeepgramSttUsd(durationSec) {
  const sec = Math.max(0, Number(durationSec) || 0);
  const perMin = Number(env("DEEPGRAM_STT_USD_PER_MIN", "0.0077")) || 0.0077;
  return Math.round((sec / 60) * perMin * 1e6) / 1e6;
}

function writeSpendSidecar(spend) {
  try {
    fs.writeFileSync(SPEND_SIDECAR, JSON.stringify(spend || {}, null, 0), "utf8");
  } catch {
    /* ignore */
  }
}

function cleanTranscript(text, bufLen) {
  let out = String(text || "").trim();
  // Drop common empty-audio hallucinations from Whisper / STT.
  const halluc =
    /^(bye([ .!,]*bye)?[.!]?|thank you([ .!,]*for watching)?[.!]?|thanks([ .!,]*for watching)?[.!]?|thanks for watching[.!]?|you[.!]?|the end[.!]?|subtitle(s)?([ .!,]*by.*)?[.!]?|peace[.!]?|[.…]|uh+|hm+)$/i;
  if (halluc.test(out.replace(/\s+/g, " ").trim())) out = "";
  if (!out) {
    throw new Error(
      `empty transcript (${bufLen} bytes). Speak longer into the mic, or set TINY_ENGINEER_AUDIO_DEVICE to your headset.`
    );
  }
  return out;
}

async function transcribeOpenAI(filePath, buf) {
  const key = openaiKey();
  if (!key) throw new Error("OPENAI_API_KEY missing");

  const name = path.basename(filePath);
  const type = mimeFor(filePath);
  const form = new FormData();
  const file =
    typeof File !== "undefined"
      ? new File([buf], name, { type })
      : new Blob([buf], { type });
  form.append("file", file, name);
  const sttModel = openaiModel();
  form.append("model", sttModel);
  form.append("language", "en");
  // Do NOT default to "Jarvis…" — on truncated/broken WAVs Whisper echoes the
  // prompt as the whole transcript, which then strips to empty after wake.
  const prompt = env("OPENAI_TRANSCRIBE_PROMPT", "").trim();
  if (prompt) form.append("prompt", prompt);
  if (sttModel === "whisper-1") form.append("temperature", "0");

  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: form,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body?.error?.message || res.statusText || `HTTP ${res.status}`;
    throw new Error(`transcribe error: ${msg}`);
  }
  const text = cleanTranscript(body.text, buf.length);
  const duration_sec = Math.round(wavDurationSec(buf) * 1000) / 1000;
  return {
    text,
    provider: "openai",
    openai_stt: {
      model: sttModel,
      duration_sec,
      bytes: buf.length,
    },
  };
}

async function transcribeDeepgram(filePath, buf) {
  const key = deepgramKey();
  if (!key) throw new Error("DEEPGRAM_API_KEY missing");

  const model = deepgramModel();
  const url = new URL("https://api.deepgram.com/v1/listen");
  url.searchParams.set("model", model);
  url.searchParams.set("smart_format", "true");
  url.searchParams.set("language", "en");
  url.searchParams.set("punctuate", "true");

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Token ${key}`,
      "Content-Type": mimeFor(filePath),
    },
    body: buf,
    signal: AbortSignal.timeout(45000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      body?.err_msg ||
      body?.error ||
      body?.message ||
      res.statusText ||
      `HTTP ${res.status}`;
    throw new Error(`Deepgram STT error: ${msg}`);
  }
  const alt = body?.results?.channels?.[0]?.alternatives?.[0];
  const text = cleanTranscript(alt?.transcript || "", buf.length);
  const apiDur = Number(body?.metadata?.duration);
  const duration_sec =
    Number.isFinite(apiDur) && apiDur > 0
      ? Math.round(apiDur * 1000) / 1000
      : Math.round(wavDurationSec(buf) * 1000) / 1000;
  const usd = estimateDeepgramSttUsd(duration_sec);
  return {
    text,
    provider: "deepgram",
    deepgram_stt: {
      model,
      duration_sec,
      usd,
      bytes: buf.length,
    },
  };
}

/**
 * @returns {Promise<{ text: string, provider: string, deepgram_stt?: object, openai_stt?: object }>}
 */
export async function transcribeFileDetailed(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`file not found: ${filePath}`);
  }

  const buf = fs.readFileSync(filePath);
  if (buf.length < 800) {
    throw new Error(
      `audio file too small (${buf.length} bytes) — likely silence or truncated`
    );
  }

  const prefer = preferSttProvider();
  let result;
  if (prefer === "deepgram") {
    try {
      result = await transcribeDeepgram(filePath, buf);
    } catch (err) {
      const msg = String(err?.message || err);
      console.error(`Deepgram STT failed, falling back to OpenAI: ${msg}`);
      result = await transcribeOpenAI(filePath, buf);
    }
  } else {
    result = await transcribeOpenAI(filePath, buf);
  }

  const spend = {};
  if (result.deepgram_stt) spend.deepgram_stt = result.deepgram_stt;
  if (result.openai_stt) spend.openai_stt = result.openai_stt;
  writeSpendSidecar(spend);
  return result;
}

/** @returns {Promise<string>} transcript only (backward compatible). */
export async function transcribeFile(filePath) {
  const result = await transcribeFileDetailed(filePath);
  return result.text;
}

export function lastSttSpendPath() {
  return SPEND_SIDECAR;
}

async function main() {
  const filePath = process.argv[2];
  if (!filePath || filePath === "-h" || filePath === "--help") {
    console.error("Usage: node transcribe.mjs <audio-file>");
    process.exit(1);
  }
  try {
    const result = await transcribeFileDetailed(filePath);
    process.stdout.write(result.text + "\n");
  } catch (err) {
    writeSpendSidecar({});
    console.error(String(err?.message || err));
    process.exit(1);
  }
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main();
}
