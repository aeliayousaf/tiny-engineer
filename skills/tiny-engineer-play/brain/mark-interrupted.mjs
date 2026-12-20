#!/usr/bin/env node
/**
 * After global-ptt kills a Jarvis reply because the user talked over it:
 *  - estimate how much of the playing clip was heard (wall clock vs clip length)
 *  - cut the last assistant message in brain-history.json to that point, so the
 *    model knows what the user actually heard
 *  - close te-play-ref.json and the dashboard play stage / talk wave
 *
 * Usage: node mark-interrupted.mjs [speech|wake|hotkey]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { emitDebugEvent, emitTalkAmplitudeEnd } from "./debug-emit.mjs";

const HISTORY_FILE = path.join(process.env.APPDATA || "", "tiny-engineer", "brain-history.json");
const PLAY_REF_JSON = path.join(os.tmpdir(), "te-play-ref.json");
const MARK = "[interrupted by the user; the rest was not heard]";

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function writeJsonAtomic(file, value, pretty = false) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, pretty ? 2 : 0), "utf8");
  fs.renameSync(tmp, file);
}

/** Words of `text` heard after `heardMs` of a `durationMs` clip (speech is roughly even). */
function heardPrefix(text, heardMs, durationMs) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length || !(durationMs > 0)) return "";
  const frac = Math.max(0, Math.min(1, heardMs / durationMs));
  return words.slice(0, Math.round(words.length * frac)).join(" ");
}

/** Replace the clip text inside the assistant reply with the heard part plus a marker. */
function truncateReply(reply, clipText, heard) {
  const content = String(reply || "");
  const clip = String(clipText || "").trim();
  if (!clip) return null;
  const idx = content.indexOf(clip);
  if (idx < 0) return null;
  const before = content.slice(0, idx);
  const cut = heard ? `${heard}… ` : "";
  return `${before}${cut}${MARK}`.trim();
}

async function main() {
  const reason = process.argv[2] || "speech";
  const ref = readJson(PLAY_REF_JSON);
  const now = Date.now();
  let heardMs = 0;
  let heard = "";

  if (ref?.text) {
    const audibleAt = Number(ref.sendAt || 0) + Number(ref.leadInMs || 0);
    const playing = !!ref.playing;
    const endAt = playing ? now : Number(ref.endedAt || now);
    heardMs = Math.max(0, endAt - audibleAt);
    heard = playing ? heardPrefix(ref.text, heardMs, Number(ref.durationMs || 0)) : ref.text;

    if (playing) {
      writeJsonAtomic(PLAY_REF_JSON, { ...ref, playing: false, endedAt: now, interrupted: true });
      const history = readJson(HISTORY_FILE);
      const msgs = Array.isArray(history?.messages) ? history.messages : [];
      const last = msgs[msgs.length - 1];
      if (last?.role === "assistant") {
        const cut = truncateReply(last.content, ref.text, heard);
        if (cut) {
          last.content = cut;
          writeJsonAtomic(HISTORY_FILE, { ...history, messages: msgs, updated: new Date().toISOString() }, true);
        }
      }
    }
    try {
      if (ref.wav) fs.unlinkSync(ref.wav);
    } catch {
      /* ignore */
    }

    const turnId = ref.turnId || process.env.TINY_ENGINEER_DEBUG_TURN || "";
    if (turnId) {
      await emitTalkAmplitudeEnd({ turnId, source: ref.source || "jarvis", ampId: ref.id }).catch(() => {});
      await emitDebugEvent({
        turnId,
        source: ref.source || "jarvis",
        stage: "play",
        status: "end",
        ms: Math.round(heardMs),
        detail: { interrupted: true, reason, heard_ms: Math.round(heardMs) },
      }).catch(() => {});
    }
  }

  process.stdout.write(
    `${JSON.stringify({ ok: true, reason, heard_ms: Math.round(heardMs), heard: heard.slice(0, 160) })}\n`
  );
}

main().catch((err) => {
  process.stderr.write(`${err?.message || err}\n`);
  process.exit(1);
});
