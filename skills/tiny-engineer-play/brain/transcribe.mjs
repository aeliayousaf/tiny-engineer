#!/usr/bin/env node
/**
 * OpenAI Whisper STT for Tiny Engineer see-chat / see-ui.
 * Usage: node transcribe.mjs <wav-or-mp3-path>
 * Prints transcript on stdout. Needs OPENAI_API_KEY (env or %APPDATA%\tiny-engineer\env).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

function apiKey() {
  return env("OPENAI_API_KEY", "");
}

function model() {
  // gpt-4o-mini-transcribe is usually snappier than whisper-1 for short desk clips.
  return env("OPENAI_TRANSCRIBE_MODEL", "gpt-4o-mini-transcribe");
}

function mimeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".mp3") return "audio/mpeg";
  if (ext === ".m4a") return "audio/mp4";
  if (ext === ".webm") return "audio/webm";
  if (ext === ".ogg") return "audio/ogg";
  return "audio/wav";
}

export async function transcribeFile(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`file not found: ${filePath}`);
  }
  const key = apiKey();
  if (!key) throw new Error("OPENAI_API_KEY missing");

  const buf = fs.readFileSync(filePath);
  if (buf.length < 800) {
    throw new Error(
      `audio file too small (${buf.length} bytes) — likely silence or truncated`
    );
  }

  const name = path.basename(filePath);
  const type = mimeFor(filePath);
  const form = new FormData();
  const file =
    typeof File !== "undefined"
      ? new File([buf], name, { type })
      : new Blob([buf], { type });
  form.append("file", file, name);
  const sttModel = model();
  form.append("model", sttModel);
  form.append("language", "en");
  // Do NOT default to "Jarvis…" — on truncated/broken WAVs Whisper echoes the
  // prompt as the whole transcript, which then strips to empty after wake.
  // Wake probes may set OPENAI_TRANSCRIBE_PROMPT explicitly.
  const prompt = env("OPENAI_TRANSCRIBE_PROMPT", "").trim();
  if (prompt) form.append("prompt", prompt);
  // temperature is whisper-1 only; newer transcribe models reject it.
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
  let text = String(body.text || "").trim();
  // Drop common empty-audio hallucinations from Whisper.
  const halluc =
    /^(bye([ .!,]*bye)?[.!]?|thank you([ .!,]*for watching)?[.!]?|thanks([ .!,]*for watching)?[.!]?|thanks for watching[.!]?|you[.!]?|the end[.!]?|subtitle(s)?([ .!,]*by.*)?[.!]?|peace[.!]?|[.…]|uh+|hm+)$/i;
  if (halluc.test(text.replace(/\s+/g, " ").trim())) text = "";
  if (!text) {
    throw new Error(
      `empty transcript (${buf.length} bytes). Speak longer into the mic, or set TINY_ENGINEER_AUDIO_DEVICE to your headset.`
    );
  }
  return text;
}

async function main() {
  const filePath = process.argv[2];
  if (!filePath || filePath === "-h" || filePath === "--help") {
    console.error("Usage: node transcribe.mjs <audio-file>");
    process.exit(1);
  }
  try {
    const text = await transcribeFile(filePath);
    process.stdout.write(text + "\n");
  } catch (err) {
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
