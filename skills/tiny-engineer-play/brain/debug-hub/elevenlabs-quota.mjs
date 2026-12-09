/**
 * Fetch ElevenLabs subscription character quota (remaining / limit).
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const ENV_FILE = path.join(
  process.env.APPDATA || path.join(os.homedir(), ".tiny-engineer"),
  "tiny-engineer",
  "env"
);

/** @type {null | {
 *   ok: boolean,
 *   character_count: number,
 *   character_limit: number,
 *   character_remaining: number,
 *   tier: string | null,
 *   refreshedAt: number,
 *   error?: string
 * }} */
let cache = null;
let inflight = null;

function readEnvFile() {
  try {
    if (!fs.existsSync(ENV_FILE)) return {};
    const out = {};
    for (const line of fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      out[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
    }
    return out;
  } catch {
    return {};
  }
}

function envMap() {
  return { ...readEnvFile(), ...process.env };
}

function apiKey() {
  return envMap().ELEVENLABS_API_KEY?.trim() || "";
}

function envFallbackQuota(error) {
  const map = envMap();
  const limit = Number(map.ELEVENLABS_CHARACTER_LIMIT || 0);
  const remainingRaw = map.ELEVENLABS_CHARACTER_REMAINING;
  const remainingExplicit = Number(remainingRaw || "");
  const hasRemaining =
    remainingRaw != null &&
    String(remainingRaw).trim() !== "" &&
    Number.isFinite(remainingExplicit);
  if (hasRemaining && limit > 0) {
    const remaining = Math.max(0, remainingExplicit);
    return {
      ok: true,
      character_count: Math.max(0, limit - remaining),
      character_limit: limit,
      character_remaining: remaining,
      tier: map.ELEVENLABS_TIER?.trim() || null,
      refreshedAt: Date.now(),
      source: "env",
      error,
    };
  }
  if (hasRemaining) {
    return {
      ok: true,
      character_count: 0,
      character_limit: remainingExplicit,
      character_remaining: remainingExplicit,
      tier: map.ELEVENLABS_TIER?.trim() || null,
      refreshedAt: Date.now(),
      source: "env",
      error,
    };
  }
  if (limit > 0) {
    return {
      ok: false,
      character_count: 0,
      character_limit: limit,
      character_remaining: 0,
      tier: null,
      refreshedAt: Date.now(),
      source: "env_limit_only",
      error: error || "set_ELEVENLABS_CHARACTER_REMAINING",
    };
  }
  return {
    ok: false,
    character_count: 0,
    character_limit: 0,
    character_remaining: 0,
    tier: null,
    refreshedAt: Date.now(),
    error: error || "unavailable",
  };
}

export function getElevenQuotaCached() {
  return cache;
}

export async function refreshElevenQuota({ force = false } = {}) {
  if (!force && cache && Date.now() - cache.refreshedAt < 45_000) {
    return cache;
  }
  if (inflight) return inflight;

  inflight = (async () => {
    const key = apiKey();
    if (!key) {
      cache = envFallbackQuota("no_api_key");
      return cache;
    }
    try {
      const res = await fetch("https://api.elevenlabs.io/v1/user/subscription", {
        headers: { "xi-api-key": key, Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        const bodyText = await res.text().catch(() => "");
        let err = `http_${res.status}`;
        if (/permission|unauthorized/i.test(bodyText)) {
          err = "missing_user_read_permission";
        }
        cache = envFallbackQuota(err);
        return cache;
      }
      const body = await res.json();
      const used = Number(body.character_count) || 0;
      const limit = Number(body.character_limit) || 0;
      const remaining = Math.max(0, limit - used);
      cache = {
        ok: true,
        character_count: used,
        character_limit: limit,
        character_remaining: remaining,
        tier: body.tier ? String(body.tier) : null,
        refreshedAt: Date.now(),
        source: "api",
      };
      return cache;
    } catch (err) {
      cache = envFallbackQuota(String(err?.message || err));
      // Preserve last good API reading if env fallback is empty.
      if (!cache.ok && cache.error && getElevenQuotaCached()?.ok) {
        /* keep previous in envFallback already handled */
      }
      return cache;
    } finally {
      inflight = null;
    }
  })();

  return inflight;
}
