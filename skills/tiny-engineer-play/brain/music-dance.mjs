#!/usr/bin/env node
/**
 * Dance-to-music toggle (dashboard "Dance" button).
 *
 * on  (default) — the robot dances when it hears music in the room.
 * off           — the robot never starts dancing on its own to music.
 *                 "Jarvis, dance" voice commands still work.
 *
 * Stored at %APPDATA%\tiny-engineer\music-dance (text: "on" | "off").
 * wake-local.py re-reads it every second, so no restart is needed.
 * With no file, TE_MUSIC_DANCE=0 in the env file still means off.
 *
 * Usage:
 *   node music-dance.mjs        # print current state
 *   node music-dance.mjs off
 *   node music-dance.mjs on
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DATA_DIR = path.join(process.env.APPDATA || "", "tiny-engineer");
const FLAG_FILE = path.join(DATA_DIR, "music-dance");
const ENV_FILE = path.join(DATA_DIR, "env");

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

function normalize(value) {
  const v = String(value ?? "")
    .trim()
    .toLowerCase();
  if (["on", "1", "true", "yes", "dance"].includes(v)) return "on";
  if (["off", "0", "false", "no", "still"].includes(v)) return "off";
  return null;
}

/** @returns {"on"|"off"} */
export function getMusicDance() {
  try {
    if (fs.existsSync(FLAG_FILE)) {
      const fromDisk = normalize(fs.readFileSync(FLAG_FILE, "utf8"));
      if (fromDisk) return fromDisk;
    }
  } catch {
    /* ignore */
  }
  const fromEnv = normalize(
    process.env.TE_MUSIC_DANCE ?? readEnvFile().TE_MUSIC_DANCE
  );
  return fromEnv || "on";
}

/** @param {"on"|"off"|string} value */
export function setMusicDance(value) {
  const next = normalize(value);
  if (!next) throw new Error('music dance must be "on" or "off"');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FLAG_FILE, `${next}\n`, "utf8");
  return next;
}

function main() {
  const arg = process.argv[2];
  if (!arg) {
    console.log(getMusicDance());
    return;
  }
  try {
    console.log(setMusicDance(arg));
  } catch (err) {
    console.error(String(err?.message || err));
    process.exit(1);
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  main();
}
