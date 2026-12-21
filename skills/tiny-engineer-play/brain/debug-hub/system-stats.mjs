/**
 * Host machine stats (CPU, memory, disk, network) for the debug dashboard.
 * Windows: one PowerShell CIM sample; rates from deltas between polls.
 */
import { execFile } from "node:child_process";
import os from "node:os";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const PS = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
function Sanitize([string]$s) {
  if ($null -eq $s) { return '' }
  # Strip C0 controls — window titles can embed them and break ConvertTo-Json / JSON.parse.
  return ([regex]::Replace([string]$s, '[\u0000-\u001F\u007F]', ' ')).Trim()
}
$cpu = 0
$cpuName = ''
$cpuCores = 0
try {
  $procs = @(Get-CimInstance Win32_Processor)
  $cpu = [math]::Round(($procs | Measure-Object -Property LoadPercentage -Average).Average, 1)
  $cpuName = Sanitize ([string]($procs[0].Name))
  $cpuCores = [int](($procs | Measure-Object -Property NumberOfLogicalProcessors -Sum).Sum)
} catch {}
$os = Get-CimInstance Win32_OperatingSystem
$osName = Sanitize ([string]$os.Caption)
$memTotal = [int64]$os.TotalVisibleMemorySize * 1024
$memFree = [int64]$os.FreePhysicalMemory * 1024
$disks = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object {
  [ordered]@{
    id = Sanitize ([string]$_.DeviceID)
    label = Sanitize ([string]($_.VolumeName))
    size = [int64]$_.Size
    free = [int64]$_.FreeSpace
  }
})
$nets = @()
try {
  $nets = @(Get-NetAdapter -Physical | Where-Object { $_.Status -eq 'Up' } | Select-Object -First 6 | ForEach-Object {
    $s = Get-NetAdapterStatistics -Name $_.Name -ErrorAction SilentlyContinue
    [ordered]@{
      name = Sanitize ([string]$_.Name)
      recv = [int64]($s.ReceivedBytes)
      sent = [int64]($s.SentBytes)
      link = Sanitize ([string]$_.LinkSpeed)
    }
  })
} catch {}
$apps = @()
try {
  $apps = @(
    Get-Process |
      Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } |
      Sort-Object WorkingSet64 -Descending |
      Select-Object -First 24 |
      ForEach-Object {
        $title = Sanitize ([string]$_.MainWindowTitle)
        if ($title.Length -gt 72) { $title = $title.Substring(0, 69) + '...' }
        [ordered]@{
          name = Sanitize ([string]$_.ProcessName)
          title = $title
          pid = [int]$_.Id
          mem = [int64]$_.WorkingSet64
          cpuSec = $(try { [double]$_.CPU } catch { 0 })
        }
      }
  )
} catch {}
# Memory by program: every process grouped by name (Chrome = all its helpers),
# not just windowed apps, so the biggest RAM users show up.
$memProcs = @()
try {
  $memProcs = @(
    Get-Process | Group-Object ProcessName | ForEach-Object {
      $sum = ($_.Group | Measure-Object -Property WorkingSet64 -Sum).Sum
      [ordered]@{
        name = Sanitize ([string]$_.Name)
        mem = [int64]$sum
        count = [int]$_.Count
      }
    } | Sort-Object { $_.mem } -Descending | Select-Object -First 8
  )
} catch {}
# Physical DIMM speed / type (Win32_PhysicalMemory). ConfiguredClockSpeed is the
# running rate; Speed is the module rating. Both are mega-transfers (MT/s).
$ramSticks = @()
try {
  $typeMap = @{
    20 = 'DDR'; 21 = 'DDR2'; 24 = 'DDR3'; 26 = 'DDR4'; 34 = 'DDR5'
  }
  $ramSticks = @(Get-CimInstance Win32_PhysicalMemory | ForEach-Object {
    $cap = [int64]$_.Capacity
    $spd = 0
    $cfg = 0
    try { $spd = [int]$_.Speed } catch {}
    try { $cfg = [int]$_.ConfiguredClockSpeed } catch {}
    $code = 0
    try { $code = [int]$_.SMBIOSMemoryType } catch {}
    $kind = if ($typeMap.ContainsKey($code)) { $typeMap[$code] } else { '' }
    [ordered]@{
      capacity = $cap
      speed = $spd
      configured = $cfg
      type = Sanitize $kind
      manufacturer = Sanitize ([string]$_.Manufacturer)
    }
  })
} catch {}
$boardManufacturer = ''
$boardProduct = ''
$boardVersion = ''
try {
  $board = Get-CimInstance Win32_BaseBoard | Select-Object -First 1
  if ($board) {
    $boardManufacturer = Sanitize ([string]$board.Manufacturer)
    $boardProduct = Sanitize ([string]$board.Product)
    $boardVersion = Sanitize ([string]$board.Version)
  }
} catch {}
# SMBIOS connectors / expansion slots (I/O panel + headers + PCIe/M.2).
$boardPorts = @()
try {
  $boardPorts = @(Get-CimInstance Win32_PortConnector | ForEach-Object {
    $ext = Sanitize ([string]$_.ExternalReferenceDesignator)
    $inn = Sanitize ([string]$_.InternalReferenceDesignator)
    $label = if ($ext) { $ext } elseif ($inn) { $inn } else { '' }
    if (-not $label) { return }
    [ordered]@{
      label = $label
      portType = $(try { [int]$_.PortType } catch { 0 })
    }
  })
} catch {}
$boardSlots = @()
try {
  $boardSlots = @(Get-CimInstance Win32_SystemSlot | ForEach-Object {
    $name = Sanitize ([string]$_.SlotDesignation)
    if (-not $name) { return }
    $usage = 0
    try { $usage = [int]$_.CurrentUsage } catch {}
    [ordered]@{
      name = $name
      # SMBIOS: 3 = available, 4 = in use
      inUse = [bool]($usage -eq 4)
    }
  })
} catch {}
$cpuExtClock = 0
try {
  $cpuExtClock = [int]((Get-CimInstance Win32_Processor | Select-Object -First 1).ExtClock)
} catch {}
# -Depth keeps nested disk/net/app objects; wrap singles so JSON stays arrays.
$payload = [ordered]@{
  cpu = $cpu
  cpuName = $cpuName
  cpuCores = $cpuCores
  osName = $osName
  memTotal = $memTotal
  memFree = $memFree
  disks = @($disks)
  nets = @($nets)
  apps = @($apps)
  memProcs = @($memProcs)
  ramSticks = @($ramSticks)
  boardManufacturer = $boardManufacturer
  boardProduct = $boardProduct
  boardVersion = $boardVersion
  boardPorts = @($boardPorts)
  boardSlots = @($boardSlots)
  cpuExtClock = $cpuExtClock
  hostname = Sanitize ([string]$env:COMPUTERNAME)
  t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
}
($payload | ConvertTo-Json -Compress -Depth 6)
`.trim();

/** @type {null | object} */
let prev = null;
/** @type {null | object} */
let latest = null;
/** @type {number[]} */
const cpuHist = [];
/** @type {number[]} */
const memHist = [];
/** @type {number[]} */
const netRecvHist = [];
/** @type {number[]} */
const netSentHist = [];
/** @type {number[]} */
const gpuTempHist = [];
const HIST = 36;

/** @type {null | { name: string, tempC: number }} */
let lastGpu = null;

function pushHist(arr, v, { clamp100 = false } = {}) {
  let n = Number(v) || 0;
  if (n < 0) n = 0;
  if (clamp100) n = Math.min(100, n);
  arr.push(n);
  while (arr.length > HIST) arr.shift();
}

function fmtRate(bytesPerSec) {
  const n = Number(bytesPerSec) || 0;
  if (n < 1024) return `${Math.round(n)} B/s`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB/s`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB/s`;
}

/** PowerShell ConvertTo-Json may unwrap a 1-element array into an object. */
function asArray(v) {
  if (Array.isArray(v)) return v;
  if (v && typeof v === "object") return [v];
  return [];
}

function scrubJsonText(text) {
  // Last-resort: drop literal control chars that PS still emitted inside strings.
  return String(text || "").replace(/[\u0000-\u001F\u007F]/g, " ");
}

async function sampleRaw() {
  // Prefer CIM sample; fall back to Node os for memory if PS fails.
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", PS],
      { windowsHide: true, timeout: 12000, maxBuffer: 2 * 1024 * 1024 }
    );
    const raw = JSON.parse(scrubJsonText(stdout));
    raw.disks = asArray(raw.disks);
    raw.nets = asArray(raw.nets);
    raw.apps = asArray(raw.apps);
    raw.ramSticks = asArray(raw.ramSticks);
    raw.memProcs = asArray(raw.memProcs);
    raw.boardPorts = asArray(raw.boardPorts);
    raw.boardSlots = asArray(raw.boardSlots);
    return raw;
  } catch {
    const total = os.totalmem();
    const free = os.freemem();
    return {
      cpu: null,
      memTotal: total,
      memFree: free,
      disks: [],
      nets: [],
      apps: [],
      hostname: os.hostname(),
      t: Date.now(),
    };
  }
}

async function sampleGpu() {
  try {
    const { stdout } = await execFileAsync(
      "nvidia-smi",
      [
        "--query-gpu=name,temperature.gpu",
        "--format=csv,noheader,nounits",
      ],
      { windowsHide: true, timeout: 4000 }
    );
    const line = String(stdout || "")
      .trim()
      .split(/\r?\n/)
      .find(Boolean);
    if (!line) return lastGpu;
    const parts = line.split(",").map((p) => p.trim());
    const name = parts[0] || "GPU";
    const tempC = Number(parts[1]);
    if (!Number.isFinite(tempC)) return lastGpu;
    lastGpu = { name, tempC };
    return lastGpu;
  } catch {
    return lastGpu;
  }
}

export function getSystemStatsCached() {
  return latest;
}

export async function refreshSystemStats() {
  const [raw, gpu] = await Promise.all([sampleRaw(), sampleGpu()]);
  const t = Number(raw.t) || Date.now();
  const memTotal = Number(raw.memTotal) || os.totalmem();
  const memFree = Number(raw.memFree) || os.freemem();
  const memUsed = Math.max(0, memTotal - memFree);
  const memPct = memTotal > 0 ? (memUsed / memTotal) * 100 : 0;

  let cpu = raw.cpu;
  if (cpu == null || !Number.isFinite(Number(cpu))) {
    // crude fallback from load — Windows often 0; keep previous
    cpu = prev?.cpu ?? 0;
  } else {
    cpu = Number(cpu);
  }

  const disks = (Array.isArray(raw.disks) ? raw.disks : [])
    .filter((d) => Number(d.size) > 0)
    .map((d) => {
      const size = Number(d.size) || 0;
      const free = Number(d.free) || 0;
      const used = Math.max(0, size - free);
      return {
        id: String(d.id || "?"),
        label: String(d.label || ""),
        size,
        free,
        used,
        usedPct: size > 0 ? (used / size) * 100 : 0,
      };
    });

  const netsIn = Array.isArray(raw.nets) ? raw.nets : [];
  const dtSec =
    prev && prev.t ? Math.max(0.5, (t - prev.t) / 1000) : null;
  const nets = netsIn.map((n) => {
    const name = String(n.name || "nic");
    const recv = Number(n.recv) || 0;
    const sent = Number(n.sent) || 0;
    const prevN = prev?.netsByName?.[name];
    let recvRate = 0;
    let sentRate = 0;
    if (dtSec && prevN) {
      recvRate = Math.max(0, (recv - prevN.recv) / dtSec);
      sentRate = Math.max(0, (sent - prevN.sent) / dtSec);
    }
    return {
      name,
      link: String(n.link || ""),
      recv,
      sent,
      recvRate,
      sentRate,
      recvRateLabel: fmtRate(recvRate),
      sentRateLabel: fmtRate(sentRate),
      up: true,
    };
  });

  pushHist(cpuHist, cpu, { clamp100: true });
  pushHist(memHist, memPct, { clamp100: true });

  const gpuTempC = gpu && Number.isFinite(gpu.tempC) ? gpu.tempC : null;
  const gpuName = gpu?.name || null;
  if (gpuTempC != null) {
    // Gauge fill: map ~20–100°C onto 0–100 for the ring
    pushHist(gpuTempHist, Math.max(0, Math.min(100, ((gpuTempC - 20) / 80) * 100)), {
      clamp100: true,
    });
  }

  const totalRecvRate = nets.reduce((a, n) => a + (n.recvRate || 0), 0);
  const totalSentRate = nets.reduce((a, n) => a + (n.sentRate || 0), 0);
  // Only push after we have a real delta sample (second poll onward)
  if (dtSec) {
    pushHist(netRecvHist, totalRecvRate);
    pushHist(netSentHist, totalSentRate);
  }

  const netsByName = Object.fromEntries(
    nets.map((n) => [n.name, { recv: n.recv, sent: n.sent }])
  );

  const logicalCores = Math.max(1, Number(raw.cpuCores) || os.cpus()?.length || 1);
  const appsCpuByPid = {};
  const apps = (Array.isArray(raw.apps) ? raw.apps : [])
    .map((a) => {
      const pid = Number(a.pid) || 0;
      const cpuSec = Number(a.cpuSec);
      let cpuPct = null;
      if (pid > 0 && Number.isFinite(cpuSec) && cpuSec >= 0) {
        appsCpuByPid[pid] = cpuSec;
        const prevSec = prev?.appsCpuByPid?.[pid];
        if (dtSec && prevSec != null && cpuSec >= prevSec) {
          cpuPct = Math.min(
            100,
            Math.round(((cpuSec - prevSec) / (dtSec * logicalCores)) * 1000) / 10
          );
        }
      }
      return {
        name: String(a.name || "app"),
        title: String(a.title || ""),
        pid,
        mem: Number(a.mem) || 0,
        cpuPct,
      };
    })
    .filter((a) => a.name);

  const ramSticks = (Array.isArray(raw.ramSticks) ? raw.ramSticks : [])
    .map((r) => {
      const capacity = Number(r.capacity) || 0;
      const speed = Number(r.speed) || 0;
      const configured = Number(r.configured) || 0;
      return {
        capacity,
        capacityGb: capacity > 0 ? Math.round((capacity / 1024 ** 3) * 10) / 10 : 0,
        speedMTs: speed > 0 ? speed : null,
        configuredMTs: configured > 0 ? configured : null,
        type: String(r.type || "").trim() || null,
        manufacturer: String(r.manufacturer || "").trim() || null,
      };
    })
    .filter((r) => r.capacity > 0 || r.speedMTs || r.configuredMTs);
  const ramConfigured = ramSticks
    .map((r) => r.configuredMTs)
    .filter((n) => n != null);
  const ramRated = ramSticks.map((r) => r.speedMTs).filter((n) => n != null);
  const ramTypes = [
    ...new Set(ramSticks.map((r) => r.type).filter(Boolean)),
  ];

  latest = {
    ok: true,
    hostname: String(raw.hostname || os.hostname()),
    platform: os.platform(),
    osName: String(raw.osName || ""),
    cpu,
    cpuName: String(raw.cpuName || "").trim() || null,
    cpuCores: Number(raw.cpuCores) || os.cpus()?.length || null,
    boardManufacturer: String(raw.boardManufacturer || "").trim() || null,
    boardProduct: String(raw.boardProduct || "").trim() || null,
    boardVersion: String(raw.boardVersion || "").trim() || null,
    boardPorts: (Array.isArray(raw.boardPorts) ? raw.boardPorts : asArray(raw.boardPorts))
      .map((p) => ({
        label: String(p?.label || "").trim(),
        portType: Number(p?.portType) || 0,
      }))
      .filter((p) => p.label),
    boardSlots: (Array.isArray(raw.boardSlots) ? raw.boardSlots : asArray(raw.boardSlots))
      .map((s) => ({
        name: String(s?.name || "").trim(),
        inUse: Boolean(s?.inUse),
      }))
      .filter((s) => s.name),
    cpuExtClockMhz:
      Number(raw.cpuExtClock) > 0 ? Number(raw.cpuExtClock) : null,
    memTotal,
    memFree,
    memUsed,
    memPct,
    ramSticks,
    memProcs: asArray(raw.memProcs)
      .map((p) => ({
        name: String(p?.name || "").trim(),
        mem: Number(p?.mem) || 0,
        count: Number(p?.count) || 1,
      }))
      .filter((p) => p.name && p.mem > 0),
    ramConfiguredMTs: ramConfigured.length
      ? Math.max(...ramConfigured)
      : null,
    ramRatedMTs: ramRated.length ? Math.max(...ramRated) : null,
    ramType: ramTypes[0] || null,
    gpuTempC,
    gpuName,
    gpuGaugePct:
      gpuTempC != null
        ? Math.max(0, Math.min(100, ((gpuTempC - 20) / 80) * 100))
        : null,
    disks,
    nets,
    apps,
    netRecvRate: totalRecvRate,
    netSentRate: totalSentRate,
    netRecvRateLabel: fmtRate(totalRecvRate),
    netSentRateLabel: fmtRate(totalSentRate),
    cpuHist: [...cpuHist],
    memHist: [...memHist],
    gpuTempHist: [...gpuTempHist],
    netRecvHist: [...netRecvHist],
    netSentHist: [...netSentHist],
    t,
  };
  prev = { t, cpu, netsByName, appsCpuByPid };
  return latest;
}
