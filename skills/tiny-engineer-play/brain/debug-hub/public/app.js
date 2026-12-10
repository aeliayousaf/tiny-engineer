const STAGE_ORDER = [
  "wake",
  "listening",
  "stt",
  "command",
  "eyes_capture",
  "eyes_analyze",
  "brain",
  "tools",
  "answer",
  "cursor",
  "anim",
  "speak",
  "tts",
  "play",
  "done",
  "error",
];

const STAGE_LABELS = {
  wake: "Wake",
  listening: "Listening",
  stt: "STT",
  command: "Command",
  eyes_capture: "Snapshot",
  eyes_analyze: "Vision",
  brain: "ChatGPT",
  tools: "Tools",
  answer: "Answer",
  cursor: "Cursor",
  anim: "Anim",
  speak: "Speak",
  tts: "ElevenLabs",
  play: "Play",
  done: "Done",
  error: "Error",
};

const STAGE_ICONS = {
  wake: "⚡",
  listening: "🎙",
  stt: "〰",
  command: "💬",
  eyes_capture: "📷",
  eyes_analyze: "👁",
  brain: "◈",
  tools: "⚙",
  answer: "✦",
  cursor: "⌘",
  anim: "🤸",
  speak: "🗣",
  tts: "🔊",
  play: "▶",
  done: "✓",
  error: "!",
};

const GAUGE_CIRC = 2 * Math.PI * 38;

/** Jarvis-style multi-ring HUD into each `.gauge-ring` (keeps `.value` at r=38). */
function initHudGauges() {
  document.querySelectorAll("svg.gauge-ring").forEach((svg, i) => {
    const glowId = `gglow-${i}`;
    const ticks = [];
    for (let a = 0; a < 360; a += 5) {
      const rad = (a * Math.PI) / 180;
      const major = a % 30 === 0;
      const mid = !major && a % 15 === 0;
      const rOuter = 46.6;
      const rInner = major ? 42.2 : mid ? 43.4 : 44.6;
      const x1 = (48 + rInner * Math.cos(rad)).toFixed(2);
      const y1 = (48 + rInner * Math.sin(rad)).toFixed(2);
      const x2 = (48 + rOuter * Math.cos(rad)).toFixed(2);
      const y2 = (48 + rOuter * Math.sin(rad)).toFixed(2);
      const cls = major ? "hud-tick major" : mid ? "hud-tick mid" : "hud-tick";
      ticks.push(
        `<line class="${cls}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" />`
      );
    }
    svg.setAttribute("viewBox", "0 0 96 96");
    svg.innerHTML = `
      <defs>
        <filter id="${glowId}" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur in="SourceGraphic" stdDeviation="1.4" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <circle class="hud-rim" cx="48" cy="48" r="46.9" />
      <circle class="hud-rim-soft" cx="48" cy="48" r="45.2" />
      <g class="hud-ticks">${ticks.join("")}</g>
      <circle class="hud-dash" cx="48" cy="48" r="43.4" />
      <circle class="hud-seg" cx="48" cy="48" r="43.4"
        pathLength="100" stroke-dasharray="22 78" stroke-dashoffset="12" />
      <circle class="hud-seg thin" cx="48" cy="48" r="41.2"
        pathLength="100" stroke-dasharray="10 90" stroke-dashoffset="-38" />
      <circle class="hud-seg thin alt" cx="48" cy="48" r="41.2"
        pathLength="100" stroke-dasharray="6 94" stroke-dashoffset="-72" />
      <circle class="track" cx="48" cy="48" r="38" />
      <circle class="value" cx="48" cy="48" r="38" filter="url(#${glowId})" />
      <circle class="hud-inner" cx="48" cy="48" r="31.8" />
      <circle class="hud-inner-dash" cx="48" cy="48" r="28.6" />
      <circle class="hud-core" cx="48" cy="48" r="22.4" />
      <circle class="hud-bezel" cx="48" cy="48" r="22.4"
        pathLength="100" stroke-dasharray="14 86" stroke-dashoffset="8" />
      <circle class="hud-bezel alt" cx="48" cy="48" r="22.4"
        pathLength="100" stroke-dasharray="9 91" stroke-dashoffset="-55" />
      <path class="hud-cap" d="M 70.5 16.8 A 36 36 0 0 1 79.2 26.2" />
      <path class="hud-cap" d="M 25.5 79.2 A 36 36 0 0 1 16.8 69.8" />
      <circle class="hud-node" cx="79.2" cy="26.2" r="1.35" />
      <circle class="hud-node" cx="16.8" cy="69.8" r="1.35" />
    `;
    const value = svg.querySelector(".value");
    if (value) {
      value.style.strokeDasharray = String(GAUGE_CIRC);
      value.style.strokeDashoffset = String(GAUGE_CIRC);
    }
  });
}

const JARVIS_CORE = [
  "wake",
  "listening",
  "stt",
  "command",
  "brain",
  "answer",
  "tts",
  "play",
  "done",
];
const CURSOR_CORE = ["cursor", "anim", "tts", "play", "done"];
const SPEAK_CORE = ["speak", "tts", "play", "done"];

function stageLabel(id, stage) {
  if (id === "tts") {
    const p = stage?.detail?.provider;
    if (p === "openai") return "OpenAI TTS";
    if (p === "elevenlabs" || stage?.detail?.elevenlabs) return "ElevenLabs";
    return "TTS";
  }
  if (id === "anim" && stage?.detail?.pose) {
    return `Anim · ${stage.detail.pose}`;
  }
  return STAGE_LABELS[id] || id;
}

function turnSource(turn) {
  const s = String(turn?.source || "").toLowerCase();
  if (s === "cursor" || s === "speak" || s === "jarvis") return s;
  const id = String(turn?.id || "");
  if (id.startsWith("cursor-")) return "cursor";
  if (id.startsWith("speak-")) return "speak";
  return "jarvis";
}

function fmtUsd(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return "—";
  if (x === 0) return "$0";
  if (x < 0.0001) return `$${x.toExponential(2)}`;
  if (x < 0.01) return `$${x.toFixed(5)}`;
  return `$${x.toFixed(4)}`;
}

function fmtInt(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return "—";
  return Math.round(x).toLocaleString();
}

function emptySpend() {
  return { chatgpt: null, elevenlabs: null, openai_tts: null };
}

/** Rough Creator-plan estimate; matches speak.mjs / ELEVENLABS_USD_PER_1K_CREDITS. */
const EL_USD_PER_1K_CREDITS = 0.22;

function estimateElevenUsd(el) {
  if (!el || typeof el !== "object") return 0;
  if (Number.isFinite(Number(el.usd))) return Number(el.usd);
  const credits = Number(el.character_cost) || Number(el.characters) || 0;
  return Math.round((credits / 1000) * EL_USD_PER_1K_CREDITS * 1e6) / 1e6;
}

function mergeSpend(turn, detail) {
  if (!turn.spend) turn.spend = emptySpend();
  if (!detail || typeof detail !== "object") return;
  if (detail.chatgpt && typeof detail.chatgpt === "object") {
    turn.spend.chatgpt = { ...detail.chatgpt };
  }
  if (detail.elevenlabs && typeof detail.elevenlabs === "object") {
    const prev = turn.spend.elevenlabs || {
      characters: 0,
      character_cost: 0,
      usd: 0,
      calls: 0,
    };
    const addUsd = estimateElevenUsd(detail.elevenlabs);
    turn.spend.elevenlabs = {
      characters: (prev.characters || 0) + (Number(detail.elevenlabs.characters) || 0),
      character_cost:
        (prev.character_cost || 0) +
        (Number(detail.elevenlabs.character_cost) || 0),
      usd: Math.round(((Number(prev.usd) || 0) + addUsd) * 1e6) / 1e6,
      calls: (prev.calls || 0) + 1,
      model: detail.elevenlabs.model || prev.model || null,
      request_id: detail.elevenlabs.request_id || prev.request_id || null,
    };
  }
  if (detail.openai_tts && typeof detail.openai_tts === "object") {
    const prev = turn.spend.openai_tts || { characters: 0, calls: 0 };
    turn.spend.openai_tts = {
      characters:
        (prev.characters || 0) + (Number(detail.openai_tts.characters) || 0),
      calls: (prev.calls || 0) + 1,
      model: detail.openai_tts.model || prev.model || null,
      voice: detail.openai_tts.voice || prev.voice || null,
    };
  }
}

const OPTIONAL = new Set(["eyes_capture", "eyes_analyze", "tools"]);

/** @type {Map<string, any>} */
let turns = new Map();
let currentTurnId = null;
let selectedTurnId = null;
/** When true, new turns replace the diagram automatically. */
let followLive = true;
let recentEvents = [];
/** @type {any} */
let ledger = null;
/** @type {any} */
let elevenlabsQuota = null;

const el = {
  conn: document.getElementById("conn"),
  clock: document.getElementById("clock"),
  hero: document.getElementById("hero"),
  flow: document.getElementById("flow"),
  flowTitle: document.getElementById("flowTitle"),
  idleHint: document.getElementById("idleHint"),
  sourceBadge: document.getElementById("sourceBadge"),
  question: document.getElementById("question"),
  answer: document.getElementById("answer"),
  turnTotal: document.getElementById("turnTotal"),
  heroTotal: document.querySelector(".hero-total"),
  spendChatgpt: document.getElementById("spendChatgpt"),
  spendEleven: document.getElementById("spendEleven"),
  totalsToday: document.getElementById("totalsToday"),
  totalsWeek: document.getElementById("totalsWeek"),
  spendLog: document.getElementById("spendLog"),
  timings: document.querySelector("#timings tbody"),
  timingBars: document.getElementById("timingBars"),
  log: document.getElementById("log"),
  turnStrip: document.getElementById("turnStrip"),
  historyTotalUsd: document.getElementById("historyTotalUsd"),
  historyTotal: document.getElementById("historyTotal"),
  spendGraph: document.getElementById("spendGraph"),
  spendGraphAxis: document.getElementById("spendGraphAxis"),
  clearBtn: document.getElementById("clearBtn"),
  resetSpendBtn: document.getElementById("resetSpendBtn"),
  themeBtn: document.getElementById("themeBtn"),
  talkModeBtn: document.getElementById("talkModeBtn"),
  talkModeLabel: document.getElementById("talkModeLabel"),
  talkModeIco: document.getElementById("talkModeIco"),
  ttsProviderBtn: document.getElementById("ttsProviderBtn"),
  ttsProviderLabel: document.getElementById("ttsProviderLabel"),
  ttsProviderIco: document.getElementById("ttsProviderIco"),
  opacityCtl: document.getElementById("opacityCtl"),
  opacityRange: document.getElementById("opacityRange"),
  opacityVal: document.getElementById("opacityVal"),
  core: document.getElementById("core"),
  coreIco: document.getElementById("coreIco"),
  coreName: document.getElementById("coreName"),
  heroStatus: document.getElementById("heroStatus"),
  wave: document.getElementById("wave"),
  activityStage: document.getElementById("activityStage"),
  cameraBtn: document.getElementById("cameraBtn"),
  cameraBtnLabel: document.getElementById("cameraBtnLabel"),
  cameraStage: document.getElementById("cameraStage"),
  cameraPreview: document.getElementById("cameraPreview"),
  cameraSnap: document.getElementById("cameraSnap"),
  cameraSnapBadge: document.getElementById("cameraSnapBadge"),
  cameraIdle: document.getElementById("cameraIdle"),
  gaugeLatencyVal: document.getElementById("gaugeLatencyVal"),
  gaugeTokensVal: document.getElementById("gaugeTokensVal"),
  gaugeCreditsVal: document.getElementById("gaugeCreditsVal"),
  hostName: document.getElementById("hostName"),
  mCpuVal: document.getElementById("mCpuVal"),
  mMemVal: document.getElementById("mMemVal"),
  mGpuVal: document.getElementById("mGpuVal"),
  cpuSpark: document.getElementById("cpuSpark"),
  memSpark: document.getElementById("memSpark"),
  diskList: document.getElementById("diskList"),
  netList: document.getElementById("netList"),
  netGraph: document.getElementById("netGraph"),
  netLive: document.getElementById("netLive"),
  appList: document.getElementById("appList"),
  appCount: document.getElementById("appCount"),
};

/** @type {null | object} */
let systemStats = null;

function setGauge(name, pct, label) {
  const g = document.querySelector(`.gauge[data-gauge="${name}"] .value`);
  if (g) {
    const p = Math.max(0, Math.min(1, pct));
    g.style.strokeDasharray = String(GAUGE_CIRC);
    g.style.strokeDashoffset = String(GAUGE_CIRC * (1 - p));
  }
  if (name === "latency" && el.gaugeLatencyVal) el.gaugeLatencyVal.textContent = label;
  if (name === "tokens" && el.gaugeTokensVal) el.gaugeTokensVal.textContent = label;
  if (name === "credits" && el.gaugeCreditsVal) el.gaugeCreditsVal.textContent = label;
}

function setMachineGauge(name, pct, label, { title, heat } = {}) {
  const wrap = document.querySelector(`.gauge[data-mgauge="${name}"]`);
  const g = wrap?.querySelector(".value");
  if (g) {
    const p = Math.max(0, Math.min(1, pct));
    g.style.strokeDasharray = String(GAUGE_CIRC);
    g.style.strokeDashoffset = String(GAUGE_CIRC * (1 - p));
  }
  if (wrap && heat !== undefined) {
    wrap.classList.toggle("warm", heat === "warm");
    wrap.classList.toggle("hot", heat === "hot");
  }
  if (name === "cpu" && el.mCpuVal) el.mCpuVal.textContent = label;
  if (name === "mem" && el.mMemVal) el.mMemVal.textContent = label;
  if (name === "gpu" && el.mGpuVal) {
    el.mGpuVal.textContent = label;
    if (title) el.mGpuVal.title = title;
  }
}

function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${Math.round(v)} B`;
  if (v < 1024 ** 2) return `${(v / 1024).toFixed(0)} KB`;
  if (v < 1024 ** 3) return `${(v / 1024 ** 2).toFixed(1)} MB`;
  return `${(v / 1024 ** 3).toFixed(1)} GB`;
}

function drawSpark(svg, hist, className) {
  if (!svg) return;
  const pts = Array.isArray(hist) ? hist : [];
  svg.classList.toggle("mem", className === "mem");
  if (pts.length < 2) {
    svg.innerHTML = "";
    return;
  }
  const w = 120;
  const h = 36;
  const pad = 2;
  const step = (w - pad * 2) / (pts.length - 1);
  const coords = pts
    .map((v, i) => {
      const x = pad + i * step;
      const y = h - pad - (Math.max(0, Math.min(100, v)) / 100) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  svg.innerHTML = `<polyline points="${coords}" />`;
}

function seriesPath(pts, w, h, pad, max) {
  const n = pts.length;
  if (n < 2 || max <= 0) return "";
  const step = (w - pad * 2) / (n - 1);
  return pts
    .map((v, i) => {
      const x = pad + i * step;
      const y = h - pad - (Math.max(0, Number(v) || 0) / max) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

function seriesArea(pts, w, h, pad, max) {
  const line = seriesPath(pts, w, h, pad, max);
  if (!line) return "";
  const step = (w - pad * 2) / (pts.length - 1);
  const x0 = pad;
  const x1 = pad + (pts.length - 1) * step;
  const base = h - pad;
  return `${x0.toFixed(1)},${base} ${line} ${x1.toFixed(1)},${base}`;
}

function drawNetGraph(svg, recvHist, sentHist) {
  if (!svg) return;
  const down = Array.isArray(recvHist) ? recvHist : [];
  const up = Array.isArray(sentHist) ? sentHist : [];
  if (down.length < 2 && up.length < 2) {
    svg.innerHTML = "";
    return;
  }
  const w = 240;
  const h = 72;
  const pad = 4;
  const peak = Math.max(1024, ...down, ...up); // at least 1 KB/s scale
  const grid = [0.25, 0.5, 0.75]
    .map((f) => {
      const y = h - pad - f * (h - pad * 2);
      return `<line x1="${pad}" x2="${w - pad}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" />`;
    })
    .join("");
  const areaDown = seriesArea(down, w, h, pad, peak);
  const areaUp = seriesArea(up, w, h, pad, peak);
  const lineDown = seriesPath(down, w, h, pad, peak);
  const lineUp = seriesPath(up, w, h, pad, peak);
  svg.innerHTML = `<g class="grid">${grid}</g>
    ${areaDown ? `<polygon class="area-down" points="${areaDown}" />` : ""}
    ${areaUp ? `<polygon class="area-up" points="${areaUp}" />` : ""}
    ${lineDown ? `<polyline class="line-down" points="${lineDown}" />` : ""}
    ${lineUp ? `<polyline class="line-up" points="${lineUp}" />` : ""}`;
}

function renderMachine() {
  const s = systemStats;
  if (!s || !s.ok) {
    if (el.hostName) el.hostName.textContent = "—";
    setMachineGauge("cpu", 0, "—");
    setMachineGauge("mem", 0, "—");
    setMachineGauge("gpu", 0, "—");
    if (el.diskList) el.diskList.textContent = "Sampling…";
    if (el.netList) el.netList.textContent = "—";
    if (el.appList) el.appList.textContent = "—";
    if (el.appCount) el.appCount.textContent = "";
    return;
  }
  if (el.hostName) el.hostName.textContent = s.hostname || "host";
  const cpu = Number(s.cpu) || 0;
  const memPct = Number(s.memPct) || 0;
  setMachineGauge("cpu", cpu / 100, `${cpu.toFixed(0)}%`);
  setMachineGauge(
    "mem",
    memPct / 100,
    `${memPct.toFixed(0)}%`
  );
  if (el.mMemVal) {
    el.mMemVal.title = `${fmtBytes(s.memUsed)} / ${fmtBytes(s.memTotal)}`;
  }
  if (s.gpuTempC != null && Number.isFinite(Number(s.gpuTempC))) {
    const tC = Number(s.gpuTempC);
    const heat = tC >= 80 ? "hot" : tC >= 65 ? "warm" : null;
    setMachineGauge(
      "gpu",
      (Number(s.gpuGaugePct) || 0) / 100,
      `${Math.round(tC)}°`,
      { title: s.gpuName || "GPU", heat }
    );
  } else {
    setMachineGauge("gpu", 0, "n/a", { title: "No NVIDIA GPU temp", heat: null });
  }
  drawSpark(el.cpuSpark, s.cpuHist, "cpu");
  drawSpark(el.memSpark, s.memHist, "mem");
  drawNetGraph(el.netGraph, s.netRecvHist, s.netSentHist);
  if (el.netLive) {
    el.netLive.innerHTML = `<span class="down">↓ ${escapeHtml(
      s.netRecvRateLabel || "0 B/s"
    )}</span> · <span class="up">↑ ${escapeHtml(s.netSentRateLabel || "0 B/s")}</span>`;
  }

  if (el.diskList) {
    const disks = Array.isArray(s.disks) ? s.disks : [];
    if (!disks.length) {
      el.diskList.textContent = "No disks";
    } else {
      el.diskList.innerHTML = disks
        .map((d) => {
          const pct = Math.max(0, Math.min(100, Number(d.usedPct) || 0));
          const cls = pct >= 90 ? "crit" : pct >= 75 ? "warn" : "";
          const label = d.label ? `${d.id} ${d.label}` : d.id;
          return `<div class="disk-row">
            <div class="disk-head"><span class="name">${escapeHtml(label)}</span><span class="meta">${pct.toFixed(0)}%</span></div>
            <div class="bar ${cls}"><i style="width:${pct.toFixed(1)}%"></i></div>
            <div class="meta" style="margin-top:0.2rem;font-size:0.62rem">${fmtBytes(d.free)} free · ${fmtBytes(d.size)}</div>
          </div>`;
        })
        .join("");
    }
  }

  if (el.netList) {
    const nets = Array.isArray(s.nets) ? s.nets : [];
    if (!nets.length) {
      el.netList.textContent = "No adapters";
    } else {
      el.netList.innerHTML = nets
        .map(
          (n) => `<div class="net-row">
            <div class="net-head"><span class="name">${escapeHtml(n.name)}</span><span class="link">${escapeHtml(n.link || "")}</span></div>
            <div class="net-rates"><span class="down">↓ ${escapeHtml(n.recvRateLabel || "0 B/s")}</span><span class="up">↑ ${escapeHtml(n.sentRateLabel || "0 B/s")}</span></div>
          </div>`
        )
        .join("");
    }
  }

  if (el.appList) {
    const apps = Array.isArray(s.apps) ? s.apps : [];
    if (el.appCount) {
      el.appCount.textContent = apps.length ? `(${apps.length})` : "";
    }
    if (!apps.length) {
      el.appList.textContent = "None detected";
    } else {
      el.appList.innerHTML = apps
        .map((a) => {
          const label = a.title || a.name;
          const showName = a.title && a.title !== a.name;
          return `<div class="app-row" title="${escapeHtml(a.name)} · pid ${a.pid}">
            <span class="app-name">${escapeHtml(showName ? a.name : label)}</span>
            <span class="app-mem">${fmtBytes(a.mem)}</span>
            ${showName ? `<span class="app-title">${escapeHtml(a.title)}</span>` : ""}
          </div>`;
        })
        .join("");
    }
  }
}

function fmtDuration(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n < 0) return "—";
  if (n < 1000) return `${Math.round(n)}ms`;
  if (n < 10_000) return `${(n / 1000).toFixed(1)}s`;
  return `${(n / 1000).toFixed(n < 60_000 ? 1 : 0)}s`;
}

/** Stages that are speech only — excluded from response total. */
const SPEECH_STAGES = new Set(["tts", "play", "done"]);

/** When the answer became ready (excludes TTS / spoken playback). */
function turnAnsweredAt(turn) {
  if (!turn) return null;
  if (turn.answeredAt != null) return Number(turn.answeredAt);
  const ans = turn.stages?.answer;
  if (ans?.startedAt != null) return Number(ans.startedAt);
  if (ans?.endedAt != null) return Number(ans.endedAt);
  // Reply ready just before speech synthesis begins.
  const tts = turn.stages?.tts;
  if (tts?.startedAt != null) return Number(tts.startedAt);
  return null;
}

/** Wall-clock ms from turn start until answer ready (not through spoken audio). */
function turnTotalMs(turn) {
  if (!turn?.startedAt) return null;
  const answeredAt = turnAnsweredAt(turn);
  if (answeredAt != null) return Math.max(0, answeredAt - turn.startedAt);
  // Still waiting on the answer — tick until it lands.
  if (turnTotalPending(turn)) return Math.max(0, Date.now() - turn.startedAt);
  return null;
}

function turnTotalPending(turn) {
  if (!turn?.stages) return false;
  if (turnAnsweredAt(turn) != null) return false;
  return Object.entries(turn.stages).some(
    ([id, st]) => st?.status === "active" && !SPEECH_STAGES.has(id)
  );
}

function renderTurnTotal(turn) {
  if (!el.turnTotal) return;
  const ms = turnTotalMs(turn);
  el.turnTotal.textContent = ms == null ? "—" : fmtDuration(ms);
  if (el.heroTotal) el.heroTotal.classList.toggle("live", turnTotalPending(turn));
}

function tickClock() {
  if (el.clock) {
    const d = new Date();
    el.clock.textContent = d.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }
  const turn = activeTurn();
  if (turnTotalPending(turn)) renderTurnTotal(turn);
}
tickClock();
setInterval(tickClock, 1000);

/** @type {"chatty"|"quiet"} */
let talkMode = "chatty";
let ttsProvider = "elevenlabs";

function setTalkModeUi(mode) {
  talkMode = mode === "quiet" ? "quiet" : "chatty";
  const quiet = talkMode === "quiet";
  if (el.talkModeLabel) el.talkModeLabel.textContent = quiet ? "Quiet" : "Chatty";
  if (el.talkModeIco) el.talkModeIco.textContent = quiet ? "🔇" : "🔊";
  if (el.talkModeBtn) {
    el.talkModeBtn.classList.toggle("quiet", quiet);
    el.talkModeBtn.setAttribute("aria-pressed", quiet ? "true" : "false");
  }
}

function setTtsProviderUi(provider, label) {
  ttsProvider = provider === "openai" ? "openai" : "elevenlabs";
  const fable = ttsProvider === "openai";
  if (el.ttsProviderLabel) {
    el.ttsProviderLabel.textContent =
      label || (fable ? "Fable" : "ElevenLabs");
  }
  if (el.ttsProviderIco) el.ttsProviderIco.textContent = fable ? "🅕" : "🎙";
  if (el.ttsProviderBtn) {
    el.ttsProviderBtn.classList.toggle("fable", fable);
    el.ttsProviderBtn.setAttribute("aria-pressed", fable ? "true" : "false");
    el.ttsProviderBtn.title = fable
      ? "Robot voice: OpenAI ChatGPT fable. Click for ElevenLabs."
      : "Robot voice: ElevenLabs. Click for OpenAI ChatGPT fable.";
  }
}

function applySnapshot(data) {
  turns = new Map((data.turns || []).map((t) => [t.id, t]));
  currentTurnId = data.currentTurnId || null;
  if (followLive || !selectedTurnId || !turns.has(selectedTurnId)) {
    selectedTurnId = currentTurnId;
    followLive = true;
  }
  recentEvents = data.recentEvents || [];
  if (data.ledger) ledger = data.ledger;
  if (data.elevenlabsQuota) elevenlabsQuota = data.elevenlabsQuota;
  if (data.systemStats) systemStats = data.systemStats;
  if (data.talkAmplitude) startTalkAmplitude(data.talkAmplitude);
  if (data.talkMode) setTalkModeUi(data.talkMode);
  if (data.ttsProvider) {
    setTtsProviderUi(data.ttsProvider, data.ttsProviderLabel);
  }
  if (data.eyesFrame) showEyesFrame(data.eyesFrame);
  render();
}

function mergeEvent(msg) {
  if (msg.event) {
    recentEvents.push(msg.event);
    if (recentEvents.length > 300) recentEvents = recentEvents.slice(-200);
  }
  const e = msg.event;
  const incomingId = (e && e.turnId) || msg.turnId || null;
  if (incomingId) {
    const isNewTurn = incomingId !== currentTurnId;
    currentTurnId = incomingId;
    // New question/turn → always jump the diagram to a fresh pipeline.
    if (isNewTurn || followLive || !selectedTurnId) {
      selectedTurnId = incomingId;
      followLive = true;
    }
  }
  if (msg.ledger) ledger = msg.ledger;
  if (msg.elevenlabsQuota) elevenlabsQuota = msg.elevenlabsQuota;
  if (e) {
    let turn = turns.get(e.turnId);
    if (!turn) {
      turn = {
        id: e.turnId,
        source: e.source || e.detail?.source || "jarvis",
        startedAt: e.t,
        stages: {},
        question: null,
        answer: null,
        answeredAt: null,
        spend: emptySpend(),
        events: [],
      };
      turns.set(e.turnId, turn);
      // Brand-new turn: show only this empty pipeline (not the previous turn).
      selectedTurnId = e.turnId;
      followLive = true;
    }
    if (e.source) turn.source = e.source;
    turn.events.push(e);
    if (!turn.stages[e.stage]) {
      turn.stages[e.stage] = {
        id: e.stage,
        status: "pending",
        startedAt: null,
        endedAt: null,
        ms: null,
        detail: {},
      };
    }
    const st = turn.stages[e.stage];
    if (e.status === "start") {
      st.status = "active";
      st.startedAt = e.t;
      st.detail = { ...st.detail, ...(e.detail || {}) };
    } else if (e.status === "end") {
      st.status = "done";
      st.endedAt = e.t;
      st.ms = e.ms != null ? e.ms : st.startedAt != null ? e.t - st.startedAt : null;
      st.detail = { ...st.detail, ...(e.detail || {}) };
    } else if (e.status === "error") {
      st.status = "error";
      st.endedAt = e.t;
      st.ms = st.startedAt != null ? e.t - st.startedAt : null;
      st.detail = { ...st.detail, ...(e.detail || {}) };
    }
    const d = e.detail || {};
    if (d.transcript) turn.question = d.transcript;
    if (d.question) turn.question = d.question;
    if (d.hook) {
      turn.question = d.tool ? `${d.hook} · ${d.tool}` : String(d.hook);
    }
    const hadAnswer = Boolean(turn.answer);
    if (d.reply) turn.answer = d.reply;
    if (d.answer) turn.answer = d.answer;
    if (d.line) turn.answer = d.line;
    if (d.text && (turnSource(turn) === "cursor" || turnSource(turn) === "speak")) {
      turn.answer = d.text;
    }
    if ((d.pose || d.anim) && !turn.answer) {
      turn.answer = `pose: ${d.pose || d.anim}`;
    }
    // Freeze response total when the answer first appears (before TTS/play).
    if (!hadAnswer && turn.answer && turn.answeredAt == null) {
      const ans = turn.stages?.answer;
      turn.answeredAt =
        e.stage === "answer" && e.status === "start"
          ? e.t
          : ans?.startedAt != null
            ? ans.startedAt
            : e.t;
    }
    if (e.stage === "answer" && e.status === "start" && turn.answeredAt == null) {
      turn.answeredAt = e.t;
    }
    mergeSpend(turn, d);
  }
  render();
}

function activeTurn() {
  return selectedTurnId ? turns.get(selectedTurnId) : null;
}

function detailPreview(id, stage) {
  const d = stage?.detail || {};
  if (id === "brain" && d.chatgpt) {
    const c = d.chatgpt;
    return `${fmtInt(c.total_tokens)} tok · ${fmtUsd(c.usd)}`;
  }
  if (id === "tts" && d.elevenlabs) {
    const e = d.elevenlabs;
    return `${fmtInt(e.characters)} chars · ${fmtInt(e.character_cost)} cr`;
  }
  if (id === "tts" && d.openai_tts) {
    return `${fmtInt(d.openai_tts.characters)} chars · OpenAI`;
  }
  // Full-ish copy — stage boxes auto-scroll when it overflows.
  if (id === "cursor") {
    const bits = [d.hook, d.tool, d.line, d.note].filter(Boolean);
    return bits.join(" · ").slice(0, 280);
  }
  if (id === "eyes_capture" && d.skipped) {
    return d.reason ? `skipped · ${d.reason}` : "skipped";
  }
  if (id === "eyes_capture" && d.image) return String(d.image);
  if (id === "anim" && (d.pose || d.anim)) return String(d.pose || d.anim);
  if (id === "speak" && d.text) return String(d.text).slice(0, 280);
  if (d.transcript) return String(d.transcript).slice(0, 280);
  if (d.reply) return String(d.reply).slice(0, 280);
  if (d.question) return String(d.question).slice(0, 280);
  if (d.line) return String(d.line).slice(0, 280);
  if (d.text) return String(d.text).slice(0, 280);
  if (d.tool) {
    const summary = d.summary ? ` — ${d.summary}` : "";
    return String(d.tool + summary).slice(0, 200);
  }
  if (d.provider) return String(d.provider);
  if (d.error) return String(d.error).slice(0, 200);
  return "";
}

function enableDetailScroll(detailEl, { force = false } = {}) {
  const inner = detailEl.querySelector(".stage-detail-scroll");
  if (!inner) return;
  if (
    !force &&
    detailEl.dataset.scrollText === inner.textContent &&
    detailEl.dataset.scrollSized === "1"
  ) {
    return;
  }
  detailEl.dataset.scrollText = inner.textContent;
  detailEl.dataset.scrollSized = "0";
  detailEl.classList.remove("scrolling");
  detailEl.style.removeProperty("--scroll-dist");
  detailEl.style.removeProperty("--scroll-dur");
  // Two frames: wait for flex max-height to settle, then measure overflow.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const overflow = inner.scrollHeight - detailEl.clientHeight;
      detailEl.dataset.scrollSized = "1";
      if (overflow <= 2) return;
      detailEl.classList.add("scrolling");
      detailEl.style.setProperty("--scroll-dist", `${overflow}px`);
      const secs = Math.max(6, Math.min(18, 5 + overflow / 12));
      detailEl.style.setProperty("--scroll-dur", `${secs}s`);
    });
  });
}

function connectorClass(st, next) {
  let cls = "connector";
  if (next?.status === "active") cls += " lit";
  else if (st.status === "active" && (!next || next.status === "pending"))
    cls += " lit";
  else if (st.status === "done") cls += " done";
  return cls;
}

function visibleStageIds(turn) {
  const stages = turn.stages || {};
  const source = turnSource(turn);
  const core =
    source === "cursor"
      ? CURSOR_CORE
      : source === "speak"
        ? SPEAK_CORE
        : JARVIS_CORE;
  const ids = [];
  for (const id of STAGE_ORDER) {
    if (stages[id] || core.includes(id)) {
      if (id === "error" && !stages.error) continue;
      if (OPTIONAL.has(id) && !stages[id]) continue;
      // Keep pipelines focused: don't mix Jarvis wake path into Cursor turns.
      if (source === "cursor" && JARVIS_CORE.includes(id) && !CURSOR_CORE.includes(id) && !stages[id]) {
        continue;
      }
      if (source === "speak" && !SPEAK_CORE.includes(id) && !stages[id]) continue;
      if (source === "jarvis" && (id === "cursor" || id === "anim" || id === "speak") && !stages[id]) {
        continue;
      }
      ids.push(id);
    }
  }
  return ids;
}

function ensureStageHud(card) {
  if (card.querySelector(".stage-hud")) return;
  const hud = document.createElement("span");
  hud.className = "stage-hud";
  hud.setAttribute("aria-hidden", "true");
  hud.innerHTML =
    '<i class="ch tl"></i><i class="ch tr"></i><i class="ch bl"></i><i class="ch br"></i>' +
    '<span class="stage-hud-rail"></span><span class="stage-hud-ticks"></span>' +
    '<span class="stage-hud-node"></span>';
  card.prepend(hud);
}

/** Stage id with the highest finished ms in this turn (null if none timed yet). */
function longestStageId(stages, ids) {
  let bestId = null;
  let bestMs = -1;
  for (const id of ids) {
    const ms = Number(stages?.[id]?.ms);
    if (!Number.isFinite(ms) || ms < 0) continue;
    if (ms > bestMs) {
      bestMs = ms;
      bestId = id;
    }
  }
  return bestId;
}

function patchStageCard(card, id, st, { longest = false } = {}) {
  const status = st.status || "pending";
  card.className = `stage ${status}${longest ? " longest" : ""}`;
  card.dataset.stageId = id;
  if (longest) card.title = "Longest stage this turn";
  else card.removeAttribute("title");
  ensureStageHud(card);
  const ico = card.querySelector(".stage-ico");
  const name = card.querySelector(".stage-name");
  const ms = card.querySelector(".stage-ms");
  const det = card.querySelector(".stage-detail");
  const scroll = det?.querySelector(".stage-detail-scroll");
  if (ico) ico.textContent = STAGE_ICONS[id] || "•";
  if (name) name.textContent = stageLabel(id, st);
  if (ms) {
    ms.textContent =
      st.ms != null
        ? `${Math.round(st.ms)} ms`
        : status === "active"
          ? "…"
          : "—";
  }
  const text = detailPreview(id, st);
  if (scroll) {
    const changed = scroll.textContent !== text;
    if (changed) scroll.textContent = text;
    if (text) enableDetailScroll(det, { force: changed });
  }
}

function estimateFlowRows(stageCount) {
  if (!stageCount) return 1;
  const width = el.flow?.clientWidth || el.hero?.clientWidth || 420;
  const cols = Math.max(1, Math.floor((width + 4) / 148));
  return Math.max(1, Math.ceil(stageCount / cols));
}

function syncHeroFlowMeta(stageCount) {
  if (!el.hero) return;
  const rows = estimateFlowRows(stageCount);
  el.hero.dataset.stageCount = String(stageCount);
  el.hero.dataset.flowRows = String(rows);
}

let heroResizeRaf = 0;
function scheduleHeroResize() {
  if (!el.hero) return;
  if (heroResizeRaf) cancelAnimationFrame(heroResizeRaf);
  heroResizeRaf = requestAnimationFrame(() => {
    heroResizeRaf = 0;
    const hero = el.hero;
    const cell = hero.parentElement;
    const cap = cell ? cell.clientHeight : window.innerHeight;
    // Natural content height (ignore current max-height clamp).
    const prevMax = hero.style.maxHeight;
    hero.style.maxHeight = "none";
    const natural = Math.ceil(hero.scrollHeight);
    hero.style.maxHeight = prevMax || "";
    const target = Math.min(Math.max(natural, 168), Math.max(168, cap));
    const current = Math.round(hero.getBoundingClientRect().height) || target;
    if (Math.abs(current - target) < 2) {
      hero.style.maxHeight = `${target}px`;
      hero.classList.remove("hero-resizing");
      return;
    }
    hero.style.maxHeight = `${current}px`;
    void hero.offsetHeight;
    hero.classList.add("hero-resizing");
    hero.style.maxHeight = `${target}px`;
  });
}

el.hero?.addEventListener("transitionend", (ev) => {
  if (ev.propertyName !== "max-height") return;
  el.hero.classList.remove("hero-resizing");
});

function renderFlow(turn) {
  if (!turn) {
    el.flow.innerHTML = "";
    el.flow.dataset.ids = "";
    el.flow.dataset.turnId = "";
    el.idleHint.classList.remove("hidden");
    syncHeroFlowMeta(0);
    scheduleHeroResize();
    return;
  }
  el.idleHint.classList.add("hidden");

  const stages = turn.stages || {};
  const ids = visibleStageIds(turn);
  const longest = longestStageId(stages, ids);
  const idKey = ids.join(",");
  const sameLayout =
    el.flow.dataset.turnId === turn.id && el.flow.dataset.ids === idKey;

  syncHeroFlowMeta(ids.length);

  if (sameLayout) {
    const cards = [...el.flow.querySelectorAll(".stage")];
    const connectors = [...el.flow.querySelectorAll(".connector")];
    ids.forEach((id, i) => {
      const st = stages[id] || { status: "pending", ms: null, detail: {} };
      const card = cards[i];
      if (card) patchStageCard(card, id, st, { longest: id === longest });
      if (i < ids.length - 1 && connectors[i]) {
        const next = stages[ids[i + 1]];
        connectors[i].className = connectorClass(st, next);
      }
    });
    scheduleHeroResize();
    return;
  }

  el.flow.innerHTML = "";
  el.flow.dataset.turnId = turn.id;
  el.flow.dataset.ids = idKey;

  ids.forEach((id, i) => {
    const st = stages[id] || { status: "pending", ms: null, detail: {} };
    const card = document.createElement("div");
    card.innerHTML = `
      <span class="stage-hud" aria-hidden="true">
        <i class="ch tl"></i><i class="ch tr"></i><i class="ch bl"></i><i class="ch br"></i>
        <span class="stage-hud-rail"></span>
        <span class="stage-hud-ticks"></span>
        <span class="stage-hud-node"></span>
      </span>
      <span class="stage-ico" aria-hidden="true"></span>
      <span class="stage-name"></span>
      <span class="stage-ms"></span>
      <span class="stage-detail"><span class="stage-detail-scroll"></span></span>
    `;
    patchStageCard(card, id, st, { longest: id === longest });
    el.flow.appendChild(card);

    if (i < ids.length - 1) {
      const next = stages[ids[i + 1]];
      const connector = document.createElement("div");
      connector.className = connectorClass(st, next);
      connector.innerHTML =
        '<div class="connector-line"></div><div class="connector-packet" aria-hidden="true"></div><div class="connector-head"></div>';
      el.flow.appendChild(connector);
    }
  });
  scheduleHeroResize();
}

function renderTimings(turn) {
  if (el.timings) el.timings.innerHTML = "";
  if (el.timingBars) el.timingBars.innerHTML = "";
  if (!turn) return;
  // Same stage set as the flow cards — not only stages that already reported.
  const ids = visibleStageIds(turn);
  const stages = turn.stages || {};
  const rows = ids.map((id) => ({
    id,
    st: stages[id] || { status: "pending", ms: null, detail: {} },
  }));
  const maxMs = Math.max(
    1,
    ...rows.map((r) => (r.st.ms != null ? Number(r.st.ms) : r.st.status === "active" ? 1 : 0))
  );
  for (const { id, st } of rows) {
    if (el.timings) {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${STAGE_ICONS[id] || ""} ${stageLabel(id, st)}</td>
        <td>${st.status}</td>
        <td>${st.ms != null ? Math.round(st.ms) : "—"}</td>
      `;
      el.timings.appendChild(tr);
    }
    if (el.timingBars) {
      const ms = st.ms != null ? Number(st.ms) : 0;
      const hasMs = st.ms != null && Number.isFinite(ms) && ms > 0;
      let pct = 0;
      if (st.status === "active" && !hasMs) pct = 45;
      else if (hasMs) pct = Math.max(4, Math.round((ms / maxMs) * 100));
      else if (st.status === "done") pct = 4;
      // Color by share of the slowest stage
      let tone = "tone-low";
      if (st.status === "active") tone = "active";
      else if (pct >= 85) tone = "tone-peak";
      else if (pct >= 55) tone = "tone-high";
      else if (pct >= 30) tone = "tone-mid";
      const bar = document.createElement("div");
      bar.className = [
        "timing-bar",
        tone,
        st.status === "pending" ? "pending" : "",
        st.status === "skipped" ? "skipped" : "",
      ]
        .filter(Boolean)
        .join(" ");
      const fill = document.createElement("span");
      fill.className = "fill";
      fill.style.width = `${pct}%`;
      const track = document.createElement("span");
      track.className = "track";
      track.appendChild(fill);
      const name = document.createElement("span");
      name.className = "name";
      name.textContent = stageLabel(id, st);
      const msEl = document.createElement("span");
      msEl.className = "ms";
      msEl.textContent =
        hasMs ? String(Math.round(ms)) : st.status === "active" ? "…" : "—";
      bar.append(name, track, msEl);
      el.timingBars.appendChild(bar);
    }
  }
}

function fmtCompact(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return "—";
  if (Math.abs(x) >= 1_000_000) return `${(x / 1_000_000).toFixed(1)}M`;
  if (Math.abs(x) >= 10_000) return `${Math.round(x / 1000)}k`;
  if (Math.abs(x) >= 1000) return `${(x / 1000).toFixed(1)}k`;
  return String(Math.round(x));
}

function renderGauges(turn) {
  let totalMs = 0;
  if (turn?.stages) {
    for (const st of Object.values(turn.stages)) {
      if (st?.ms != null) totalMs += Number(st.ms) || 0;
    }
  }
  const latPct = Math.min(1, totalMs / 8000);
  setGauge(
    "latency",
    totalMs ? latPct : 0,
    totalMs ? `${Math.round(totalMs)}ms` : "—"
  );

  const tok =
    turn?.spend?.chatgpt?.total_tokens ??
    ledger?.today?.chatgpt?.total_tokens;
  setGauge(
    "tokens",
    tok != null ? Math.min(1, Number(tok) / 8000) : 0,
    tok != null ? fmtCompact(tok) : "—"
  );

  // ElevenLabs subscription: remaining / total this billing period.
  const q = elevenlabsQuota;
  const elGauge = document.querySelector('.gauge[data-gauge="credits"]');
  if (q?.ok && q.character_limit > 0) {
    const left = Number(q.character_remaining) || 0;
    const limit = Number(q.character_limit) || 1;
    const pct = Math.max(0, Math.min(1, left / limit));
    setGauge("credits", pct, `${fmtCompact(left)}/${fmtCompact(limit)}`);
    if (elGauge) {
      elGauge.title = `ElevenLabs ${fmtInt(left)} / ${fmtInt(limit)} characters left` +
        (q.tier ? ` · ${q.tier}` : "");
    }
  } else {
    const crVal =
      turn?.spend?.elevenlabs?.character_cost != null
        ? turn.spend.elevenlabs.character_cost
        : ledger?.today?.elevenlabs?.character_cost;
    setGauge(
      "credits",
      crVal != null ? Math.min(1, Number(crVal) / 200) : 0,
      crVal != null ? fmtCompact(crVal) : "—"
    );
    if (elGauge) {
      if (q?.error === "missing_user_read_permission") {
        elGauge.title =
          "ElevenLabs API key needs user_read permission (or set ELEVENLABS_CHARACTER_REMAINING in %APPDATA%\\tiny-engineer\\env)";
      } else if (q?.error) {
        elGauge.title = `ElevenLabs quota unavailable (${q.error})`;
      } else {
        elGauge.title = "ElevenLabs characters remaining (subscription)";
      }
    }
  }
}

function renderCore(turn) {
  if (!el.core) return;
  let activeId = null;
  if (turn?.stages) {
    for (const id of visibleStageIds(turn)) {
      if (turn.stages[id]?.status === "active") {
        activeId = id;
        break;
      }
    }
  }
  const live = Boolean(activeId);
  el.core.classList.toggle("live", live);
  if (el.heroStatus) {
    el.heroStatus.textContent = live
      ? stageLabel(activeId, turn.stages[activeId])
      : turn
        ? "Ready"
        : "Idle";
    el.heroStatus.classList.toggle("live", live);
  }
  if (el.coreIco) {
    el.coreIco.textContent = activeId
      ? STAGE_ICONS[activeId] || "◆"
      : turn
        ? "◆"
        : "◇";
  }
  if (el.coreName) {
    el.coreName.textContent = activeId
      ? stageLabel(activeId, turn.stages[activeId])
      : turn
        ? "READY"
        : "STANDBY";
  }
  // Activity strip is driven by talk amplitude only (see talkAmp*).
}

/** @type {null | { levels: number[], hopMs: number, startedAt: number, playing: boolean }} */
let talkAmp = null;
let talkAmpRaf = 0;
/** @type {number[]} */
let barPhase = [];

function desiredBarCount() {
  const w = el.wave?.clientWidth || 640;
  return Math.max(48, Math.min(160, Math.round(w / 6)));
}

function ensureWaveBars() {
  if (!el.wave) return;
  const n = desiredBarCount();
  const cur = el.wave.childElementCount;
  if (cur === n) return;
  el.wave.innerHTML = "";
  const frag = document.createDocumentFragment();
  for (let i = 0; i < n; i++) frag.appendChild(document.createElement("span"));
  el.wave.appendChild(frag);
  barPhase = Array.from({ length: n }, (_, i) => (i / n) * Math.PI * 6);
}

function setBarsFlat() {
  if (!el.wave) return;
  for (const span of el.wave.children) {
    span.style.height = "8%";
  }
  el.activityStage?.classList.remove("talking", "live");
  el.activityStage?.classList.add("idle");
  el.wave.classList.remove("live");
}

function paintTalkFrame() {
  talkAmpRaf = 0;
  if (!talkAmp?.playing || !el.wave) {
    setBarsFlat();
    return;
  }
  ensureWaveBars();
  const { levels, hopMs, startedAt } = talkAmp;
  const elapsed = Date.now() - startedAt;
  const idx = Math.min(levels.length - 1, Math.max(0, Math.floor(elapsed / hopMs)));
  if (idx >= levels.length - 1 && elapsed > levels.length * hopMs + 120) {
    talkAmp = { ...talkAmp, playing: false };
    setBarsFlat();
    return;
  }
  const amp = levels[idx] || 0;
  const next = levels[Math.min(levels.length - 1, idx + 1)] || amp;
  const frac = (elapsed % hopMs) / hopMs;
  const smooth = amp * (1 - frac) + next * frac;
  const bars = el.wave.children;
  const n = bars.length;
  const t = elapsed / 1000;
  for (let i = 0; i < n; i++) {
    const phase = barPhase[i] ?? i;
    // Spectrum-ish: center-weighted + harmonic ripple from live amp
    const pos = i / Math.max(1, n - 1);
    const lobe = Math.sin(pos * Math.PI);
    const ripple =
      0.55 +
      0.45 * Math.sin(phase + t * 14 * (0.4 + smooth)) *
        Math.sin(phase * 0.37 + t * 9);
    const h = Math.max(0.06, Math.min(1, smooth * (0.35 + 0.9 * lobe) * ripple));
    bars[i].style.height = `${(6 + h * 92).toFixed(1)}%`;
  }
  el.activityStage?.classList.add("talking", "live");
  el.activityStage?.classList.remove("idle");
  el.wave.classList.add("live");
  talkAmpRaf = requestAnimationFrame(paintTalkFrame);
}

function startTalkAmplitude(msg) {
  const ampId =
    msg?.ampId != null && String(msg.ampId).trim()
      ? String(msg.ampId).trim()
      : null;
  if (!msg || !msg.playing || !Array.isArray(msg.levels) || !msg.levels.length) {
    // Stale end from a previous sentence must not kill the active envelope.
    if (ampId && talkAmp?.ampId && talkAmp.ampId !== ampId) return;
    talkAmp = null;
    if (talkAmpRaf) cancelAnimationFrame(talkAmpRaf);
    talkAmpRaf = 0;
    setBarsFlat();
    return;
  }
  talkAmp = {
    levels: msg.levels,
    hopMs: Math.max(16, Number(msg.hopMs) || 40),
    startedAt: Number(msg.startedAt) || Date.now(),
    ampId,
    playing: true,
  };
  if (talkAmpRaf) cancelAnimationFrame(talkAmpRaf);
  talkAmpRaf = requestAnimationFrame(paintTalkFrame);
}

ensureWaveBars();
setBarsFlat();
if (el.wave && typeof ResizeObserver !== "undefined") {
  new ResizeObserver(() => {
    const talking = talkAmp?.playing;
    ensureWaveBars();
    if (!talking) setBarsFlat();
  }).observe(el.wave);
}
if (el.hero && typeof ResizeObserver !== "undefined") {
  let lastW = 0;
  new ResizeObserver((entries) => {
    const w = Math.round(entries[0]?.contentRect?.width || 0);
    if (!w || Math.abs(w - lastW) < 8) return;
    lastW = w;
    const n = Number(el.hero.dataset.stageCount || 0);
    syncHeroFlowMeta(n);
    scheduleHeroResize();
  }).observe(el.hero);
}
window.addEventListener("resize", () => {
  const n = Number(el.hero?.dataset.stageCount || 0);
  syncHeroFlowMeta(n);
  scheduleHeroResize();
});
scheduleHeroResize();

function formatBucketHtml(bucket) {
  if (!bucket) return "—";
  const cg = bucket.chatgpt || {};
  const elb = bucket.elevenlabs || {};
  const rows = [];
  rows.push(
    `<div class="spend-row"><strong>ChatGPT</strong> ${fmtInt(cg.total_tokens || 0)} tok · ${fmtUsd(cg.usd || 0)}</div>`
  );
  rows.push(
    `<div class="spend-row"><strong>ElevenLabs</strong> ${fmtInt(elb.characters || 0)} chars · ${fmtInt(elb.character_cost || 0)} cr · ~${fmtUsd(estimateElevenUsd(elb))}</div>`
  );
  return rows.join("");
}

function renderTotals() {
  if (!el.totalsToday) return;
  if (!ledger) {
    el.totalsToday.textContent = "—";
    el.totalsWeek.textContent = "—";
    el.spendLog.textContent = "—";
    return;
  }
  el.totalsToday.innerHTML = formatBucketHtml(ledger.today);
  el.totalsWeek.innerHTML = formatBucketHtml(ledger.week);
  const entries = Array.isArray(ledger.entries) ? ledger.entries.slice(0, 8) : [];
  if (!entries.length) {
    el.spendLog.textContent = "No spend recorded yet.";
  } else {
    el.spendLog.innerHTML = entries
      .map((e) => {
        const time = new Date(e.t).toLocaleTimeString();
        const src = escapeHtml(e.source || "?");
        const bits = [];
        if (e.chatgpt) bits.push(`${fmtInt(e.chatgpt.total_tokens)} tok ${fmtUsd(e.chatgpt.usd)}`);
        if (e.elevenlabs) {
          bits.push(
            `${fmtInt(e.elevenlabs.characters)} chars / ${fmtInt(e.elevenlabs.character_cost)} cr · ~${fmtUsd(estimateElevenUsd(e.elevenlabs))}`
          );
        }
        return `<div class="entry"><strong>${time}</strong> · ${src} · ${bits.join(" · ") || "—"}</div>`;
      })
      .join("");
  }
  renderSpendGraph();
}

function renderSpend(turn) {
  const spend = turn?.spend || emptySpend();
  const cg = spend.chatgpt;
  if (cg) {
    el.spendChatgpt.innerHTML =
      `<strong>ChatGPT</strong> ${fmtInt(cg.total_tokens)} tokens` +
      ` (in ${fmtInt(cg.prompt_tokens)} / out ${fmtInt(cg.completion_tokens)})` +
      ` · ${fmtUsd(cg.usd)}` +
      (cg.model ? ` · ${escapeHtml(cg.model)}` : "");
  } else {
    el.spendChatgpt.textContent = "ChatGPT —";
  }

  const elSpend = spend.elevenlabs;
  if (elSpend) {
    el.spendEleven.innerHTML =
      `<strong>ElevenLabs</strong> ${fmtInt(elSpend.characters)} chars` +
      ` · ${fmtInt(elSpend.character_cost)} credits` +
      ` · ~${fmtUsd(estimateElevenUsd(elSpend))}` +
      (elSpend.model ? ` · ${escapeHtml(elSpend.model)}` : "");
  } else if (spend.openai_tts) {
    const o = spend.openai_tts;
    el.spendEleven.innerHTML =
      `<strong>OpenAI TTS</strong> ${fmtInt(o.characters)} chars` +
      (o.model ? ` · ${escapeHtml(o.model)}` : "");
  } else {
    el.spendEleven.textContent = "ElevenLabs —";
  }
}

function renderLog() {
  el.log.innerHTML = "";
  const rows = recentEvents.slice(-80).reverse();
  for (const e of rows) {
    const row = document.createElement("div");
    row.className = "row";
    const time = new Date(e.t).toLocaleTimeString();
    const det = e.detail ? JSON.stringify(e.detail).slice(0, 120) : "";
    row.innerHTML = `<strong>${time}</strong> ${e.stage}:${e.status} ${det}`;
    el.log.appendChild(row);
  }
}

function localDayKey(ms = Date.now()) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function todaySpendTotalUsd() {
  if (ledger && Number.isFinite(Number(ledger.todayUsd))) {
    return Number(ledger.todayUsd);
  }
  const today = ledger?.today;
  if (!today) return 0;
  const cg = Number(today.chatgpt?.usd) || 0;
  const el = estimateElevenUsd(today.elevenlabs || {});
  return Math.round((cg + el) * 1e6) / 1e6;
}

/** Today-only turn list: live turns overlay ledger spend entries. */
function buildTodayTurns() {
  const key = ledger?.todayKey || localDayKey();
  const map = new Map();

  const entries = Array.isArray(ledger?.entries) ? ledger.entries : [];
  // entries are newest-first; walk oldest→newest so later merges win timestamps.
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (!e || localDayKey(e.t) !== key) continue;
    const id = String(e.turnId || `spend-${e.t}`);
    let t = map.get(id);
    if (!t) {
      t = {
        id,
        startedAt: e.t,
        source: e.source || "jarvis",
        question: e.source || "spend",
        answer: "",
        spend: emptySpend(),
        stages: {},
      };
      map.set(id, t);
    }
    mergeSpend(t, e);
    if (e.t > t.startedAt) t.startedAt = e.t;
    if (e.source) t.source = e.source;
  }

  for (const t of turns.values()) {
    if (localDayKey(t.startedAt) !== key) continue;
    map.set(t.id, t);
  }

  return [...map.values()].sort((a, b) => b.startedAt - a.startedAt).slice(0, 24);
}

function renderSpendGraph() {
  const svg = el.spendGraph;
  if (!svg) return;
  const series = Array.isArray(ledger?.history) ? ledger.history : [];
  const W = 280;
  const H = 72;
  const padL = 2;
  const padR = 2;
  const padT = 6;
  const padB = 4;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  if (!series.length) {
    svg.innerHTML = "";
    if (el.spendGraphAxis) el.spendGraphAxis.textContent = "";
    return;
  }

  const max = Math.max(
    0.0001,
    ...series.map((d) => Math.max(Number(d.totalUsd) || 0, Number(d.chatgptUsd) || 0, Number(d.elevenUsd) || 0))
  );
  const n = series.length;
  const gap = 1.5;
  const barW = Math.max(2, (innerW - gap * (n - 1)) / n);

  const parts = [];
  parts.push(
    `<line class="sg-base" x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" />`
  );

  series.forEach((d, i) => {
    const x = padL + i * (barW + gap);
    const gpt = Math.max(0, Number(d.chatgptUsd) || 0);
    const elu = Math.max(0, Number(d.elevenUsd) || 0);
    const gptH = (gpt / max) * innerH;
    const elH = (elu / max) * innerH;
    const yEl = H - padB - elH;
    const yGpt = yEl - gptH;
    const title = `${d.day}: total ${fmtUsd(d.totalUsd)} (GPT ${fmtUsd(gpt)} · EL ${fmtUsd(elu)})`;
    if (elH > 0.3) {
      parts.push(
        `<rect class="sg-el" x="${x.toFixed(2)}" y="${yEl.toFixed(2)}" width="${barW.toFixed(2)}" height="${elH.toFixed(2)}"><title>${escapeHtml(title)}</title></rect>`
      );
    }
    if (gptH > 0.3) {
      parts.push(
        `<rect class="sg-gpt" x="${x.toFixed(2)}" y="${yGpt.toFixed(2)}" width="${barW.toFixed(2)}" height="${gptH.toFixed(2)}"><title>${escapeHtml(title)}</title></rect>`
      );
    }
    if (gptH + elH < 0.3) {
      parts.push(
        `<rect class="sg-empty" x="${x.toFixed(2)}" y="${(H - padB - 1).toFixed(2)}" width="${barW.toFixed(2)}" height="1"><title>${escapeHtml(title)}</title></rect>`
      );
    }
  });

  // Total line
  const pts = series
    .map((d, i) => {
      const x = padL + i * (barW + gap) + barW / 2;
      const y = H - padB - ((Number(d.totalUsd) || 0) / max) * innerH;
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
  parts.push(`<polyline class="sg-total" points="${pts}" />`);

  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.innerHTML = parts.join("");

  if (el.spendGraphAxis) {
    const first = series[0]?.label || "";
    const last = series[series.length - 1]?.label || "";
    const peak = series.reduce(
      (a, d) => (Number(d.totalUsd) > Number(a.totalUsd) ? d : a),
      series[0]
    );
    el.spendGraphAxis.innerHTML =
      `<span>${escapeHtml(first)}</span>` +
      `<span>peak ${escapeHtml(peak?.day || "")} · ${escapeHtml(fmtUsd(peak?.totalUsd || 0))}</span>` +
      `<span>${escapeHtml(last)}</span>`;
  }
}

function formatTurnCost(turn) {
  const spend = turn?.spend || emptySpend();
  const cg = spend.chatgpt;
  const elb = spend.elevenlabs;
  const detail = [];
  const tip = [];
  const cgUsd = cg ? Number(cg.usd) || 0 : 0;
  const elUsd = elb ? estimateElevenUsd(elb) : 0;
  const totalUsd = Math.round((cgUsd + elUsd) * 1e6) / 1e6;
  const hasSpend = !!(cg || elb || spend.openai_tts);

  if (cg) {
    const tok = Number(cg.total_tokens) || 0;
    detail.push(`GPT ${fmtInt(tok)} tok · ${fmtUsd(cgUsd)}`);
    tip.push(
      `ChatGPT ${fmtInt(tok)} tokens` +
        ` (in ${fmtInt(cg.prompt_tokens)} / out ${fmtInt(cg.completion_tokens)})` +
        ` · ${fmtUsd(cgUsd)}` +
        (cg.model ? ` · ${cg.model}` : "")
    );
  }
  if (elb) {
    const chars = Number(elb.characters) || 0;
    const cr = Number(elb.character_cost) || 0;
    detail.push(`EL ${fmtInt(cr)} cr · ~${fmtUsd(elUsd)}`);
    tip.push(
      `ElevenLabs ${fmtInt(chars)} chars · ${fmtInt(cr)} credits · ~${fmtUsd(elUsd)}` +
        (elb.model ? ` · ${elb.model}` : "")
    );
  } else if (spend.openai_tts) {
    const o = spend.openai_tts;
    detail.push(`TTS ${fmtInt(o.characters)} ch`);
    tip.push(`OpenAI TTS ${fmtInt(o.characters)} chars`);
  }
  if (hasSpend) {
    tip.unshift(
      `Total ${fmtUsd(totalUsd)} (ChatGPT ${fmtUsd(cgUsd)} + ElevenLabs ~${fmtUsd(elUsd)})`
    );
  }
  return {
    totalUsd,
    totalText: hasSpend ? fmtUsd(totalUsd) : "—",
    detail: detail.length ? detail.join(" · ") : "—",
    title: tip.length ? tip.join("\n") : "No spend recorded for this turn",
    hasSpend,
  };
}

function renderStrip() {
  el.turnStrip.innerHTML = "";
  const list = buildTodayTurns();
  for (const t of list) {
    const chip = document.createElement("button");
    chip.type = "button";
    const src = turnSource(t);
    chip.className =
      "turn-chip" +
      (t.id === selectedTurnId ? " selected" : "") +
      ` src-${src}`;
    const q = (t.question || t.answer || t.id).slice(0, 36);
    const cost = formatTurnCost(t);
    chip.title = cost.title;
    chip.innerHTML =
      `<span class="chip-row">` +
      `<span class="q">[${escapeHtml(src)}] ${escapeHtml(q)}</span>` +
      `<span class="cost-total">${escapeHtml(cost.totalText)}</span>` +
      `</span>` +
      `<span class="chip-row meta">` +
      `<span class="cost-detail">${escapeHtml(cost.detail)}</span>` +
      `<span class="when">${new Date(t.startedAt).toLocaleTimeString()}</span>` +
      `</span>`;
    chip.addEventListener("click", () => {
      selectedTurnId = t.id;
      // Pin history until the next live turn starts.
      followLive = t.id === currentTurnId;
      render();
    });
    el.turnStrip.appendChild(chip);
  }

  const todayUsd = todaySpendTotalUsd();
  const hasToday = todayUsd > 0 || list.some((t) => formatTurnCost(t).hasSpend);
  if (el.historyTotalUsd) {
    el.historyTotalUsd.textContent = hasToday ? fmtUsd(todayUsd) : "—";
  }
  if (el.historyTotal) {
    const cg = Number(ledger?.today?.chatgpt?.usd) || 0;
    const elu = estimateElevenUsd(ledger?.today?.elevenlabs || {});
    el.historyTotal.title = hasToday
      ? `Today ${fmtUsd(todayUsd)} · ChatGPT ${fmtUsd(cg)} + ElevenLabs ~${fmtUsd(elu)} (resets daily; graph keeps history)`
      : "No spend yet today";
  }
  renderSpendGraph();
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderSource(turn) {
  if (!el.sourceBadge) return;
  if (!turn) {
    el.sourceBadge.textContent = "—";
    el.sourceBadge.className = "";
    if (el.flowTitle) el.flowTitle.textContent = "Current turn";
    return;
  }
  const src = turnSource(turn);
  el.sourceBadge.textContent =
    src === "cursor" ? "Cursor" : src === "speak" ? "Robot speak" : "Jarvis";
  el.sourceBadge.className = src;
  if (el.flowTitle) {
    el.flowTitle.textContent =
      src === "cursor"
        ? "Cursor activity"
        : src === "speak"
          ? "Robot speak"
          : "Jarvis turn";
  }
}

function render() {
  const turn = activeTurn();
  el.question.textContent = turn?.question || "—";
  el.answer.textContent = turn?.answer || "—";
  renderTurnTotal(turn);
  renderSource(turn);
  renderTotals();
  renderSpend(turn);
  renderFlow(turn);
  renderTimings(turn);
  renderGauges(turn);
  renderMachine();
  renderCore(turn);
  renderLog();
  renderStrip();
}

function connect() {
  const es = new EventSource("/events");
  es.onopen = () => {
    el.conn.textContent = "Live";
    el.conn.className = "conn ok";
  };
  es.onerror = () => {
    el.conn.textContent = "Reconnecting…";
    el.conn.className = "conn bad";
  };
  es.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === "snapshot") applySnapshot(msg);
      else if (msg.type === "event") mergeEvent(msg);
      else if (msg.type === "ledger" && msg.ledger) {
        ledger = msg.ledger;
        renderTotals();
        renderStrip();
        renderGauges(activeTurn());
      } else if (msg.type === "elevenlabsQuota" && msg.elevenlabsQuota) {
        elevenlabsQuota = msg.elevenlabsQuota;
        renderGauges(activeTurn());
      } else if (msg.type === "systemStats" && msg.systemStats) {
        systemStats = msg.systemStats;
        renderMachine();
      } else if (msg.type === "amplitude" && msg.talkAmplitude) {
        startTalkAmplitude(msg.talkAmplitude);
      } else if (msg.type === "eyesFrame" && msg.eyesFrame) {
        showEyesFrame(msg.eyesFrame);
      } else if (msg.type === "talkMode" && msg.talkMode) {
        setTalkModeUi(msg.talkMode);
      } else if (msg.type === "ttsProvider" && msg.ttsProvider) {
        setTtsProviderUi(msg.ttsProvider, msg.label);
      }
    } catch {
      /* ignore */
    }
  };
}

el.talkModeBtn?.addEventListener("click", async () => {
  const next = talkMode === "quiet" ? "chatty" : "quiet";
  try {
    const res = await fetch("/talk-mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: next }),
    });
    const body = await res.json().catch(() => ({}));
    if (body.mode) setTalkModeUi(body.mode);
  } catch {
    /* ignore */
  }
});

el.ttsProviderBtn?.addEventListener("click", async () => {
  const next = ttsProvider === "openai" ? "elevenlabs" : "openai";
  try {
    const res = await fetch("/tts-provider", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: next }),
    });
    const body = await res.json().catch(() => ({}));
    if (body.provider) setTtsProviderUi(body.provider, body.label);
  } catch {
    /* ignore */
  }
});

el.clearBtn.addEventListener("click", async () => {
  await fetch("/clear", { method: "POST" });
  turns.clear();
  recentEvents = [];
  currentTurnId = null;
  selectedTurnId = null;
  followLive = true;
  render();
});

el.resetSpendBtn?.addEventListener("click", async () => {
  if (
    !confirm(
      "Reset ALL spend history (today, week, and the 30-day graph)? This cannot be undone."
    )
  ) {
    return;
  }
  const res = await fetch("/ledger/reset", { method: "POST" });
  const body = await res.json().catch(() => ({}));
  if (body.ledger) ledger = body.ledger;
  renderTotals();
  renderStrip();
});

const THEME_KEY = "te-debug-theme";
function applyTheme(theme) {
  const mode = theme === "mono" ? "mono" : "color";
  if (mode === "mono") document.documentElement.setAttribute("data-theme", "mono");
  else document.documentElement.removeAttribute("data-theme");
  if (el.themeBtn) {
    el.themeBtn.setAttribute("aria-pressed", mode === "mono" ? "true" : "false");
    el.themeBtn.title =
      mode === "mono"
        ? "Switch to colorful look"
        : "Switch to mono blue glow";
    const ico = el.themeBtn.querySelector(".btn-ico");
    if (ico) ico.textContent = mode === "mono" ? "◉" : "◈";
  }
  try {
    localStorage.setItem(THEME_KEY, mode);
  } catch {
    /* ignore */
  }
}
applyTheme(
  (() => {
    try {
      return localStorage.getItem(THEME_KEY) || "color";
    } catch {
      return "color";
    }
  })()
);
el.themeBtn?.addEventListener("click", () => {
  const cur =
    document.documentElement.getAttribute("data-theme") === "mono"
      ? "mono"
      : "color";
  applyTheme(cur === "mono" ? "color" : "mono");
});

function postHostMessage(payload) {
  try {
    const wv = globalThis.chrome?.webview;
    if (!wv?.postMessage) return false;
    wv.postMessage(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

function applyOpacityUi(pct, { notifyHost = false } = {}) {
  const n = Math.max(40, Math.min(100, Math.round(Number(pct) || 94)));
  if (el.opacityRange && Number(el.opacityRange.value) !== n) {
    el.opacityRange.value = String(n);
  }
  if (el.opacityVal) el.opacityVal.textContent = `${n}%`;
  if (notifyHost) {
    postHostMessage({ type: "opacity", value: n / 100 });
  }
}

window.__teSetOpacity = (pct) => applyOpacityUi(pct, { notifyHost: false });

(() => {
  const seed =
    typeof window.__teWindowOpacity === "number"
      ? window.__teWindowOpacity
      : Number(el.opacityRange?.value || 94) / 100;
  applyOpacityUi(Math.round(seed * 100));
  // Only meaningful inside the borderless WebView host.
  if (el.opacityCtl && !globalThis.chrome?.webview) {
    el.opacityCtl.hidden = true;
  }
})();

el.opacityRange?.addEventListener("input", () => {
  applyOpacityUi(el.opacityRange.value, { notifyHost: true });
});
el.opacityRange?.addEventListener("change", () => {
  applyOpacityUi(el.opacityRange.value, { notifyHost: true });
});

function runBootSequence() {
  const boot = document.getElementById("boot");
  if (!boot) return;

  const reduce =
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) {
    boot.remove();
    return;
  }

  // Robot announces while the reactor boots (hub → speak.mjs → /play).
  fetch("/boot-speak", { method: "POST" }).catch(() => {});

  const lines = [
    "INITIALIZING REACTOR…",
    "CALIBRATING HOST SENSORS…",
    "LINKING PIPELINE TELEMETRY…",
    "SPINNING UP COMMAND CORE…",
    "SYSTEMS ONLINE",
  ];
  const status = document.getElementById("bootStatus");
  const pctEl = document.getElementById("bootPct");
  const bar = document.getElementById("bootBar");
  const DUR = 3400;
  let start = 0;
  let finished = false;

  const finish = () => {
    if (finished) return;
    finished = true;
    if (pctEl) pctEl.textContent = "100";
    if (bar) bar.style.width = "100%";
    if (status) status.textContent = lines[lines.length - 1];
    boot.classList.add("boot-out");
    window.setTimeout(() => boot.remove(), 700);
  };

  const tick = (now) => {
    if (finished) return;
    if (!start) start = now;
    const p = Math.min(1, (now - start) / DUR);
    const eased = 1 - (1 - p) ** 2.2;
    if (pctEl) pctEl.textContent = String(Math.round(eased * 100));
    if (bar) bar.style.width = `${(eased * 100).toFixed(1)}%`;
    const step = Math.min(lines.length - 1, Math.floor(p * lines.length));
    if (status && status.textContent !== lines[step]) {
      status.textContent = lines[step];
    }
    if (p < 1) requestAnimationFrame(tick);
    else finish();
  };

  boot.addEventListener(
    "click",
    () => {
      finish();
    },
    { once: true }
  );
  requestAnimationFrame(tick);
}

const CAMERA_KEY = "te-debug-camera";
const EYES_SNAP_MS = 10_000;
let cameraStream = null;
let cameraOn = false;
let cameraBusy = false;
let lastEyesFrameUrl = "";
let eyesSnapTimer = 0;

function clearEyesFrame() {
  if (eyesSnapTimer) {
    clearTimeout(eyesSnapTimer);
    eyesSnapTimer = 0;
  }
  lastEyesFrameUrl = "";
  if (el.cameraSnap) el.cameraSnap.removeAttribute("src");
  el.cameraStage?.classList.remove("has-snap", "sticky-snap");
  if (el.cameraSnapBadge) {
    el.cameraSnapBadge.hidden = true;
    el.cameraSnapBadge.textContent = "Snap";
  }
  if (el.cameraIdle && !cameraOn) {
    el.cameraIdle.textContent = "Camera off";
  }
}

function showEyesFrame(frame) {
  const url = frame?.url ? String(frame.url) : "";
  if (!url || !el.cameraSnap) return;
  // Live preview owns the pane — don't cover it with a still.
  if (cameraOn) return;
  const sticky = !!frame.sticky;
  lastEyesFrameUrl = url;
  el.cameraSnap.src = url;
  el.cameraStage?.classList.add("has-snap");
  el.cameraStage?.classList.toggle("sticky-snap", sticky);
  el.cameraStage?.classList.remove("error");
  if (el.cameraSnapBadge) {
    el.cameraSnapBadge.hidden = false;
    el.cameraSnapBadge.textContent = sticky ? "Screen" : "Snap";
  }
  if (el.cameraIdle) {
    el.cameraIdle.textContent = sticky ? "Screenshot" : "Jarvis snap";
  }
  if (eyesSnapTimer) {
    clearTimeout(eyesSnapTimer);
    eyesSnapTimer = 0;
  }
  // Sticky screenshots stay until the next snap / screen / live camera.
  if (!sticky) {
    eyesSnapTimer = window.setTimeout(() => {
      eyesSnapTimer = 0;
      clearEyesFrame();
    }, EYES_SNAP_MS);
  }
}

function setCameraUi(on, message) {
  cameraOn = !!on;
  el.cameraBtn?.setAttribute("aria-pressed", cameraOn ? "true" : "false");
  if (el.cameraBtnLabel) {
    el.cameraBtnLabel.textContent = cameraOn ? "Turn off camera" : "Turn on camera";
  }
  el.cameraStage?.classList.toggle("on", cameraOn);
  el.cameraStage?.classList.toggle("off", !cameraOn);
  el.cameraStage?.classList.toggle("error", Boolean(message) && !cameraOn);
  if (cameraOn) clearEyesFrame();
  if (el.cameraIdle) {
    el.cameraIdle.textContent =
      message ||
      (cameraOn
        ? ""
        : lastEyesFrameUrl
          ? "Jarvis snap"
          : "Camera off");
  }
}

async function stopCamera() {
  if (cameraStream) {
    for (const track of cameraStream.getTracks()) track.stop();
    cameraStream = null;
  }
  if (el.cameraPreview) el.cameraPreview.srcObject = null;
  setCameraUi(false);
  try {
    localStorage.setItem(CAMERA_KEY, "off");
  } catch {
    /* ignore */
  }
}

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(label || `Timed out after ${ms}ms`)),
        ms
      );
    }),
  ]);
}

async function startCamera() {
  if (cameraBusy) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    setCameraUi(false, "Camera unavailable");
    return;
  }
  cameraBusy = true;
  if (el.cameraIdle) el.cameraIdle.textContent = "Starting…";
  el.cameraStage?.classList.remove("error");
  try {
    // Loose constraints — facingMode/ideal size hang on some Win drivers / WebView2.
    const stream = await withTimeout(
      navigator.mediaDevices.getUserMedia({ audio: false, video: true }),
      12000,
      "Camera permission timed out"
    );
    if (cameraStream) {
      for (const track of cameraStream.getTracks()) track.stop();
    }
    cameraStream = stream;
    if (el.cameraPreview) {
      // Must be visible before play() — display:none makes WebView2 hang on play().
      el.cameraStage?.classList.add("on");
      el.cameraStage?.classList.remove("off");
      el.cameraPreview.srcObject = stream;
      await withTimeout(
        el.cameraPreview.play().catch(() => {}),
        4000,
        "Camera play timed out"
      );
    }
    setCameraUi(true);
    try {
      localStorage.setItem(CAMERA_KEY, "on");
    } catch {
      /* ignore */
    }
  } catch (err) {
    await stopCamera();
    const name = String(err?.name || "");
    const msg = String(err?.message || err || "");
    const denied =
      name === "NotAllowedError" ||
      name === "PermissionDeniedError" ||
      /permission/i.test(msg);
    const busyCam =
      name === "NotReadableError" ||
      name === "AbortError" ||
      /in use|busy|readable/i.test(msg);
    const timed = /timed out/i.test(msg);
    setCameraUi(
      false,
      denied
        ? "Permission denied"
        : busyCam
          ? "Camera in use"
          : timed
            ? "Camera timed out"
            : "Camera failed"
    );
  } finally {
    cameraBusy = false;
  }
}

el.cameraBtn?.addEventListener("click", () => {
  if (cameraBusy) return;
  if (cameraOn) stopCamera();
  else startCamera();
});

window.addEventListener("beforeunload", () => {
  if (cameraStream) {
    for (const track of cameraStream.getTracks()) track.stop();
  }
});

// Do not auto-start: WebView2 often blocks getUserMedia without a click.
setCameraUi(false);
try {
  if (localStorage.getItem(CAMERA_KEY) === "on" && el.cameraIdle) {
    el.cameraIdle.textContent = "Camera off · tap On";
  }
} catch {
  /* ignore */
}

initHudGauges();
runBootSequence();
connect();
render();
