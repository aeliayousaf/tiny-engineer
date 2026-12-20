#!/usr/bin/env node
/**
 * Jarvis voice pipeline: classic (Whisper -> ChatGPT -> TTS) or live (Gemini Live).
 *
 * Stored at %APPDATA%\tiny-engineer\voice-mode (text: "classic" | "live").
 * Override with TINY_ENGINEER_VOICE_MODE=classic|live (process env or env file).
 *
 * Live voice name: %APPDATA%\tiny-engineer\live-voice (falls back to
 * GEMINI_LIVE_VOICE, then "Charon").
 *
 * Usage:
 *   node voice-mode.mjs              # print current mode
 *   node voice-mode.mjs live
 *   node voice-mode.mjs classic
 *   node voice-mode.mjs --voice Puck
 *   node voice-mode.mjs --speaker elevenlabs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DATA_DIR = path.join(process.env.APPDATA || "", "tiny-engineer");
const MODE_FILE = path.join(DATA_DIR, "voice-mode");
const VOICE_FILE = path.join(DATA_DIR, "live-voice");
const SPEAKER_FILE = path.join(DATA_DIR, "live-speaker");
const ENV_FILE = path.join(DATA_DIR, "env");

const MODES = new Set(["classic", "live"]);

export const LIVE_VOICES = [
  "Charon",
  "Puck",
  "Kore",
  "Fenrir",
  "Aoede",
  "Orus",
  "Leda",
  "Zephyr",
];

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

function normalizeMode(value) {
  const v = String(value || "")
    .trim()
    .toLowerCase();
  if (v === "gemini" || v === "gemini-live" || v === "realtime") return "live";
  if (v === "openai" || v === "chatgpt" || v === "default") return "classic";
  if (MODES.has(v)) return v;
  return null;
}

function normalizeVoice(value) {
  const v = String(value || "").trim();
  if (!v) return null;
  const hit = LIVE_VOICES.find((n) => n.toLowerCase() === v.toLowerCase());
  return hit || null;
}

/** @returns {"classic"|"live"} */
export function getVoiceMode() {
  const fromEnv = normalizeMode(process.env.TINY_ENGINEER_VOICE_MODE);
  if (fromEnv) return fromEnv;
  const fromFileEnv = normalizeMode(readEnvFile().TINY_ENGINEER_VOICE_MODE);
  if (fromFileEnv) return fromFileEnv;
  try {
    if (fs.existsSync(MODE_FILE)) {
      const fromDisk = normalizeMode(fs.readFileSync(MODE_FILE, "utf8"));
      if (fromDisk) return fromDisk;
    }
  } catch {
    /* ignore */
  }
  return "classic";
}

/** @param {"classic"|"live"|string} mode */
export function setVoiceMode(mode) {
  const next = normalizeMode(mode);
  if (!next) {
    throw new Error('voice mode must be "classic" or "live"');
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(MODE_FILE, `${next}\n`, "utf8");
  return next;
}

export function getLiveVoice() {
  try {
    if (fs.existsSync(VOICE_FILE)) {
      const fromDisk = normalizeVoice(fs.readFileSync(VOICE_FILE, "utf8"));
      if (fromDisk) return fromDisk;
    }
  } catch {
    /* ignore */
  }
  const fromEnv =
    normalizeVoice(process.env.GEMINI_LIVE_VOICE) ||
    normalizeVoice(readEnvFile().GEMINI_LIVE_VOICE);
  return fromEnv || "Charon";
}

export function setLiveVoice(voice) {
  const next = normalizeVoice(voice);
  if (!next) {
    throw new Error(`live voice must be one of: ${LIVE_VOICES.join(", ")}`);
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(VOICE_FILE, `${next}\n`, "utf8");
  return next;
}

/**
 * Who voices Gemini Live replies: "gemini" (native audio, uses the live voice)
 * or a classic TTS provider fed with Gemini's transcript.
 * File %APPDATA%\tiny-engineer\live-speaker, else LIVE_TTS_PROVIDER, else "gemini".
 */
export const LIVE_SPEAKERS = ["gemini", "elevenlabs", "fish", "openai"];

function normalizeSpeaker(value) {
  const v = String(value || "").trim().toLowerCase();
  if (v === "eleven" || v === "11labs") return "elevenlabs";
  if (v === "fishaudio" || v === "fish-audio") return "fish";
  if (v === "native") return "gemini";
  return LIVE_SPEAKERS.includes(v) ? v : null;
}

export function getLiveSpeaker() {
  try {
    if (fs.existsSync(SPEAKER_FILE)) {
      const fromDisk = normalizeSpeaker(fs.readFileSync(SPEAKER_FILE, "utf8"));
      if (fromDisk) return fromDisk;
    }
  } catch {
    /* ignore */
  }
  return (
    normalizeSpeaker(process.env.LIVE_TTS_PROVIDER) ||
    normalizeSpeaker(readEnvFile().LIVE_TTS_PROVIDER) ||
    "gemini"
  );
}

export function setLiveSpeaker(speaker) {
  const next = normalizeSpeaker(speaker);
  if (!next) {
    throw new Error(`live speaker must be one of: ${LIVE_SPEAKERS.join(", ")}`);
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SPEAKER_FILE, `${next}\n`, "utf8");
  return next;
}

/** Which TTS providers have keys (for the dashboard picker). */
export function ttsProvidersConfigured() {
  const e = { ...readEnvFile(), ...process.env };
  const has = (k) => Boolean(String(e[k] || "").trim());
  return {
    gemini: has("GEMINI_API_KEY"),
    elevenlabs: has("ELEVENLABS_API_KEY") && has("ELEVENLABS_VOICE_ID"),
    fish: has("FISH_API_KEY") && (has("FISH_VOICE_ID") || has("FISH_REFERENCE_ID")),
    openai: has("OPENAI_API_KEY"),
  };
}

export function geminiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY || readEnvFile().GEMINI_API_KEY);
}

function main() {
  const arg = process.argv[2];
  if (arg === "-h" || arg === "--help") {
    console.log(
      "Usage: node voice-mode.mjs [classic|live] | --voice <name> | --speaker gemini|elevenlabs|fish|openai"
    );
    process.exit(0);
  }
  try {
    if (arg === "--voice") {
      const v = process.argv[3];
      console.log(v ? setLiveVoice(v) : getLiveVoice());
      return;
    }
    if (arg === "--speaker") {
      const v = process.argv[3];
      console.log(v ? setLiveSpeaker(v) : getLiveSpeaker());
      return;
    }
    if (!arg) {
      console.log(getVoiceMode());
      return;
    }
    console.log(setVoiceMode(arg));
  } catch (err) {
    console.error(String(err?.message || err));
    process.exit(1);
  }
}

const thisFile = fileURLToPath(import.meta.url);
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(thisFile)
) {
  main();
}
