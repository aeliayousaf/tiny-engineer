/**
 * Live main-rig PC stats for Jarvis (same source as the debug dashboard).
 * Prefer the running debug-hub cache; otherwise sample locally.
 */
import {
  getSystemStatsCached,
  refreshSystemStats,
} from "./debug-hub/system-stats.mjs";

const HUB_BASE = (
  process.env.TINY_ENGINEER_DEBUG_URL || "http://127.0.0.1:8766"
).replace(/\/$/, "");

function gb(bytes) {
  const n = Number(bytes) || 0;
  return Math.round((n / (1024 ** 3)) * 10) / 10;
}

/** Compact JSON the model can speak from. */
export function summarizePcStats(s) {
  if (!s?.ok && !s?.memTotal) {
    return { ok: false, error: s?.error || "unavailable" };
  }
  const disks = (Array.isArray(s.disks) ? s.disks : []).map((d) => ({
    drive: d.id || d.label || "?",
    label: d.label || "",
    size_gb: gb(d.size),
    free_gb: gb(d.free),
    used_pct: Math.round(Number(d.usedPct) || 0),
  }));
  return {
    ok: true,
    hostname: s.hostname || null,
    cpu_name: s.cpuName ? String(s.cpuName).replace(/\s+/g, " ").trim() : null,
    cpu_cores: s.cpuCores ?? null,
    cpu_load_pct: Number.isFinite(Number(s.cpu)) ? Math.round(Number(s.cpu)) : null,
    ram_total_gb: gb(s.memTotal),
    ram_used_gb: gb(s.memUsed),
    ram_free_gb: gb(s.memFree),
    ram_used_pct: Math.round(Number(s.memPct) || 0),
    gpu_name: s.gpuName || null,
    gpu_temp_c:
      s.gpuTempC != null && Number.isFinite(Number(s.gpuTempC))
        ? Math.round(Number(s.gpuTempC))
        : null,
    disks,
    as_of: s.t ? new Date(s.t).toISOString() : new Date().toISOString(),
  };
}

export async function fetchPcStats() {
  // 1) Live hub (dashboard already samples every 2s).
  try {
    const res = await fetch(`${HUB_BASE}/system-stats`, {
      signal: AbortSignal.timeout(600),
    });
    if (res.ok) {
      const raw = await res.json();
      if (raw && (raw.ok || raw.memTotal)) {
        return summarizePcStats(raw);
      }
    }
  } catch {
    /* hub down — sample locally */
  }

  // 2) In-process cache from a prior sample in this process.
  const cached = getSystemStatsCached();
  if (cached?.ok && cached.t && Date.now() - cached.t < 5000) {
    return summarizePcStats(cached);
  }

  // 3) Fresh local sample (same PowerShell path as the dashboard).
  try {
    const fresh = await refreshSystemStats();
    return summarizePcStats(fresh);
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

export const PC_STATS_TOOL_DEF = {
  type: "function",
  function: {
    name: "get_pc_stats",
    description:
      "Read this Windows PC's live specs and load: RAM total/used, CPU name/load, GPU name/temp, disk free space. Use for questions about memory, RAM, CPU, GPU, drives, or PC specs.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
};

export async function runPcStatsTool() {
  return fetchPcStats();
}
