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

const HUB =
  (process.env.TINY_ENGINEER_DEBUG_URL || "http://127.0.0.1:8766").replace(
    /\/$/,
    ""
  ) + "/event";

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
 */
export async function emitDebugEvent({
  turnId,
  stage,
  status = "start",
  ms,
  detail,
  source,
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
  if (ms != null && Number.isFinite(Number(ms))) body.ms = Number(ms);
  const det =
    detail && typeof detail === "object"
      ? { ...detail, ...(src && !detail.source ? { source: src } : {}) }
      : src
        ? { source: src }
        : undefined;
  if (det) body.detail = det;
  try {
    const res = await fetch(HUB, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(800),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function emitDebugEventBackground(opts) {
  emitDebugEvent(opts).catch(() => {});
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
