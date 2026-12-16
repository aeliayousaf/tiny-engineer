/**
 * Live main-rig PC stats for Jarvis (same source as the debug dashboard).
 * Prefer the running debug-hub cache; otherwise sample locally.
 * Top-process samples answer "what's slowing my PC" (CPU + RAM hogs).
 */
import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  getSystemStatsCached,
  refreshSystemStats,
} from "./debug-hub/system-stats.mjs";

const execFileAsync = promisify(execFile);
const SAMPLE_TOP_PS1 = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "sample-top-processes.ps1"
);

const HUB_BASE = (
  process.env.TINY_ENGINEER_DEBUG_URL || "http://127.0.0.1:8766"
).replace(/\/$/, "");

const SKIP_PROC = new Set([
  "idle",
  "system idle process",
  "system",
  "registry",
  "memory compression",
  "secure system",
  "_total",
]);

function gb(bytes) {
  const n = Number(bytes) || 0;
  return Math.round((n / (1024 ** 3)) * 10) / 10;
}

function mb(bytes) {
  const n = Number(bytes) || 0;
  return Math.round(n / (1024 ** 2));
}

function niceProcName(name) {
  const n = String(name || "app").replace(/\.exe$/i, "");
  if (!n) return "app";
  return n.length <= 24 ? n : n.slice(0, 21) + "...";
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
  const top_ram = (Array.isArray(s.apps) ? s.apps : [])
    .slice(0, 5)
    .map((a) => ({
      name: niceProcName(a.name),
      title: String(a.title || "").slice(0, 48) || null,
      pid: Number(a.pid) || 0,
      mem_mb: mb(a.mem),
    }))
    .filter((a) => a.name && a.mem_mb > 0);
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
    // DIMM running rate (ConfiguredClockSpeed) and rated Speed, both MT/s.
    ram_speed_mts:
      s.ramConfiguredMTs != null
        ? s.ramConfiguredMTs
        : s.ramRatedMTs != null
          ? s.ramRatedMTs
          : null,
    ram_rated_mts: s.ramRatedMTs ?? null,
    ram_type: s.ramType || null,
    ram_sticks: Array.isArray(s.ramSticks)
      ? s.ramSticks.map((r) => ({
          capacity_gb: r.capacityGb ?? gb(r.capacity),
          speed_mts: r.configuredMTs ?? r.speedMTs ?? null,
          rated_mts: r.speedMTs ?? null,
          type: r.type || null,
        }))
      : undefined,
    gpu_name: s.gpuName || null,
    gpu_temp_c:
      s.gpuTempC != null && Number.isFinite(Number(s.gpuTempC))
        ? Math.round(Number(s.gpuTempC))
        : null,
    disks,
    top_ram: top_ram.length ? top_ram : undefined,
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

function scrubJsonText(text) {
  return String(text || "").replace(/[\u0000-\u001F\u007F]/g, " ");
}

function asArray(v) {
  if (Array.isArray(v)) return v;
  if (v && typeof v === "object") return [v];
  return [];
}

function mapProcRows(rows, { by = "cpu" } = {}) {
  return asArray(rows)
    .map((r) => {
      const rawName = String(r.name || "").replace(/#\d+$/i, "");
      const name = niceProcName(rawName);
      if (SKIP_PROC.has(rawName.toLowerCase())) return null;
      if (SKIP_PROC.has(name.toLowerCase())) return null;
      const cpu = Number(r.cpu_pct);
      const memBytes = Number(r.mem) || 0;
      return {
        name,
        title: String(r.title || "").trim() || null,
        pid: Number(r.pid) || 0,
        // Perf % can exceed 100 on multi-thread; keep integer for speech.
        cpu_pct: Number.isFinite(cpu) ? Math.max(0, Math.round(cpu)) : 0,
        mem_mb: mb(memBytes),
      };
    })
    .filter((r) => {
      if (!r || !r.name) return false;
      if (by === "cpu") return r.cpu_pct >= 1;
      return r.mem_mb >= 50;
    })
    .slice(0, 8);
}

export async function fetchTopProcesses({ limit = 5 } = {}) {
  const lim = Math.max(3, Math.min(8, Number(limit) || 5));
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        SAMPLE_TOP_PS1,
      ],
      { windowsHide: true, timeout: 14000, maxBuffer: 2 * 1024 * 1024 }
    );
    const raw = JSON.parse(scrubJsonText(stdout));
    const memTotal = Number(raw.mem_total) || os.totalmem();
    const memFree = Number(raw.mem_free) || os.freemem();
    const memUsed = Math.max(0, memTotal - memFree);
    const top_cpu = mapProcRows(raw.top_cpu, { by: "cpu" }).slice(0, lim);
    const top_ram = mapProcRows(raw.top_ram, { by: "ram" }).slice(0, lim);
    return {
      ok: true,
      cpu_load_pct: Number.isFinite(Number(raw.cpu_load_pct))
        ? Math.round(Number(raw.cpu_load_pct))
        : null,
      cpu_cores: Number(raw.cpu_cores) || os.cpus()?.length || null,
      ram_used_pct: memTotal > 0 ? Math.round((memUsed / memTotal) * 100) : null,
      ram_used_gb: gb(memUsed),
      ram_total_gb: gb(memTotal),
      top_cpu,
      top_ram,
      as_of: new Date().toISOString(),
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

/** Friendlier spoken process labels. */
function speakProcName(name) {
  const key = String(name || "").toLowerCase();
  const map = {
    msedgewebview2: "Edge WebView",
    chrome: "Chrome",
    cursor: "Cursor",
    signalrgb: "Signal RGB",
    photoshop: "Photoshop",
    chatgpt: "ChatGPT",
    code: "VS Code",
    devenv: "Visual Studio",
    dwm: "Desktop Window Manager",
    svchost: "Windows services",
    powershell: "PowerShell",
    pwsh: "PowerShell",
    node: "Node",
    firefox: "Firefox",
    slack: "Slack",
    discord: "Discord",
    spotify: "Spotify",
    teams: "Teams",
    explorer: "File Explorer",
  };
  return map[key] || niceProcName(name);
}

function speakMem(memMb) {
  const n = Number(memMb) || 0;
  if (n >= 1000) {
    const g = Math.round((n / 1024) * 10) / 10;
    return `${g} gigabyte${g === 1 ? "" : "s"}`;
  }
  return `${Math.round(n)} megabytes`;
}

/**
 * ONE short spoken sentence (no internal periods) — sanitizeForSpeech keeps
 * only the first sentence, so naming offenders must stay in that sentence.
 */
export function speakTopProcesses(s) {
  if (!s?.ok) {
    return "I could not read which processes are busy right now";
  }
  const cpuHeavy = (s.top_cpu || []).filter((p) => p.cpu_pct >= 3).slice(0, 2);
  const ramHeavy = (s.top_ram || []).slice(0, 2);

  if (!cpuHeavy.length && !ramHeavy.length) {
    const load =
      s.cpu_load_pct != null ? `CPU is about ${s.cpu_load_pct} percent` : null;
    const ram =
      s.ram_used_pct != null ? `RAM about ${s.ram_used_pct} percent` : null;
    const machine = [load, ram].filter(Boolean).join(" and ");
    return machine
      ? `${machine}, and nothing looks like a heavy hog`
      : "Nothing looks like a heavy CPU or RAM hog right now";
  }

  const bits = [];
  if (cpuHeavy.length === 1) {
    bits.push(
      `${speakProcName(cpuHeavy[0].name)} is hottest on CPU at about ${cpuHeavy[0].cpu_pct} percent`
    );
  } else if (cpuHeavy.length >= 2) {
    bits.push(
      `${speakProcName(cpuHeavy[0].name)} and ${speakProcName(cpuHeavy[1].name)} are hottest on CPU`
    );
  }

  if (ramHeavy.length) {
    const sameAsCpu =
      cpuHeavy[0] &&
      ramHeavy[0].name.toLowerCase() === cpuHeavy[0].name.toLowerCase();
    const ramProc = sameAsCpu && ramHeavy[1] ? ramHeavy[1] : ramHeavy[0];
    if (!sameAsCpu || ramHeavy[1]) {
      bits.push(
        `${speakProcName(ramProc.name)} is heaviest on RAM at about ${speakMem(ramProc.mem_mb)}`
      );
    } else if (!bits.length) {
      bits.push(
        `${speakProcName(ramProc.name)} is heaviest on RAM at about ${speakMem(ramProc.mem_mb)}`
      );
    }
  }

  // Single sentence, no "." until the end — TTS sanitize keeps only first sentence.
  return bits.join(", and ");
}

export function formatTopProcesses(s) {
  if (!s?.ok) {
    return `Live top-process lookup failed: ${s?.error || "unavailable"}.`;
  }
  const bits = [
    "Live process load (authoritative for what is slowing the PC):",
    `Overall CPU ${s.cpu_load_pct ?? "?"}%, RAM ${s.ram_used_gb}/${s.ram_total_gb} GB (${s.ram_used_pct ?? "?"}%).`,
  ];
  if (s.top_cpu?.length) {
    bits.push(
      "Top CPU: " +
        s.top_cpu
          .map((p) => `${p.name} ${p.cpu_pct}% (${p.mem_mb} MB)`)
          .join("; ") +
        "."
    );
  }
  if (s.top_ram?.length) {
    bits.push(
      "Top RAM: " +
        s.top_ram.map((p) => `${p.name} ${p.mem_mb} MB`).join("; ") +
        "."
    );
  }
  bits.push(
    "Name the top one or two offenders in one short spoken sentence. Never say you cannot see what is slowing the PC."
  );
  return bits.join(" ");
}

export function looksLikeSlowPcQuestion(text) {
  const t = String(text || "");
  // Dashboard turn latency uses "slowest stage" — leave those alone.
  if (
    /\b(slowest|longest)\s+stage\b/i.test(t) ||
    /\b(stage|turn)\s+(latency|timing|took)\b/i.test(t)
  ) {
    return false;
  }
  return /\b(slowing(\s+.{0,24})?\bdown\b|slowed\s+down|running\s+slow|(pc|computer|machine|laptop)\s+(is\s+)?(so\s+)?slow|so\s+slow|lag(ging|gy)\b|hogging|what'?s\s+(using|eating|taking|killing|slowing)|what\s+is\s+(using|eating|taking|killing|slowing)|task\s*manager|high\s+cpu|cpu\s+hog|memory\s+hog|ram\s+hog|why\s+is\s+(my\s+)?(pc|computer|machine|laptop)\s+(so\s+)?slow|resource\s+(usage|hog)|what'?s\s+eating\s+(my\s+)?(cpu|ram|memory))\b/i.test(
    t
  );
}

export const PC_STATS_TOOL_DEF = {
  type: "function",
  function: {
    name: "get_pc_stats",
    description:
      "Read this Windows PC's live specs and load: RAM total/used, RAM speed (MT/s) and DDR type, CPU name/load, GPU name/temp, disk free space, and top windowed apps by RAM. Use for questions about memory, RAM speed, DDR, CPU, GPU, drives, or PC specs.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
};

export const TOP_PROCESSES_TOOL_DEF = {
  type: "function",
  function: {
    name: "get_top_processes",
    description:
      "Sample which Windows processes are using the most CPU and RAM right now. Use for what's slowing my PC, lagging, hogging CPU/RAM, what's using resources, or task-manager style questions.",
    parameters: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          description: "How many processes per list (3–8, default 5)",
        },
      },
      additionalProperties: false,
    },
  },
};

export async function runPcStatsTool() {
  return fetchPcStats();
}

export async function runTopProcessesTool(args = {}) {
  return fetchTopProcesses({ limit: args.limit });
}
