#!/usr/bin/env node
/**
 * Fast in-process TTS → robot /play (no PowerShell spawn).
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

export async function speakToRobot(text, animation = "talking") {
  const cleaned = String(text || "").trim();
  if (!cleaned) throw new Error("empty speak text");
  const key = env("OPENAI_API_KEY", "");
  if (!key) throw new Error("OPENAI_API_KEY missing");

  const model = env("OPENAI_TTS_MODEL", "tts-1");
  const voice = env("OPENAI_TTS_VOICE", "fable");
  // Default 1.0 = normal speaking pace. Latency comes from faster models/pipeline,
  // not from rushing the voice.
  let speed = Number(env("OPENAI_TTS_SPEED", "1.0"));
  if (!Number.isFinite(speed)) speed = 1.0;
  speed = Math.min(1.35, Math.max(0.85, speed));

  const payload = {
    model,
    voice,
    input: cleaned.slice(0, 4096),
    response_format: "wav",
  };
  if (/^tts-1/.test(model) && Math.abs(speed - 1) > 0.01) payload.speed = speed;
  if (/^gpt-4o-mini-tts/.test(model)) {
    const instructions = env(
      "OPENAI_TTS_INSTRUCTIONS",
      "Speak like a playful cartoon character: bright, bouncy, friendly, short."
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
    throw new Error(`TTS HTTP ${ttsRes.status}: ${err}`);
  }
  const rawBuf = Buffer.from(await ttsRes.arrayBuffer());
  if (rawBuf.length < 64) throw new Error("TTS returned empty audio");

  const tmp = path.join(
    os.tmpdir(),
    `te-speak-node-${process.pid}-${Date.now()}`
  );
  const rawWav = `${tmp}-raw.wav`;
  const clipWav = `${tmp}-clip.wav`;
  fs.writeFileSync(rawWav, rawBuf);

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
      rawWav,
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
    fs.unlinkSync(rawWav);
  } catch {
    /* ignore */
  }
  if (ff.status !== 0 || !fs.existsSync(clipWav)) {
    throw new Error(`ffmpeg failed: ${ff.stderr || ff.status}`);
  }

  const anim = animation === "typing" ? "talking" : animation || "talking";
  const base = (env("TINY_ENGINEER_URL", "http://tiny-engineer.local") || "").replace(
    /\/$/,
    ""
  );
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
