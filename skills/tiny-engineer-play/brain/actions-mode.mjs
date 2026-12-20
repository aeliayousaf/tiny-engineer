#!/usr/bin/env node
/**
 * Safety switches for Jarvis PC control (click / type / hotkeys).
 *
 * Stored at %APPDATA%\tiny-engineer\actions.json:
 *   { "allowActions": false, "askBeforeRisky": true }
 *
 * allowActions defaults to off: Jarvis can point and draw, but never clicks or
 * types until it is switched on from the dashboard.
 *
 * Usage:
 *   node actions-mode.mjs                 # print JSON
 *   node actions-mode.mjs on|off          # allowActions
 *   node actions-mode.mjs ask on|off      # askBeforeRisky
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DATA_DIR = path.join(process.env.APPDATA || "", "tiny-engineer");
const ACTIONS_FILE = path.join(DATA_DIR, "actions.json");

const DEFAULTS = { allowActions: false, askBeforeRisky: true };

function toBool(value) {
  if (typeof value === "boolean") return value;
  const v = String(value ?? "")
    .trim()
    .toLowerCase();
  if (["1", "true", "on", "yes", "enable", "enabled"].includes(v)) return true;
  if (["0", "false", "off", "no", "disable", "disabled"].includes(v)) return false;
  return null;
}

/** @returns {{allowActions: boolean, askBeforeRisky: boolean}} */
export function getActionsMode() {
  const out = { ...DEFAULTS };
  try {
    if (fs.existsSync(ACTIONS_FILE)) {
      const j = JSON.parse(fs.readFileSync(ACTIONS_FILE, "utf8"));
      const a = toBool(j?.allowActions);
      const r = toBool(j?.askBeforeRisky);
      if (a !== null) out.allowActions = a;
      if (r !== null) out.askBeforeRisky = r;
    }
  } catch {
    /* ignore */
  }
  return out;
}

/** @param {{allowActions?: unknown, askBeforeRisky?: unknown}} patch */
export function setActionsMode(patch = {}) {
  const cur = getActionsMode();
  const a = toBool(patch.allowActions);
  const r = toBool(patch.askBeforeRisky);
  if (a !== null) cur.allowActions = a;
  if (r !== null) cur.askBeforeRisky = r;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(ACTIONS_FILE, JSON.stringify(cur) + "\n", "utf8");
  return cur;
}

function main() {
  const [a, b] = process.argv.slice(2);
  try {
    if (!a) {
      console.log(JSON.stringify(getActionsMode()));
      return;
    }
    if (a === "ask") {
      console.log(JSON.stringify(setActionsMode({ askBeforeRisky: b })));
      return;
    }
    if (toBool(a) === null) {
      console.error("Usage: node actions-mode.mjs [on|off] | ask [on|off]");
      process.exit(1);
    }
    console.log(JSON.stringify(setActionsMode({ allowActions: a })));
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
