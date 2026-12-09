#!/usr/bin/env node
/**
 * Cursor talk mode: chatty (default) or quiet.
 *
 * Quiet mutes Cursor hook chatter only (no ElevenLabs / ChatGPT for hooks).
 * Hey Jarvis wake/PTT and explicit speak still run.
 *
 * Stored at %APPDATA%\tiny-engineer\talk-mode (text: "chatty" | "quiet").
 * Override with TINY_ENGINEER_TALK_MODE=quiet|chatty (process env or env file).
 *
 * Usage:
 *   node talk-mode.mjs              # print current mode
 *   node talk-mode.mjs quiet
 *   node talk-mode.mjs chatty
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DATA_DIR = path.join(process.env.APPDATA || "", "tiny-engineer");
const MODE_FILE = path.join(DATA_DIR, "talk-mode");
const ENV_FILE = path.join(DATA_DIR, "env");

const MODES = new Set(["chatty", "quiet"]);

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
  if (v === "silent" || v === "mute" || v === "off") return "quiet";
  if (v === "loud" || v === "on" || v === "talk") return "chatty";
  if (MODES.has(v)) return v;
  return null;
}

/** @returns {"chatty"|"quiet"} */
export function getTalkMode() {
  const fromEnv = normalizeMode(process.env.TINY_ENGINEER_TALK_MODE);
  if (fromEnv) return fromEnv;
  const fromFileEnv = normalizeMode(readEnvFile().TINY_ENGINEER_TALK_MODE);
  if (fromFileEnv) return fromFileEnv;
  try {
    if (fs.existsSync(MODE_FILE)) {
      const fromDisk = normalizeMode(fs.readFileSync(MODE_FILE, "utf8"));
      if (fromDisk) return fromDisk;
    }
  } catch {
    /* ignore */
  }
  return "chatty";
}

export function isQuietMode() {
  return getTalkMode() === "quiet";
}

/** @param {"chatty"|"quiet"|string} mode */
export function setTalkMode(mode) {
  const next = normalizeMode(mode);
  if (!next) {
    throw new Error('talk mode must be "chatty" or "quiet"');
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(MODE_FILE, `${next}\n`, "utf8");
  return next;
}

function main() {
  const arg = process.argv[2];
  if (!arg || arg === "-h" || arg === "--help") {
    if (arg === "-h" || arg === "--help") {
      console.log("Usage: node talk-mode.mjs [chatty|quiet]");
      process.exit(0);
    }
    console.log(getTalkMode());
    return;
  }
  try {
    const next = setTalkMode(arg);
    console.log(next);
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
