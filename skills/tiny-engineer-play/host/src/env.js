"use strict";

const fs = require("fs");
const path = require("path");
const { dataDir, envFile } = require("./paths");

function ensureDataDir() {
  fs.mkdirSync(dataDir(), { recursive: true });
}

function readEnv() {
  const map = {};
  const file = envFile();
  if (!fs.existsSync(file)) return map;
  const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    map[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  return map;
}

function writeEnv(updates) {
  ensureDataDir();
  const current = readEnv();
  for (const [k, v] of Object.entries(updates || {})) {
    if (v === undefined || v === null) continue;
    const s = String(v).trim();
    if (s === "") {
      delete current[k];
    } else {
      current[k] = s;
    }
  }
  const keys = Object.keys(current).sort();
  const body = keys.map((k) => `${k}=${current[k]}`).join("\n") + (keys.length ? "\n" : "");
  fs.writeFileSync(envFile(), body, "utf8");
  return current;
}

function hasMinimumSetup(map) {
  const m = map || readEnv();
  const url = (m.TINY_ENGINEER_URL || "").trim();
  const key = (m.OPENAI_API_KEY || "").trim();
  return Boolean(url && key);
}

module.exports = {
  ensureDataDir,
  readEnv,
  writeEnv,
  hasMinimumSetup,
  envFile,
  dataDir,
};
