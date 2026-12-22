#!/usr/bin/env node
/**
 * Fire-and-forget debug stage event → debug-hub.
 * Usage:
 *   node debug-emit.mjs <turnId> <stage> <start|end|error> [jsonDetail]
 *
 * Never blocks Jarvis if the hub is down.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

const HUB_BASE = (
  process.env.TINY_ENGINEER_DEBUG_URL || "http://127.0.0.1:8766"
).replace(/\/$/, "");
const HUB = HUB_BASE + "/event";
const HUB_AMP = HUB_BASE + "/amplitude";
const HUB_EYES = HUB_BASE + "/eyes-frame";
const HUB_CAMERA = HUB_BASE + "/camera";
const HUB_VOICE_LINK = HUB_BASE + "/voice-link";

/**
 * Tell the dashboard which cable a spoken clip used ("usb" | "wifi").
 * Fire-and-forget; never blocks speech.
 */
export function emitVoiceLink(link, { reason = null, source = null } = {}) {
  fetch(HUB_VOICE_LINK, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ link, reason, source }),
    signal: AbortSignal.timeout(1500),
  }).catch(() => {});
}

export function debugTurnId() {
  return (
    process.env.TINY_ENGINEER_DEBUG_TURN ||
    process.env.TE_DEBUG_TURN ||
    ""
  ).trim();
}

export function debugSource() {
  return (
    process.env.TINY_ENGINEER_DEBUG_SOURCE ||
    process.env.TE_DEBUG_SOURCE ||
    ""
  )
    .trim()
    .toLowerCase();
}

/**
 * @param {object} opts
 * @param {string} [opts.turnId]
 * @param {string} opts.stage
 * @param {"start"|"end"|"error"} [opts.status]
 * @param {number} [opts.ms]
 * @param {object} [opts.detail]
 * @param {string} [opts.source] jarvis | cursor | speak
 * @param {number} [opts.timeoutMs] per-attempt fetch timeout (default 800)
 */
export async function emitDebugEvent({
  turnId,
  stage,
  status = "start",
  ms,
  detail,
  source,
  timeoutMs = 800,
} = {}) {
  const id = String(turnId || debugTurnId() || "").trim();
  const st = String(stage || "").trim();
  if (!id || !st) return false;
  const src = String(source || debugSource() || detail?.source || "").trim();
  const body = {
    turnId: id,
    stage: st,
    status,
    t: Date.now(),
  };
  if (src) body.source = src;
  const dur = ms ?? detail?.ms;
  if (dur != null && Number.isFinite(Number(dur))) body.ms = Number(dur);
  const det =
    detail && typeof detail === "object"
      ? { ...detail, ...(src && !detail.source ? { source: src } : {}) }
      : src
        ? { source: src }
        : undefined;
  if (det) body.detail = det;
  const timeout = Math.max(200, Number(timeoutMs) || 800);
  try {
    const res = await fetch(HUB, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Retry a few times for stage ends the dashboard must not miss (e.g. tts/end).
 * Still never throws — Jarvis keeps going if the hub is down.
 */
export async function emitDebugEventReliable(opts = {}, { attempts = 3 } = {}) {
  const n = Math.max(1, Number(attempts) || 3);
  for (let i = 0; i < n; i++) {
    const ok = await emitDebugEvent({
      ...opts,
      timeoutMs: opts.timeoutMs ?? 1500,
    });
    if (ok) return true;
    if (i + 1 < n) {
      await new Promise((r) => setTimeout(r, 60 * (i + 1)));
    }
  }
  return false;
}

export function emitDebugEventBackground(opts) {
  emitDebugEvent(opts).catch(() => {});
}

/**
 * Push a talk amplitude envelope so the dashboard can animate while the robot speaks.
 * @param {{ turnId?: string, levels: number[], hopMs?: number, playing?: boolean, source?: string, startedAt?: number, ampId?: string|number }} opts
 */
export async function emitTalkAmplitude(opts = {}) {
  const levels = Array.isArray(opts.levels) ? opts.levels : [];
  const body = {
    turnId: String(opts.turnId || debugTurnId() || "").trim() || null,
    levels,
    hopMs: Number(opts.hopMs) || 40,
    playing: opts.playing !== false,
    startedAt: Number(opts.startedAt) || Date.now(),
    source: String(opts.source || debugSource() || "").trim() || null,
    t: Date.now(),
  };
  if (opts.ampId != null && String(opts.ampId).trim()) {
    body.ampId = String(opts.ampId).trim();
  }
  try {
    const res = await fetch(HUB_AMP, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(1200),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function emitTalkAmplitudeEnd(opts = {}) {
  return emitTalkAmplitude({
    ...opts,
    levels: [],
    playing: false,
  });
}

/**
 * Push a vision still so the dashboard camera panel can show what Jarvis saw.
 * @param {{ turnId?: string, buffer: Buffer|Uint8Array, contentType?: string, sticky?: boolean }} opts
 */
export async function emitEyesFrame(opts = {}) {
  const buf = opts.buffer;
  if (!buf || !(buf.length > 0)) return false;
  const headers = {
    "Content-Type": String(opts.contentType || "image/jpeg"),
  };
  const turnId = String(opts.turnId || debugTurnId() || "").trim();
  if (turnId) headers["X-Turn-Id"] = turnId;
  if (opts.sticky) headers["X-Sticky"] = "1";
  try {
    const res = await fetch(HUB_EYES, {
      method: "POST",
      headers,
      body: buf,
      signal: AbortSignal.timeout(4000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function emitEyesFrameBackground(opts) {
  emitEyesFrame(opts).catch(() => {});
}

/**
 * Ask the debug dashboard to turn the live camera preview on or off.
 * @param {boolean} on
 * @returns {Promise<{ ok: boolean, on?: boolean, error?: string }>}
 */
export async function setDashboardCamera(on) {
  const want = !!on;
  try {
    const res = await fetch(HUB_CAMERA, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ on: want }),
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) {
      return { ok: false, error: `hub ${res.status}` };
    }
    const body = await res.json().catch(() => ({}));
    return { ok: true, on: body?.on ?? want };
  } catch (e) {
    return { ok: false, error: e?.message || "hub unreachable" };
  }
}

async function main() {
  const [turnId, stage, status = "start", detailJson] = process.argv.slice(2);
  let detail;
  if (detailJson) {
    try {
      detail = JSON.parse(detailJson);
    } catch {
      detail = { note: detailJson };
    }
  }
  await emitDebugEvent({ turnId, stage, status, detail });
}

const thisFile = fileURLToPath(import.meta.url);
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(thisFile)
) {
  main().finally(() => process.exit(0));
}
