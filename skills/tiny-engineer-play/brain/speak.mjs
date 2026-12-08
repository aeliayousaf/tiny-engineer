#!/usr/bin/env node
/**
 * Fast in-process TTS → robot /play (no PowerShell spawn).
 * Prefers ElevenLabs when ELEVENLABS_API_KEY + ELEVENLABS_VOICE_ID are set;
 * falls back to OpenAI (fable / gpt-4o-mini-tts).
 *
 * Usage: node speak.mjs "Hello Boss" [talking]
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE = path.join(process.env.APPDATA || "", "tiny-engineer", "env");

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

/** @returns {"elevenlabs"|"openai"} */
function preferProvider() {
  const forced = env("TTS_PROVIDER", "auto").trim().toLowerCase();
  if (forced === "openai" || forced === "elevenlabs") return forced;
  return elevenConfigured() ? "elevenlabs" : "openai";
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
  // Speed is ignored on some models (e.g. eleven_v4); harmless to send.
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
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 64) throw new Error("ElevenLabs returned empty audio");
  return { buffer: buf, ext: outputFormat.startsWith("wav") ? "wav" : "mp3" };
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
  const buf = Buffer.from(await ttsRes.arrayBuffer());
  if (buf.length < 64) throw new Error("OpenAI TTS returned empty audio");
  return { buffer: buf, ext: "wav" };
}

async function synthesizeSpeech(text) {
  const prefer = preferProvider();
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

export async function speakToRobot(text, animation = "talking") {
  const cleaned = String(text || "").trim();
  if (!cleaned) throw new Error("empty speak text");

  const { buffer: rawBuf, ext } = await synthesizeSpeech(cleaned);

  const tmp = path.join(
    os.tmpdir(),
    `te-speak-node-${process.pid}-${Date.now()}`
  );
  const rawPath = `${tmp}-raw.${ext}`;
  const clipWav = `${tmp}-clip.wav`;
  fs.writeFileSync(rawPath, rawBuf);

  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error("ffmpeg not found");
  const ff = spawnSync(
    ffmpeg,
    [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-threads",
      "1",
      "-i",
      rawPath,
      "-ar",
      "22050",
      "-ac",
      "1",
      "-c:a",
      "pcm_s16le",
      clipWav,
    ],
    { encoding: "utf8" }
  );
  try {
    fs.unlinkSync(rawPath);
  } catch {
    /* ignore */
  }
  if (ff.status !== 0 || !fs.existsSync(clipWav)) {
    throw new Error(`ffmpeg failed: ${ff.stderr || ff.status}`);
  }

  const anim = animation === "typing" ? "talking" : animation || "talking";
  const base = (
    env("TINY_ENGINEER_URL", "http://tiny-engineer.local") || ""
  ).replace(/\/$/, "");
  const playUrl = `${base}/play/${anim}`;
  const headers = { "Content-Type": "audio/wav" };
  const token = env("TINY_ENGINEER_TOKEN", "");
  if (token) headers.Authorization = `Bearer ${token}`;

  const clip = fs.readFileSync(clipWav);
  try {
    fs.unlinkSync(clipWav);
  } catch {
    /* ignore */
  }

  const playRes = await fetch(playUrl, {
    method: "POST",
    headers,
    body: clip,
    signal: AbortSignal.timeout(120000),
  });
  const bodyText = await playRes.text().catch(() => "");
  if (!playRes.ok) {
    throw new Error(`robot /play HTTP ${playRes.status}: ${bodyText}`);
  }
  return bodyText;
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
