#!/usr/bin/env node
/**
 * Voice / TTS provider for speak.mjs: elevenlabs | fish | openai (fable).
 *
 * Deepgram is STT-only (see transcribe.mjs / STT_PROVIDER) — not a voice.
 *
 * Writes TTS_PROVIDER into %APPDATA%\tiny-engineer\env so every speak
 * process picks it up. Optional OPENAI_TTS_VOICE stays fable by default.
 *
 * Usage:
 *   node tts-provider.mjs              # print current
 *   node tts-provider.mjs elevenlabs
 *   node tts-provider.mjs fish
 *   node tts-provider.mjs openai
 *   node tts-provider.mjs fable        # alias for openai
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DATA_DIR = path.join(process.env.APPDATA || "", "tiny-engineer");
const ENV_FILE = path.join(DATA_DIR, "env");

const PROVIDERS = new Set(["elevenlabs", "fish", "openai"]);
const CYCLE = ["elevenlabs", "fish", "openai"];

function readEnvFile() {
  const map = {};
  if (!fs.existsSync(ENV_FILE)) return map;
  const text = fs.readFileSync(ENV_FILE, "utf8").replace(/^\uFEFF/, "");
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    map[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  return map;
}

function writeEnvKey(name, value) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const lines = fs.existsSync(ENV_FILE)
    ? fs.readFileSync(ENV_FILE, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)
    : [];
  const next = [];
  let found = false;
  const out = `${name}=${value}`;
  for (const line of lines) {
    if (!line.trim() && !found && lines.indexOf(line) === lines.length - 1) {
      continue;
    }
    if (/^\s*[A-Za-z0-9_]+\s*=/.test(line)) {
      const key = line.match(/^\s*([A-Za-z0-9_]+)\s*=/)[1];
      if (key === name) {
        next.push(out);
        found = true;
        continue;
      }
    }
    next.push(line);
  }
  if (!found) next.push(out);
  while (next.length && next[next.length - 1] === "") next.pop();
  fs.writeFileSync(ENV_FILE, next.join("\n") + "\n", "utf8");
}

function elevenConfigured(map) {
  return Boolean(
    (map.ELEVENLABS_API_KEY || "").trim() &&
      (map.ELEVENLABS_VOICE_ID || "").trim()
  );
}

function fishConfigured(map) {
  return Boolean(
    (map.FISH_API_KEY || "").trim() &&
      ((map.FISH_VOICE_ID || "").trim() || (map.FISH_REFERENCE_ID || "").trim())
  );
}

export function normalizeProvider(value) {
  const v = String(value || "")
    .trim()
    .toLowerCase();
  if (v === "fable" || v === "chatgpt" || v === "gpt" || v === "openai-tts") {
    return "openai";
  }
  if (v === "eleven" || v === "11labs" || v === "el") return "elevenlabs";
  if (v === "fishaudio" || v === "fish-audio" || v === "fa") return "fish";
  // Legacy: Deepgram was briefly a TTS option — map to ElevenLabs voice.
  if (
    v === "deepgram" ||
    v === "dg" ||
    v === "aura" ||
    v === "deep"
  ) {
    return "elevenlabs";
  }
  if (PROVIDERS.has(v)) return v;
  if (v === "auto") return "auto";
  return null;
}

/**
 * Effective provider used for speak (never "auto").
 * @returns {"elevenlabs"|"fish"|"openai"}
 */
export function getTtsProvider() {
  const map = { ...readEnvFile(), ...process.env };
  const forced = normalizeProvider(map.TTS_PROVIDER || "auto");
  if (forced === "openai" || forced === "elevenlabs" || forced === "fish") {
    return forced;
  }
  if (elevenConfigured(map)) return "elevenlabs";
  if (fishConfigured(map)) return "fish";
  return "openai";
}

/** Label for UI. */
export function ttsProviderLabel(provider = getTtsProvider()) {
  if (provider === "openai") return "Fable";
  if (provider === "fish") return "Fish";
  return "ElevenLabs";
}

/** Cycle elevenlabs → fish → openai (Fable). */
export function nextTtsProvider(current = getTtsProvider()) {
  const cur = normalizeProvider(current) || getTtsProvider();
  const i = CYCLE.indexOf(cur);
  return CYCLE[(i >= 0 ? i + 1 : 0) % CYCLE.length];
}

/**
 * @param {"elevenlabs"|"fish"|"openai"|"fable"|string} provider
 * @returns {"elevenlabs"|"fish"|"openai"}
 */
export function setTtsProvider(provider) {
  const next = normalizeProvider(provider);
  if (next !== "elevenlabs" && next !== "openai" && next !== "fish") {
    throw new Error(
      'TTS provider must be "elevenlabs", "fish", or "openai" (fable). Deepgram is STT-only.'
    );
  }
  writeEnvKey("TTS_PROVIDER", next);
  if (next === "openai") {
    const map = readEnvFile();
    if (!(map.OPENAI_TTS_VOICE || "").trim()) {
      writeEnvKey("OPENAI_TTS_VOICE", "fable");
    }
  }
  process.env.TTS_PROVIDER = next;
  return next;
}

function main() {
  const arg = process.argv[2];
  if (!arg || arg === "-h" || arg === "--help") {
    if (arg === "-h" || arg === "--help") {
      console.log(
        "Usage: node tts-provider.mjs [elevenlabs|fish|openai|fable]"
      );
      process.exit(0);
    }
    console.log(getTtsProvider());
    return;
  }
  try {
    console.log(setTtsProvider(arg));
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
