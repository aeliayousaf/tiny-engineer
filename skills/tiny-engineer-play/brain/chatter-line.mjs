#!/usr/bin/env node
/**
 * One short spoken status line for Cursor hook chatter.
 * Uses gpt-4o-mini; fails open (empty stdout) so hooks keep canned lines.
 *
 * Usage:
 *   node chatter-line.mjs --stage thinking --context "Adding open apps under Network"
 *   echo '{"stage":"reading","context":"Reading hooks.json"}' | node chatter-line.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isQuietMode } from "./talk-mode.mjs";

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

function parseArgs(argv) {
  const out = { stage: "thinking", context: "", tool: "", file: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--stage") out.stage = String(argv[++i] || "thinking");
    else if (a === "--context") out.context = String(argv[++i] || "");
    else if (a === "--tool") out.tool = String(argv[++i] || "");
    else if (a === "--file") out.file = String(argv[++i] || "");
  }
  return out;
}

async function readStdinJson() {
  if (process.stdin.isTTY) return null;
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return { context: raw };
  }
}

function cleanLine(text) {
  let t = String(text || "")
    .replace(/^["'\s]+|["'\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  t = t.replace(/^Jarvis[:,\s]+/i, "").trim();
  if (t.length > 140) {
    const cut = t.slice(0, 137);
    const sp = cut.lastIndexOf(" ");
    t = (sp > 40 ? cut.slice(0, sp) : cut).trim() + "…";
  }
  if (t && !/[.!?…]$/.test(t)) t += ".";
  return t;
}

async function generateLine({ stage, context, tool, file }) {
  const key = env("OPENAI_API_KEY", "");
  if (!key) return "";
  const model = env("OPENAI_MODEL", "gpt-4o-mini");
  const stageHint =
    stage === "reading"
      ? "You are skimming or searching files."
      : stage === "typing"
        ? "You are editing or running tools."
        : stage === "ring"
          ? "You just finished the task."
          : "You are thinking / planning the next move.";

  const bits = [];
  if (context) bits.push(`Context:\n${String(context).slice(0, 900)}`);
  if (tool) bits.push(`Tool: ${tool}`);
  if (file) bits.push(`File: ${file}`);
  if (!bits.length) bits.push("No extra context — invent a brief natural status.");

  const body = {
    model,
    temperature: 0.7,
    max_tokens: 60,
    messages: [
      {
        role: "system",
        content:
          "You write ONE short spoken line for a desk robot named Jarvis (Tiny Engineer). " +
          "Sound like a clever assistant talking out loud while working — concrete, not generic. " +
          "If the context is an agent thought (e.g. 'Adding an open-applications list under Network'), " +
          "turn that into a natural first-person spoken aside. " +
          "Rules: one sentence, under 120 characters, no markdown, no quotes, no lists, no emoji. " +
          "About 1 in 10 lines may address the user as Boss. " +
          "Return only the spoken line.",
      },
      {
        role: "user",
        content: `Stage: ${stage}\n${stageHint}\n\n${bits.join("\n")}`,
      },
    ],
  };

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(3500),
  });
  if (!res.ok) return "";
  const json = await res.json();
  return cleanLine(json?.choices?.[0]?.message?.content || "");
}

async function main() {
  if (isQuietMode()) return;
  const args = parseArgs(process.argv.slice(2));
  const stdin = await readStdinJson();
  const input = {
    stage: String(stdin?.stage || args.stage || "thinking").toLowerCase(),
    context: String(stdin?.context || args.context || "").trim(),
    tool: String(stdin?.tool || args.tool || "").trim(),
    file: String(stdin?.file || args.file || "").trim(),
  };
  try {
    const line = await generateLine(input);
    if (line) process.stdout.write(line);
  } catch {
    /* fail open */
  }
}

const thisFile = fileURLToPath(import.meta.url);
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(thisFile)
) {
  main().finally(() => process.exit(0));
}
