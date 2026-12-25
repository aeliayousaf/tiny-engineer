#!/usr/bin/env node
/**
 * Fast in-process TTS → robot /play (no PowerShell spawn).
 * Voice: ElevenLabs, Fish Audio, or OpenAI Fable (TTS_PROVIDER). Deepgram is STT-only.
 *
 * Concurrent speaks share a cross-process lock and retry on robot "busy"
 * so overlapping /play does not chop the clip.
 *
 * Usage: node speak.mjs "Hello Boss" [talking]
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  emitDebugEvent,
  emitDebugEventReliable,
  emitTalkAmplitude,
  emitTalkAmplitudeEnd,
  emitVoiceLink,
  debugTurnId,
  debugSource,
} from "./debug-emit.mjs";
import { isQuietMode } from "./talk-mode.mjs";
import {
  audioTransport,
  playWavSerial,
  serialAudioWanted,
  SerialUnavailableError,
} from "./serial/robot-serial.mjs";

/**
 * /play wall time includes upload + robot prime before audible PCM. The
 * dashboard wave used to start at emit and end after envDurMs, so it led the
 * speaker by ~(playWallMs - playedMs) — worse on long Cursor clips.
 * EMA of that lead-in delays the next envelope clock (persisted — Cursor
 * hooks spawn a fresh node per speak).
 */
const PLAY_LEAD_FILE = path.join(
  process.env.APPDATA || os.tmpdir(),
  "tiny-engineer",
  "play-lead-in.json"
);
function loadPlayLeadInMs() {
  try {
    const raw = JSON.parse(fs.readFileSync(PLAY_LEAD_FILE, "utf8"));
    const n = Number(raw?.ms);
    if (Number.isFinite(n) && n >= 0 && n <= 2500) return n;
  } catch {
    /* ignore */
  }
  return 500;
}
function savePlayLeadInMs(ms) {
  try {
    fs.mkdirSync(path.dirname(PLAY_LEAD_FILE), { recursive: true });
    fs.writeFileSync(
      PLAY_LEAD_FILE,
      JSON.stringify({ ms: Math.round(ms), t: Date.now() }),
      "utf8"
    );
  } catch {
    /* ignore */
  }
}
let playLeadInMs = loadPlayLeadInMs();

/** PCM s16le mono WAV → normalized RMS envelope (0..1) at hopMs steps. */
function wavTalkEnvelope(wavBuf, hopMs = 40) {
  if (!Buffer.isBuffer(wavBuf) || wavBuf.length < 44) return { levels: [], hopMs };
  let offset = 12;
  let sampleRate = 22050;
  let bits = 16;
  let channels = 1;
  let dataStart = 44;
  let dataSize = wavBuf.length - 44;
  while (offset + 8 <= wavBuf.length) {
    const id = wavBuf.toString("ascii", offset, offset + 4);
    const size = wavBuf.readUInt32LE(offset + 4);
    if (id === "fmt " && offset + 24 <= wavBuf.length) {
      channels = wavBuf.readUInt16LE(offset + 10) || 1;
      sampleRate = wavBuf.readUInt32LE(offset + 12) || sampleRate;
      bits = wavBuf.readUInt16LE(offset + 22) || 16;
    } else if (id === "data") {
      dataStart = offset + 8;
      dataSize = size;
      break;
    }
    offset += 8 + size + (size % 2);
  }
  const bytesPerSample = Math.max(1, (bits / 8) * channels);
  const hopSamples = Math.max(1, Math.round((sampleRate * hopMs) / 1000));
  const hopBytes = hopSamples * bytesPerSample;
  const end = Math.min(wavBuf.length, dataStart + dataSize);
  const levels = [];
  let peak = 1e-6;
  for (let i = dataStart; i + hopBytes <= end; i += hopBytes) {
    let sum = 0;
    let n = 0;
    for (let j = i; j + 2 <= i + hopBytes; j += bytesPerSample) {
      const s = wavBuf.readInt16LE(j);
      sum += s * s;
      n++;
    }
    const rms = n ? Math.sqrt(sum / n) / 32768 : 0;
    if (rms > peak) peak = rms;
    levels.push(rms);
  }
  const out = levels.map((v) => Math.min(1, v / peak));
  // Cap length so SSE stays small (~25s @ 40ms = 625)
  const MAX = 800;
  if (out.length > MAX) {
    const step = out.length / MAX;
    const slim = [];
    for (let i = 0; i < MAX; i++) slim.push(out[Math.floor(i * step)] || 0);
    return { levels: slim, hopMs: (out.length * hopMs) / MAX };
  }
  return { levels: out, hopMs };
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE = path.join(process.env.APPDATA || "", "tiny-engineer", "env");
const DATA_DIR = path.join(process.env.APPDATA || "", "tiny-engineer");
const SPEAK_LOCK = path.join(DATA_DIR, "speak.lock");
const LOCK_WAIT_MS = 90000;
const LOCK_STALE_MS = 120000;
const BUSY_RETRIES = 16;
// What the robot is saying right now: barge-in.py feeds this clip to its echo
// canceller, and the music detector ignores the robot's own voice while it plays.
const PLAY_REF_JSON = path.join(os.tmpdir(), "te-play-ref.json");

export function writePlayRef(ref) {
  try {
    const tmp = `${PLAY_REF_JSON}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(ref), "utf8");
    fs.renameSync(tmp, PLAY_REF_JSON);
  } catch {
    /* ignore */
  }
}

export function endPlayRef(id, interrupted = false) {
  try {
    const cur = JSON.parse(fs.readFileSync(PLAY_REF_JSON, "utf8"));
    if (cur?.id !== id) return;
    writePlayRef({ ...cur, playing: false, endedAt: Date.now(), interrupted });
  } catch {
    /* ignore */
  }
}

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

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function pidAlive(pid) {
  const n = Number(pid);
  if (!Number.isFinite(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch {
    return false;
  }
}

function findFfmpeg() {
  const which = spawnSync(
    process.platform === "win32" ? "where" : "which",
    ["ffmpeg"],
    { encoding: "utf8" }
  );
  if (which.status === 0) {
    const line = String(which.stdout || "")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find(Boolean);
    if (line && fs.existsSync(line)) return line;
  }
  const winget = path.join(
    process.env.LOCALAPPDATA || "",
    "Microsoft",
    "WinGet",
    "Packages"
  );
  if (fs.existsSync(winget)) {
    const walk = (dir, depth = 0) => {
      if (depth > 5) return null;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return null;
      }
      for (const e of entries) {
        const p = path.join(dir, e.name);
        if (e.isFile() && e.name.toLowerCase() === "ffmpeg.exe") return p;
        if (e.isDirectory() && /ffmpeg/i.test(e.name)) {
          const hit = walk(p, depth + 1);
          if (hit) return hit;
        }
      }
      for (const e of entries) {
        if (!e.isDirectory()) continue;
        const hit = walk(path.join(dir, e.name), depth + 1);
        if (hit) return hit;
      }
      return null;
    };
    const found = walk(winget);
    if (found) return found;
  }
  return null;
}

function clamp(n, lo, hi, fallback) {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.min(hi, Math.max(lo, v));
}

function elevenConfigured() {
  return Boolean(
    env("ELEVENLABS_API_KEY", "").trim() &&
      env("ELEVENLABS_VOICE_ID", "").trim()
  );
}

function fishConfigured() {
  return Boolean(
    env("FISH_API_KEY", "").trim() &&
      (env("FISH_VOICE_ID", "").trim() || env("FISH_REFERENCE_ID", "").trim())
  );
}

/** @returns {"elevenlabs"|"fish"|"openai"} */
function preferProvider(override) {
  const forced = String(override || env("TTS_PROVIDER", "auto")).trim().toLowerCase();
  if (
    forced === "openai" ||
    forced === "fable" ||
    forced === "chatgpt" ||
    forced === "gpt"
  ) {
    return "openai";
  }
  if (
    forced === "fish" ||
    forced === "fishaudio" ||
    forced === "fish-audio" ||
    forced === "fa"
  ) {
    return "fish";
  }
  if (
    forced === "elevenlabs" ||
    forced === "eleven" ||
    forced === "11labs" ||
    forced === "el"
  ) {
    return "elevenlabs";
  }
  // Legacy TTS_PROVIDER=deepgram → ElevenLabs voice (Deepgram stays STT-only).
  if (
    forced === "deepgram" ||
    forced === "dg" ||
    forced === "aura" ||
    forced === "deep"
  ) {
    return "elevenlabs";
  }
  if (elevenConfigured()) return "elevenlabs";
  if (fishConfigured()) return "fish";
  return "openai";
}

function clearStaleLock() {
  try {
    if (!fs.existsSync(SPEAK_LOCK)) return;
    let meta = {};
    try {
      meta = JSON.parse(fs.readFileSync(SPEAK_LOCK, "utf8"));
    } catch {
      fs.unlinkSync(SPEAK_LOCK);
      return;
    }
    const age = Date.now() - Number(meta.at || 0);
    if (age > LOCK_STALE_MS || !pidAlive(meta.pid)) {
      fs.unlinkSync(SPEAK_LOCK);
    }
  } catch {
    /* ignore */
  }
}

/** Cross-process mutex so only one /play runs at a time. */
async function withSpeakLock(fn) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const deadline = Date.now() + LOCK_WAIT_MS;
  while (Date.now() < deadline) {
    clearStaleLock();
    let fd = null;
    try {
      fd = fs.openSync(SPEAK_LOCK, "wx");
      fs.writeFileSync(
        fd,
        JSON.stringify({ pid: process.pid, at: Date.now() }),
        "utf8"
      );
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      await sleep(120);
      continue;
    }
    try {
      return await fn();
    } finally {
      try {
        if (fd != null) fs.closeSync(fd);
      } catch {
        /* ignore */
      }
      try {
        fs.unlinkSync(SPEAK_LOCK);
      } catch {
        /* ignore */
      }
    }
  }
  throw new Error("speak lock timeout — another clip held the robot too long");
}

async function synthesizeElevenLabs(text) {
  const key = env("ELEVENLABS_API_KEY", "").trim();
  const voiceId = env("ELEVENLABS_VOICE_ID", "").trim();
  if (!key || !voiceId) {
    throw new Error("ElevenLabs not configured (need API key + voice id)");
  }

  const model = env("ELEVENLABS_MODEL_ID", "eleven_flash_v2_5");
  const outputFormat = env("ELEVENLABS_OUTPUT_FORMAT", "mp3_44100_128");
  const stability = clamp(env("ELEVENLABS_STABILITY", "0.45"), 0, 1, 0.45);
  const similarity = clamp(
    env("ELEVENLABS_SIMILARITY", "0.75"),
    0,
    1,
    0.75
  );
  const speed = clamp(env("ELEVENLABS_SPEED", "1.0"), 0.7, 1.2, 1.0);

  const voiceSettings = {
    stability,
    similarity_boost: similarity,
    use_speaker_boost: true,
  };
  if (Math.abs(speed - 1) > 0.01) voiceSettings.speed = speed;

  const url =
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}` +
    `?output_format=${encodeURIComponent(outputFormat)}`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "xi-api-key": key,
      "Content-Type": "application/json",
      Accept: "audio/mpeg",
    },
    body: JSON.stringify({
      text: text.slice(0, 2500),
      model_id: model,
      voice_settings: voiceSettings,
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => res.statusText);
    throw new Error(`ElevenLabs TTS HTTP ${res.status}: ${err}`);
  }
  const spoken = text.slice(0, 2500);
  const characters = [...spoken].length;
  const costHeader =
    res.headers.get("character-cost") ||
    res.headers.get("x-character-cost") ||
    "";
  const characterCost = Number(costHeader);
  const credits = Number.isFinite(characterCost) ? characterCost : characters;
  // Rough plan cost: Creator ≈ $22 / 100k credits → $0.22 / 1k credits.
  // Override with ELEVENLABS_USD_PER_1K_CREDITS in env.
  const per1k =
    Number(env("ELEVENLABS_USD_PER_1K_CREDITS", "0.22")) || 0.22;
  const usd = Math.round((credits / 1000) * per1k * 1e6) / 1e6;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 64) throw new Error("ElevenLabs returned empty audio");
  return {
    buffer: buf,
    ext: outputFormat.startsWith("wav") ? "wav" : "mp3",
    elevenlabs: {
      characters,
      character_cost: credits,
      usd,
      request_id: res.headers.get("request-id") || null,
      model,
    },
  };
}

async function synthesizeOpenAI(text) {
  const key = env("OPENAI_API_KEY", "");
  if (!key) throw new Error("OPENAI_API_KEY missing");

  const model = env("OPENAI_TTS_MODEL", "gpt-4o-mini-tts");
  const voice = env("OPENAI_TTS_VOICE", "fable");
  let speed = Number(env("OPENAI_TTS_SPEED", "1.0"));
  if (!Number.isFinite(speed)) speed = 1.0;
  speed = Math.min(1.35, Math.max(0.85, speed));

  const payload = {
    model,
    voice,
    input: text.slice(0, 4096),
    response_format: "wav",
  };
  if (/^tts-1/.test(model) && Math.abs(speed - 1) > 0.01) payload.speed = speed;
  if (/^gpt-4o-mini-tts/.test(model)) {
    const instructions = env(
      "OPENAI_TTS_INSTRUCTIONS",
      "Old-timey vibe: warm vintage radio announcer energy, slightly theatrical and formal, friendly classic cartoon charm — like a 1930s–50s newsreel sidekick. Keep it playful and clear, not slangy or modern."
    );
    if (instructions) payload.instructions = instructions;
  }

  const ttsRes = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(45000),
  });
  if (!ttsRes.ok) {
    const err = await ttsRes.text().catch(() => ttsRes.statusText);
    throw new Error(`OpenAI TTS HTTP ${ttsRes.status}: ${err}`);
  }
  const spoken = text.slice(0, 4096);
  const characters = [...spoken].length;
  // List price: tts-1 $15 / 1M chars, tts-1-hd $30 / 1M. Override via env.
  const per1m = /hd/i.test(String(model || ""))
    ? Number(env("OPENAI_TTS_HD_USD_PER_1M", "30")) || 30
    : Number(env("OPENAI_TTS_USD_PER_1M", "15")) || 15;
  const usd = Math.round((characters / 1e6) * per1m * 1e6) / 1e6;
  const buf = Buffer.from(await ttsRes.arrayBuffer());
  if (buf.length < 64) throw new Error("OpenAI TTS returned empty audio");
  return {
    buffer: buf,
    ext: "wav",
    openai_tts: {
      characters,
      usd,
      model,
      voice,
    },
  };
}

async function synthesizeFishAudio(text) {
  const key = env("FISH_API_KEY", "").trim();
  const voiceId = (
    env("FISH_VOICE_ID", "") || env("FISH_REFERENCE_ID", "")
  ).trim();
  if (!key) throw new Error("FISH_API_KEY missing");
  if (!voiceId) throw new Error("FISH_VOICE_ID missing");

  // Default free-tier model; paid models need API credit (FISH_TTS_MODEL=s3-pro).
  const model =
    env("FISH_TTS_MODEL", "s2.1-pro-free").trim() || "s2.1-pro-free";
  const spoken = text.slice(0, 2500);
  const characters = [...spoken].length;
  // Rough list-price placeholder; override via FISH_TTS_USD_PER_1K.
  const per1k = Number(env("FISH_TTS_USD_PER_1K", "0.015")) || 0.015;
  const usd = Math.round((characters / 1000) * per1k * 1e6) / 1e6;

  const res = await fetch("https://api.fish.audio/v1/tts", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      model,
    },
    body: JSON.stringify({
      text: spoken,
      reference_id: voiceId,
      format: "mp3",
      mp3_bitrate: 128,
      latency: "normal",
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => res.statusText);
    throw new Error(`Fish Audio TTS HTTP ${res.status}: ${err}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 64) throw new Error("Fish Audio returned empty audio");
  return {
    buffer: buf,
    ext: "mp3",
    fish_tts: {
      characters,
      usd,
      model,
      voice: voiceId,
    },
  };
}

async function synthesizeDeepgram(text) {
  const key = env("DEEPGRAM_API_KEY", "").trim();
  if (!key) throw new Error("DEEPGRAM_API_KEY missing");

  // Aura-2 model id includes the voice (e.g. aura-2-thalia-en).
  const model = env("DEEPGRAM_TTS_MODEL", "aura-2-thalia-en").trim();
  const spoken = text.slice(0, 2500);
  const characters = [...spoken].length;
  // Rough Aura list price ~$0.015 / 1k chars. Override via DEEPGRAM_TTS_USD_PER_1K.
  const per1k = Number(env("DEEPGRAM_TTS_USD_PER_1K", "0.015")) || 0.015;
  const usd = Math.round((characters / 1000) * per1k * 1e6) / 1e6;

  const url = new URL("https://api.deepgram.com/v1/speak");
  url.searchParams.set("model", model);
  // linear16 + sample rate → easy for ffmpeg → robot WAV.
  url.searchParams.set("encoding", "linear16");
  url.searchParams.set("sample_rate", "24000");
  url.searchParams.set("container", "wav");

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Token ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text: spoken }),
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok) {
    const err = await res.text().catch(() => res.statusText);
    throw new Error(`Deepgram TTS HTTP ${res.status}: ${err}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 64) throw new Error("Deepgram TTS returned empty audio");
  return {
    buffer: buf,
    ext: "wav",
    deepgram_tts: {
      characters,
      usd,
      model,
      voice: model,
    },
  };
}

async function synthesizeSpeech(text, providerOverride) {
  const prefer = preferProvider(providerOverride);
  if (prefer === "fish") {
    try {
      return { ...(await synthesizeFishAudio(text)), provider: "fish" };
    } catch (err) {
      const msg = String(err?.message || err);
      console.error(`Fish Audio TTS failed, falling back: ${msg}`);
      if (elevenConfigured()) {
        try {
          return {
            ...(await synthesizeElevenLabs(text)),
            provider: "elevenlabs",
          };
        } catch (err2) {
          console.error(
            `ElevenLabs fallback failed, trying OpenAI: ${String(err2?.message || err2)}`
          );
        }
      }
      return { ...(await synthesizeOpenAI(text)), provider: "openai" };
    }
  }
  if (prefer === "elevenlabs") {
    try {
      return { ...(await synthesizeElevenLabs(text)), provider: "elevenlabs" };
    } catch (err) {
      const msg = String(err?.message || err);
      console.error(`ElevenLabs TTS failed, falling back to OpenAI: ${msg}`);
      return { ...(await synthesizeOpenAI(text)), provider: "openai" };
    }
  }
  return { ...(await synthesizeOpenAI(text)), provider: "openai" };
}

function looksBusy(status, body) {
  if (status !== 503) return false;
  return /busy|speaker failed/i.test(String(body || "")) || !body;
}

/**
 * Chunked POST so the robot can drain its PCM jitter buffer during Wi-Fi gaps.
 * Content-Length uploads block inside WebServer::readBytes and cannot idle-drain.
 */
export function postPlayChunked(playUrl, headers, clip) {
  return new Promise((resolve, reject) => {
    let u;
    try {
      u = new URL(playUrl);
    } catch (err) {
      reject(err);
      return;
    }
    const lib = u.protocol === "https:" ? https : http;
    const reqHeaders = { ...headers, "Transfer-Encoding": "chunked" };
    delete reqHeaders["Content-Length"];
    delete reqHeaders["content-length"];

    const req = lib.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === "https:" ? 443 : 80),
        path: `${u.pathname}${u.search}`,
        method: "POST",
        headers: reqHeaders,
        timeout: 120000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf8");
          resolve({ status: res.statusCode || 0, body });
        });
      }
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("robot /play timed out"));
    });

    const CHUNK = 4096;
    let offset = 0;
    const writeMore = () => {
      while (offset < clip.length) {
        const end = Math.min(offset + CHUNK, clip.length);
        const ok = req.write(clip.subarray(offset, end));
        offset = end;
        if (!ok) {
          req.once("drain", writeMore);
          return;
        }
      }
      req.end();
    };
    writeMore();
  });
}

async function postPlayWithRetry(playUrl, headers, clip) {
  let lastBody = "";
  let lastStatus = 0;
  for (let attempt = 0; attempt < BUSY_RETRIES; attempt++) {
    const playRes = await postPlayChunked(playUrl, headers, clip);
    lastStatus = playRes.status;
    lastBody = playRes.body || "";
    if (lastStatus >= 200 && lastStatus < 300) return lastBody;
    if (looksBusy(lastStatus, lastBody)) {
      await sleep(200 + attempt * 120);
      continue;
    }
    throw new Error(`robot /play HTTP ${lastStatus}: ${lastBody}`);
  }
  throw new Error(`robot /play still busy after retries: ${lastStatus} ${lastBody}`);
}

/**
 * USB cable first (no Wi-Fi jitter), Wi-Fi /play when the robot is not plugged
 * in or the port is held elsewhere. Returns the robot's JSON reply text.
 */
async function playOnRobot(anim, playUrl, headers, clip, source) {
  let reason = "Wi-Fi only is selected";
  if (serialAudioWanted()) {
    try {
      return JSON.stringify(
        await playWavSerial(clip, anim, { onOpen: () => emitVoiceLink("usb", { source }) })
      );
    } catch (err) {
      if (!(err instanceof SerialUnavailableError) || audioTransport() === "serial") throw err;
      reason = err.message;
      process.stderr.write(`[speak] USB audio unavailable, using Wi-Fi: ${err.message}\n`);
    }
  }
  emitVoiceLink("wifi", { reason, source });
  return postPlayWithRetry(playUrl, headers, clip);
}

function resolveSpeakTurn() {
  const existing = debugTurnId();
  if (existing) {
    return {
      turnId: existing,
      source: debugSource() || (existing.startsWith("cursor-") ? "cursor" : "jarvis"),
      owned: false,
    };
  }
  const source = debugSource() || "speak";
  const turnId = `${source === "cursor" ? "cursor" : "speak"}-${Date.now().toString(36)}`;
  return { turnId, source, owned: true };
}

/** Raw TTS audio -> robot-ready 22050 Hz mono WAV (high-pass, edge fades, limiter). */
let transcodeSeq = 0;
function transcodeForRobot(rawBuf, ext) {
  const tmp = path.join(
    os.tmpdir(),
    `te-speak-node-${process.pid}-${Date.now()}-${transcodeSeq++}`
  );
  const rawPath = `${tmp}-raw.${ext}`;
  const clipWav = `${tmp}-clip.wav`;
  fs.writeFileSync(rawPath, rawBuf);

  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error("ffmpeg not found");
  // High-quality resample + tiny edge fade cuts clicky edges; mid-clip crackle
  // can also be bass the 2030 micro-speaker cannot play (cone rattle) — strip
  // sub-~280 Hz before /play. Remaining underrun crackle needs firmware/Wi-Fi.
  // Do NOT use afade=t=out without an EOF start time: st defaults to 0 and
  // mutes the whole clip. This ffmpeg also rejects negative st, so fade-out is
  // "fade-in at the start of the reversed stream".
  const ffBase = [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-threads",
    "1",
    "-i",
    rawPath,
  ];
  const ffTail = ["-ar", "22050", "-ac", "1", "-c:a", "pcm_s16le", clipWav];
  const edgeFade =
    "afade=t=in:st=0:d=0.008,areverse,afade=t=in:st=0:d=0.012,areverse";
  // SPEAK_HPF_HZ=0 disables. Default 280 Hz — below that a 2030 cone rattles.
  let hpfHz = Number(env("SPEAK_HPF_HZ", "280"));
  if (!Number.isFinite(hpfHz) || hpfHz < 0) hpfHz = 280;
  const hpf =
    hpfHz > 0 ? `highpass=f=${Math.round(hpfHz)}:poles=2,` : "";
  // Post-HPF peaks were measured at ~-0.3 dBFS — that still cracks a micro
  // amp. Soft-limit to ~-6 dBFS (override SPEAK_PEAK_LIMIT 0..1, 0=off).
  let peakLimit = Number(env("SPEAK_PEAK_LIMIT", "0.5"));
  if (!Number.isFinite(peakLimit) || peakLimit < 0) peakLimit = 0.5;
  if (peakLimit > 1) peakLimit = 1;
  const limiter =
    peakLimit > 0 && peakLimit < 1
      ? `,alimiter=limit=${peakLimit}:attack=5:release=50`
      : "";
  const afSoxr = `${hpf}aresample=resampler=soxr:precision=28,${edgeFade}${limiter}`;
  const afBasic = `${hpf}${edgeFade}${limiter}`;
  let ff = spawnSync(ffmpeg, [...ffBase, "-af", afSoxr, ...ffTail], {
    encoding: "utf8",
  });
  if (ff.status !== 0 || !fs.existsSync(clipWav)) {
    ff = spawnSync(ffmpeg, [...ffBase, "-af", afBasic, ...ffTail], {
      encoding: "utf8",
    });
  }
  try {
    fs.unlinkSync(rawPath);
  } catch {
    /* ignore */
  }
  if (ff.status !== 0 || !fs.existsSync(clipWav)) {
    throw new Error(`ffmpeg failed: ${ff.stderr || ff.status}`);
  }
  const clip = fs.readFileSync(clipWav);
  try {
    fs.unlinkSync(clipWav);
  } catch {
    /* ignore */
  }
  return clip;
}

/**
 * TTS for callers that stream their own /play (Gemini Live).
 * @returns {Promise<{wav: Buffer, provider: string, detail: object}>}
 */
export async function synthesizeRobotWav(text, provider) {
  const synth = await synthesizeSpeech(text, provider);
  const detail = { provider: synth.provider };
  if (synth.elevenlabs) detail.elevenlabs = synth.elevenlabs;
  if (synth.openai_tts) detail.openai_tts = synth.openai_tts;
  if (synth.fish_tts) detail.fish_tts = synth.fish_tts;
  return { wav: transcodeForRobot(synth.buffer, synth.ext), provider: synth.provider, detail };
}

export async function speakToRobot(text, animation = "talking") {
  const cleaned = String(text || "").trim();
  if (!cleaned) throw new Error("empty speak text");
  const { turnId, source, owned } = resolveSpeakTurn();
  // Quiet mode only mutes Cursor hook chatter — Hey Jarvis / explicit speak stay on.
  if (isQuietMode() && source === "cursor") {
    return JSON.stringify({ ok: true, quiet: true, played_ms: 0 });
  }
  const ttsT0 = Date.now();
  // Only open (and close) the cursor/speak stage when this process owns the turn.
  // A hook-started turn already ended its cursor stage before spawning us; a second
  // "start" here would leave it showing "Running" forever.
  if (owned && (source === "speak" || source === "cursor")) {
    const stage = source === "cursor" ? "cursor" : "speak";
    const detail = { text: cleaned.slice(0, 120), source };
    await emitDebugEvent({ turnId, source, stage, status: "start", detail });
    await emitDebugEvent({ turnId, source, stage, status: "end", detail });
  }
  await emitDebugEvent({
    turnId,
    source,
    stage: "tts",
    status: "start",
    detail: { text: cleaned.slice(0, 120), source },
  });

  // TTS outside the lock so queued speaks can prep while another clip plays.
  let rawBuf;
  let ext;
  let provider = "unknown";
  let elevenlabs = null;
  let openaiTts = null;
  let fishTts = null;
  let deepgramTts = null;
  try {
    const synth = await synthesizeSpeech(cleaned);
    rawBuf = synth.buffer;
    ext = synth.ext;
    provider = synth.provider || provider;
    elevenlabs = synth.elevenlabs || null;
    openaiTts = synth.openai_tts || null;
    fishTts = synth.fish_tts || null;
    deepgramTts = synth.deepgram_tts || null;
  } catch (err) {
    await emitDebugEventReliable({
      turnId,
      source,
      stage: "tts",
      status: "error",
      detail: { error: String(err?.message || err), source },
    });
    throw err;
  }

  let clip;
  try {
    clip = transcodeForRobot(rawBuf, ext);
  } catch (err) {
    await emitDebugEventReliable({
      turnId,
      source,
      stage: "tts",
      status: "error",
      detail: { error: String(err?.message || err), source },
    });
    throw err;
  }

  {
    const detail = { provider, source };
    if (elevenlabs) detail.elevenlabs = elevenlabs;
    if (openaiTts) detail.openai_tts = openaiTts;
    if (fishTts) detail.fish_tts = fishTts;
    if (deepgramTts) detail.deepgram_tts = deepgramTts;
    // Retry — a dropped tts/end leaves the dashboard card stuck orange.
    await emitDebugEventReliable({
      turnId,
      source,
      stage: "tts",
      status: "end",
      ms: Date.now() - ttsT0,
      detail,
    });
  }

  const anim = animation === "typing" ? "talking" : animation || "talking";
  const base = (
    env("TINY_ENGINEER_URL", "http://tiny-engineer.local") || ""
  ).replace(/\/$/, "");
  const playUrl = `${base}/play/${anim}`;
  const headers = { "Content-Type": "audio/wav" };
  const token = env("TINY_ENGINEER_TOKEN", "");
  if (token) headers.Authorization = `Bearer ${token}`;


  const envelope = wavTalkEnvelope(clip, 40);
  await emitDebugEvent({
    turnId,
    source,
    stage: "play",
    status: "start",
    detail: { anim, source, duration_ms: envelope.levels.length * envelope.hopMs },
  });
  // ampId scopes end events so a finished prior sentence cannot clear the
  // next clip's wave (TTS runs outside the lock; clips often overlap).
  const ampId = `${turnId || "amp"}-${Date.now().toString(36)}-${process.pid}`;
  const refWav = path.join(os.tmpdir(), `te-play-ref-${ampId}.wav`);
  try {
    const bodyText = await withSpeakLock(async () => {
      const leadInMs = Math.max(0, Math.min(2500, Math.round(playLeadInMs)));
      // Future startedAt: dashboard stays flat until audible PCM should begin.
      const ampStartedAt = Date.now() + leadInMs;
      try {
        fs.writeFileSync(refWav, clip);
        writePlayRef({
          id: ampId,
          wav: refWav,
          sendAt: Date.now(),
          leadInMs,
          durationMs: envelope.levels.length * envelope.hopMs,
          text: cleaned,
          pid: process.pid,
          turnId,
          source,
          playing: true,
        });
      } catch {
        /* ignore */
      }
      if (envelope.levels.length) {
        emitTalkAmplitude({
          turnId,
          source,
          ampId,
          levels: envelope.levels,
          hopMs: envelope.hopMs,
          playing: true,
          startedAt: ampStartedAt,
        }).catch(() => {});
      }
      const playT0 = Date.now();
      const out = await playOnRobot(anim, playUrl, headers, clip, source);
      const playWallMs = Date.now() - playT0;
      let playedMs;
      try {
        playedMs = JSON.parse(out || "{}")?.played_ms;
      } catch {
        playedMs = undefined;
      }
      if (playedMs != null && Number(playedMs) >= 0 && playWallMs > 0) {
        const measured = Math.max(0, playWallMs - Number(playedMs));
        playLeadInMs = playLeadInMs * 0.55 + measured * 0.45;
        savePlayLeadInMs(playLeadInMs);
      }
      return out;
    });
    endPlayRef(ampId);
    let playedMs;
    try {
      playedMs = JSON.parse(bodyText || "{}")?.played_ms;
    } catch {
      playedMs = undefined;
    }
    emitTalkAmplitudeEnd({ turnId, source, ampId }).catch(() => {});
    await emitDebugEvent({
      turnId,
      source,
      stage: "play",
      status: "end",
      ms: playedMs,
      detail: { played_ms: playedMs, source },
    });
    await emitDebugEvent({
      turnId,
      source,
      stage: "done",
      status: "end",
      detail: { source },
    });
    return bodyText;
  } catch (err) {
    endPlayRef(ampId);
    emitTalkAmplitudeEnd({ turnId, source, ampId }).catch(() => {});
    await emitDebugEvent({
      turnId,
      source,
      stage: "play",
      status: "error",
      detail: { error: String(err?.message || err), source },
    });
    throw err;
  } finally {
    try {
      fs.unlinkSync(refWav);
    } catch {
      /* ignore */
    }
  }
}

async function main() {
  const text = process.argv[2];
  const anim = process.argv[3] || "talking";
  if (!text || text === "-h" || text === "--help") {
    console.error("Usage: node speak.mjs \"text\" [talking]");
    process.exit(1);
  }
  try {
    const out = await speakToRobot(text, anim);
    if (out) process.stdout.write(out + (out.endsWith("\n") ? "" : "\n"));
  } catch (err) {
    console.error(String(err?.message || err));
    process.exit(1);
  }
}

const isDirect =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) main();
