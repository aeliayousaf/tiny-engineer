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
    if (p === "deepgram" || stage?.detail?.deepgram_tts) return "Deepgram TTS";
    if (p === "fish" || stage?.detail?.fish_tts) return "Fish Audio";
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
  return {
    chatgpt: null,
    elevenlabs: null,
    openai_tts: null,
    fish_tts: null,
    deepgram_tts: null,
    deepgram_stt: null,
  };
}

/** Rough Creator-plan estimate; matches speak.mjs / ELEVENLABS_USD_PER_1K_CREDITS. */
const EL_USD_PER_1K_CREDITS = 0.22;
/** OpenAI TTS list price; matches speak.mjs / OPENAI_TTS_USD_PER_1M. */
const OPENAI_TTS_USD_PER_1M = 15;
const OPENAI_TTS_HD_USD_PER_1M = 30;
/** Fish Audio ~$0.015 / 1k chars (override FISH_TTS_USD_PER_1K). */
const FISH_TTS_USD_PER_1K = 0.015;
/** Deepgram Aura ~$0.015 / 1k chars. */
const DEEPGRAM_TTS_USD_PER_1K = 0.015;

function estimateElevenUsd(el) {
  if (!el || typeof el !== "object") return 0;
  if (Number.isFinite(Number(el.usd))) return Number(el.usd);
  const credits = Number(el.character_cost) || Number(el.characters) || 0;
  return Math.round((credits / 1000) * EL_USD_PER_1K_CREDITS * 1e6) / 1e6;
}

function estimateOpenAiTtsUsd(o) {
  if (!o || typeof o !== "object") return 0;
  if (Number.isFinite(Number(o.usd)) && Number(o.usd) > 0) return Number(o.usd);
  const chars = Number(o.characters) || 0;
  const per1m = /hd/i.test(String(o.model || ""))
    ? OPENAI_TTS_HD_USD_PER_1M
    : OPENAI_TTS_USD_PER_1M;
  return Math.round((chars / 1e6) * per1m * 1e6) / 1e6;
}

function estimateDeepgramTtsUsd(o) {
  if (!o || typeof o !== "object") return 0;
  if (Number.isFinite(Number(o.usd)) && Number(o.usd) > 0) return Number(o.usd);
  const chars = Number(o.characters) || 0;
  return Math.round((chars / 1000) * DEEPGRAM_TTS_USD_PER_1K * 1e6) / 1e6;
}

function estimateFishTtsUsd(o) {
  if (!o || typeof o !== "object") return 0;
  if (Number.isFinite(Number(o.usd)) && Number(o.usd) > 0) return Number(o.usd);
  const chars = Number(o.characters) || 0;
  return Math.round((chars / 1000) * FISH_TTS_USD_PER_1K * 1e6) / 1e6;
}

/** Deepgram nova ~$0.0077 / min. */
const DEEPGRAM_STT_USD_PER_MIN = 0.0077;

function estimateDeepgramSttUsd(o) {
  if (!o || typeof o !== "object") return 0;
  if (Number.isFinite(Number(o.usd)) && Number(o.usd) > 0) return Number(o.usd);
  const sec = Number(o.duration_sec) || 0;
  return Math.round((sec / 60) * DEEPGRAM_STT_USD_PER_MIN * 1e6) / 1e6;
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
    const prev = turn.spend.openai_tts || { characters: 0, usd: 0, calls: 0 };
    const chars = Number(detail.openai_tts.characters) || 0;
    const addUsd = estimateOpenAiTtsUsd(detail.openai_tts);
    turn.spend.openai_tts = {
      characters: (prev.characters || 0) + chars,
      usd: Math.round(((Number(prev.usd) || 0) + addUsd) * 1e6) / 1e6,
      calls: (prev.calls || 0) + 1,
      model: detail.openai_tts.model || prev.model || null,
      voice: detail.openai_tts.voice || prev.voice || null,
    };
  }
  if (detail.fish_tts && typeof detail.fish_tts === "object") {
    const prev = turn.spend.fish_tts || { characters: 0, usd: 0, calls: 0 };
    const chars = Number(detail.fish_tts.characters) || 0;
    const addUsd = estimateFishTtsUsd(detail.fish_tts);
    turn.spend.fish_tts = {
      characters: (prev.characters || 0) + chars,
      usd: Math.round(((Number(prev.usd) || 0) + addUsd) * 1e6) / 1e6,
      calls: (prev.calls || 0) + 1,
      model: detail.fish_tts.model || prev.model || null,
      voice: detail.fish_tts.voice || prev.voice || null,
    };
  }
  if (detail.deepgram_tts && typeof detail.deepgram_tts === "object") {
    const prev = turn.spend.deepgram_tts || { characters: 0, usd: 0, calls: 0 };
    const chars = Number(detail.deepgram_tts.characters) || 0;
    const addUsd = estimateDeepgramTtsUsd(detail.deepgram_tts);
    turn.spend.deepgram_tts = {
      characters: (prev.characters || 0) + chars,
      usd: Math.round(((Number(prev.usd) || 0) + addUsd) * 1e6) / 1e6,
      calls: (prev.calls || 0) + 1,
      model: detail.deepgram_tts.model || prev.model || null,
      voice: detail.deepgram_tts.voice || prev.voice || null,
    };
  }
  if (detail.deepgram_stt && typeof detail.deepgram_stt === "object") {
    const prev = turn.spend.deepgram_stt || {
      duration_sec: 0,
      usd: 0,
      calls: 0,
    };
    const sec = Number(detail.deepgram_stt.duration_sec) || 0;
    const addUsd = estimateDeepgramSttUsd(detail.deepgram_stt);
    turn.spend.deepgram_stt = {
      duration_sec:
        Math.round(((Number(prev.duration_sec) || 0) + sec) * 1000) / 1000,
      usd: Math.round(((Number(prev.usd) || 0) + addUsd) * 1e6) / 1e6,
      calls: (prev.calls || 0) + 1,
      model: detail.deepgram_stt.model || prev.model || null,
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
/** Soft daily ChatGPT token budget for the GPT tok ring (from hub env). */
let openaiTokenBudget = 500_000;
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
  timingsCard: document.getElementById("timingsCard"),
  centerStack: document.getElementById("centerStack"),
  timingBars: document.getElementById("timingBars"),
  log: document.getElementById("log"),
  turnStrip: document.getElementById("turnStrip"),
  historyTotalUsd: document.getElementById("historyTotalUsd"),
  historyTotal: document.getElementById("historyTotal"),
  spendGraph: document.getElementById("spendGraph"),
  spendGraphAxis: document.getElementById("spendGraphAxis"),
  spendGraphTotals: document.getElementById("spendGraphTotals"),
  clearBtn: document.getElementById("clearBtn"),
  resetSpendBtn: document.getElementById("resetSpendBtn"),
  rebootBtn: document.getElementById("rebootBtn"),
  themeBtn: document.getElementById("themeBtn"),
  talkModeBtn: document.getElementById("talkModeBtn"),
  talkModeLabel: document.getElementById("talkModeLabel"),
  talkModeIco: document.getElementById("talkModeIco"),
  ttsProviderSelect: document.getElementById("ttsProviderSelect"),
  ttsProviderWrap: document.querySelector(".tts-provider-wrap"),
  ttsProviderIco: document.getElementById("ttsProviderIco"),
  opacityCtl: document.getElementById("opacityCtl"),
  opacityRange: document.getElementById("opacityRange"),
  opacityVal: document.getElementById("opacityVal"),
  volumeCtl: document.getElementById("volumeCtl"),
  volumeRange: document.getElementById("volumeRange"),
  volumeVal: document.getElementById("volumeVal"),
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
  ytLayer: document.getElementById("ytLayer"),
  ytFrame: document.getElementById("ytFrame"),
  ytTitle: document.getElementById("ytTitle"),
  ytClose: document.getElementById("ytClose"),
  cameraSnap: document.getElementById("cameraSnap"),
  cameraSnapBadge: document.getElementById("cameraSnapBadge"),
  cameraIdle: document.getElementById("cameraIdle"),
  gaugeLatencyVal: document.getElementById("gaugeLatencyVal"),
  gaugeTokensVal: document.getElementById("gaugeTokensVal"),
  gaugeCreditsVal: document.getElementById("gaugeCreditsVal"),
  gaugeCreditsCap: document.getElementById("gaugeCreditsCap"),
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

function setTtsProviderUi(provider, _label) {
  const p = String(provider || "").toLowerCase();
  // Deepgram is STT-only — legacy "deepgram" TTS maps to ElevenLabs voice.
  if (p === "openai" || p === "fable" || p === "chatgpt" || p === "gpt") {
    ttsProvider = "openai";
  } else if (
    p === "fish" ||
    p === "fishaudio" ||
    p === "fish-audio" ||
    p === "fa"
  ) {
    ttsProvider = "fish";
  } else {
    ttsProvider = "elevenlabs";
  }
  const fable = ttsProvider === "openai";
  const fish = ttsProvider === "fish";
  if (el.ttsProviderSelect && el.ttsProviderSelect.value !== ttsProvider) {
    el.ttsProviderSelect.value = ttsProvider;
  }
  if (el.ttsProviderIco) {
    el.ttsProviderIco.textContent = fable ? "🅕" : fish ? "🐟" : "🎙";
  }
  if (el.ttsProviderWrap) {
    el.ttsProviderWrap.classList.toggle("fable", fable);
    el.ttsProviderWrap.classList.toggle("fish", fish);
    el.ttsProviderWrap.classList.remove("deepgram");
    el.ttsProviderWrap.title = fable
      ? "Robot voice: OpenAI Fable"
      : fish
        ? "Robot voice: Fish Audio"
        : "Robot voice: ElevenLabs";
  }
  // Full refresh — voice gauge, totals pin, and turn spend all follow provider.
  render();
}

/** Mark a still-active stage done when a later stage proves it finished. */
function closeLingeringStage(turn, id, t, closedBy) {
  const st = turn?.stages?.[id];
  if (!st || st.status !== "active") return false;
  st.status = "done";
  st.endedAt = t;
  if (st.ms == null && st.startedAt != null) {
    st.ms = Math.max(0, t - st.startedAt);
  }
  st.detail = { ...st.detail, closed_by: closedBy };
  return true;
}

function stagePastStart(st) {
  return st && st.status && st.status !== "pending";
}

/** Heal turns where tts/end was dropped but play/done already advanced. */
function healSpeechStages(turn) {
  if (!turn?.stages) return;
  const t =
    turn.stages.done?.endedAt ||
    turn.stages.done?.startedAt ||
    turn.stages.play?.endedAt ||
    turn.stages.play?.startedAt ||
    Date.now();
  if (stagePastStart(turn.stages.play) || stagePastStart(turn.stages.done)) {
    closeLingeringStage(turn, "tts", t, "heal");
  }
  if (stagePastStart(turn.stages.done)) {
    closeLingeringStage(turn, "play", t, "heal");
  }
}

function applySnapshot(data) {
  turns = new Map((data.turns || []).map((t) => [t.id, t]));
  for (const turn of turns.values()) healSpeechStages(turn);
  currentTurnId = data.currentTurnId || null;
  if (followLive || !selectedTurnId || !turns.has(selectedTurnId)) {
    selectedTurnId = currentTurnId;
    followLive = true;
  }
  recentEvents = data.recentEvents || [];
  if (data.ledger) ledger = data.ledger;
  if (data.openaiTokenBudget != null) {
    const n = Number(data.openaiTokenBudget);
    if (Number.isFinite(n) && n > 0) openaiTokenBudget = n;
  }
  if (data.elevenlabsQuota) elevenlabsQuota = data.elevenlabsQuota;
  if (data.systemStats) systemStats = data.systemStats;
  if (data.talkAmplitude) startTalkAmplitude(data.talkAmplitude);
  if (data.talkMode) setTalkModeUi(data.talkMode);
  if (data.ttsProvider) {
    setTtsProviderUi(data.ttsProvider, data.ttsProviderLabel);
  }
  if (data.eyesFrame) showEyesFrame(data.eyesFrame);
  if (data.cameraDesired && typeof data.cameraDesired.on === "boolean") {
    applyCameraDesired(!!data.cameraDesired.on, data.cameraDesired.seq);
  }
  // After camera sync so a redundant "on" cannot clear a just-applied player.
  if ("youtubePlayer" in data) showYoutubePlayer(data.youtubePlayer);
  if (data.robotVolume) setRobotVolumeUi(data.robotVolume);
  render();
}

/** WebView can miss SSE — poll hub YouTube state (same idea as camera poll). */
async function pollYoutubePlayer() {
  try {
    const res = await fetch("/youtube", { cache: "no-store" });
    if (!res.ok) return;
    const body = await res.json();
    const player = body?.youtubePlayer || null;
    const key = player?.videoId
      ? `${player.videoId}|${player.t || 0}`
      : "";
    if (key === youtubePollKey) return;
    youtubePollKey = key;
    if (player?.videoId) {
      if (youtubeActiveId !== player.videoId || el.ytLayer?.hidden) {
        showYoutubePlayer(player);
      }
    } else if (youtubeActiveId) {
      showYoutubePlayer(null);
    }
  } catch {
    /* ignore */
  }
}
setInterval(() => {
  pollYoutubePlayer().catch(() => {});
}, 1000);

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
    // Safety: dropped tts/end must not leave the card stuck orange after play/done.
    if (
      (e.stage === "play" && (e.status === "start" || e.status === "end")) ||
      (e.stage === "done" && (e.status === "end" || e.status === "start"))
    ) {
      closeLingeringStage(turn, "tts", e.t, e.stage);
    }
    if (e.stage === "done" && (e.status === "end" || e.status === "start")) {
      closeLingeringStage(turn, "play", e.t, "done");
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
  if (id === "stt" && d.deepgram_stt) {
    const sec = Number(d.deepgram_stt.duration_sec) || 0;
    return `Deepgram · ${sec.toFixed(1)}s · ~${fmtUsd(estimateDeepgramSttUsd(d.deepgram_stt))}`;
  }
  if (id === "tts" && d.openai_tts) {
    return `${fmtInt(d.openai_tts.characters)} chars · OpenAI`;
  }
  if (id === "tts" && d.fish_tts) {
    return `${fmtInt(d.fish_tts.characters)} chars · Fish`;
  }
  if (id === "tts" && d.deepgram_tts) {
    return `${fmtInt(d.deepgram_tts.characters)} chars · Deepgram`;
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

/** Stage id with the highest finished ms this turn (null if none timed yet).
 *  Skip `play` — that clocks spoken clip length, not processing latency. */
function longestStageId(stages, ids) {
  let bestId = null;
  let bestMs = -1;
  for (const id of ids) {
    if (id === "play") continue;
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
  if (longest) card.title = "Longest processing stage (excludes play / speech length)";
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

const TIMINGS_MIN_PX = 104; // keep Stage timings usable while hero expands
let heroResizeRaf = 0;
function scheduleHeroResize() {
  if (!el.hero) return;
  if (heroResizeRaf) cancelAnimationFrame(heroResizeRaf);
  heroResizeRaf = requestAnimationFrame(() => {
    heroResizeRaf = 0;
    const hero = el.hero;
    const stack = el.centerStack || hero.parentElement;
    const stacked =
      stack &&
      stack.classList?.contains("center-stack") &&
      getComputedStyle(stack).display !== "contents";
    // Vertical / flattened grid uses display:contents — grid rows own height.
    // Clear any JS clamp so CSS minmax(0, fr) can shrink the cell.
    if (!stacked) {
      hero.style.maxHeight = "";
      hero.classList.remove("hero-resizing");
      el.timingsCard?.classList.remove("timings-compressed");
      return;
    }
    const stackH = stack.clientHeight || window.innerHeight;
    const gap = 9; // ~0.55rem column gap
    const timingsReserve = TIMINGS_MIN_PX + gap;
    const cap = Math.max(168, stackH - timingsReserve);
    // Natural content height (ignore current max-height clamp).
    const prevMax = hero.style.maxHeight;
    hero.style.maxHeight = "none";
    const natural = Math.ceil(hero.scrollHeight);
    hero.style.maxHeight = prevMax || "";
    const target = Math.min(Math.max(natural, 168), cap);
    const current = Math.round(hero.getBoundingClientRect().height) || target;
    if (el.timingsCard) {
      el.timingsCard.classList.toggle("timings-compressed", target > stackH * 0.62);
    }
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
  const longest = longestStageId(stages, ids);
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
      if (id === longest) tr.className = "longest-row";
      tr.innerHTML = `
        <td>${STAGE_ICONS[id] || ""} ${escapeHtml(stageLabel(id, st))}</td>
        <td>${escapeHtml(st.status || "—")}</td>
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
        id === longest ? "longest" : "",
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
  // OpenAI has no prepaid "tokens left" wallet on a normal API key (unlike
  // ElevenLabs). The number is today's real usage from chat `usage` totals;
  // the ring is vs a soft daily budget (hub OPENAI_DAILY_TOKEN_BUDGET).
  const tokCap = Math.max(
    1,
    Number(openaiTokenBudget) > 0 ? Number(openaiTokenBudget) : 500_000
  );
  const tokN = tok != null ? Number(tok) : null;
  setGauge(
    "tokens",
    tokN != null ? Math.min(1, tokN / tokCap) : 0,
    tokN != null ? fmtCompact(tokN) : "—"
  );
  const tokGauge = document.querySelector('.gauge[data-gauge="tokens"]');
  if (tokGauge) {
    tokGauge.title =
      tokN != null
        ? `ChatGPT today · ${fmtInt(tokN)} tokens (API usage) · ring vs ${fmtCompact(tokCap)} daily budget`
        : `ChatGPT tokens today · ring vs ${fmtCompact(tokCap)} daily budget`;
  }

  // Voice gauge follows active TTS voice (EL quota / Fable today).
  // ChatGPT tokens stay on the middle gauge. Deepgram is STT-only.
  renderVoiceGauge(turn);
}

/** Soft daily char budgets for ring fill when the provider has no live quota API. */
const VOICE_SOFT_DAILY = {
  openai: 30_000,
  fish: 30_000,
  elevenlabs: 10_000,
};

function setVoiceGaugeMeta(provider, caption, title) {
  const elGauge = document.querySelector('.gauge[data-gauge="credits"]');
  if (el.gaugeCreditsCap) el.gaugeCreditsCap.textContent = caption;
  if (elGauge) {
    elGauge.dataset.tts = provider;
    elGauge.title = title;
  }
}

function renderVoiceGauge(turn) {
  const provider = ttsProvider || "elevenlabs";

  if (provider === "openai") {
    const bucket = ledger?.today?.openai_tts || turn?.spend?.openai_tts || {};
    const chars = Number(bucket.characters) || 0;
    const usd = estimateOpenAiTtsUsd(bucket);
    const cap = VOICE_SOFT_DAILY.openai;
    setGauge(
      "credits",
      chars > 0 ? Math.min(1, chars / cap) : 0,
      chars > 0 ? fmtCompact(chars) : "0"
    );
    setVoiceGaugeMeta(
      "openai",
      "Fable",
      `OpenAI Fable today · ${fmtInt(chars)} chars · ~${fmtUsd(usd)}` +
        (bucket.model ? ` · ${bucket.model}` : "")
    );
    return;
  }

  if (provider === "fish") {
    const bucket = ledger?.today?.fish_tts || turn?.spend?.fish_tts || {};
    const chars = Number(bucket.characters) || 0;
    const usd = estimateFishTtsUsd(bucket);
    const cap = VOICE_SOFT_DAILY.fish;
    setGauge(
      "credits",
      chars > 0 ? Math.min(1, chars / cap) : 0,
      chars > 0 ? fmtCompact(chars) : "0"
    );
    setVoiceGaugeMeta(
      "fish",
      "Fish",
      `Fish Audio today · ${fmtInt(chars)} chars · ~${fmtUsd(usd)}` +
        (bucket.model ? ` · ${bucket.model}` : "")
    );
    return;
  }

  // ElevenLabs: subscription remaining / limit when available.
  const q = elevenlabsQuota;
  if (q?.ok && q.character_limit > 0) {
    const left = Number(q.character_remaining) || 0;
    const limit = Number(q.character_limit) || 1;
    const pct = Math.max(0, Math.min(1, left / limit));
    setGauge("credits", pct, `${fmtCompact(left)}/${fmtCompact(limit)}`);
    setVoiceGaugeMeta(
      "elevenlabs",
      "EL left",
      `ElevenLabs ${fmtInt(left)} / ${fmtInt(limit)} characters left` +
        (q.tier ? ` · ${q.tier}` : "")
    );
    return;
  }

  const crVal =
    turn?.spend?.elevenlabs?.character_cost != null
      ? turn.spend.elevenlabs.character_cost
      : ledger?.today?.elevenlabs?.character_cost;
  const charsToday =
    turn?.spend?.elevenlabs?.characters != null
      ? turn.spend.elevenlabs.characters
      : ledger?.today?.elevenlabs?.characters;
  const used = crVal != null ? Number(crVal) : Number(charsToday) || 0;
  setGauge(
    "credits",
    used > 0 ? Math.min(1, used / VOICE_SOFT_DAILY.elevenlabs) : 0,
    used > 0 ? fmtCompact(used) : "—"
  );
  let title = "ElevenLabs characters remaining (subscription)";
  if (q?.error === "missing_user_read_permission") {
    title =
      "ElevenLabs API key needs user_read permission (or set ELEVENLABS_CHARACTER_REMAINING in %APPDATA%\\tiny-engineer\\env)";
  } else if (q?.error) {
    title = `ElevenLabs quota unavailable (${q.error})`;
  } else if (used > 0) {
    title = `ElevenLabs today · ${fmtInt(used)} credits/chars (quota API unavailable)`;
  }
  setVoiceGaugeMeta("elevenlabs", "EL left", title);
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
  // Future startedAt = upload/prime lead-in; stay flat until audio should start.
  if (elapsed < 0) {
    setBarsFlat();
    talkAmpRaf = requestAnimationFrame(paintTalkFrame);
    return;
  }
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
  const oai = bucket.openai_tts || {};
  const fish = bucket.fish_tts || {};
  const dgTts = bucket.deepgram_tts || {};
  const dgStt = bucket.deepgram_stt || {};
  const dgSttSec = Number(dgStt.duration_sec) || 0;
  const dgSttUsd = estimateDeepgramSttUsd(dgStt);
  const dgTtsUsd = estimateDeepgramTtsUsd(dgTts);
  const dgUsd = Math.round((dgSttUsd + dgTtsUsd) * 1e6) / 1e6;
  const fishChars = Number(fish.characters) || 0;
  const fishUsd = estimateFishTtsUsd(fish);
  const oaiChars = Number(oai.characters) || 0;
  const oaiUsd = estimateOpenAiTtsUsd(oai);
  const showFish =
    fishChars > 0 || fishUsd > 0 || ttsProvider === "fish" || (Number(fish.calls) || 0) > 0;
  const showOai =
    oaiChars > 0 || oaiUsd > 0 || ttsProvider === "openai" || (Number(oai.calls) || 0) > 0;
  const rows = [];
  rows.push(
    `<div class="spend-row"><strong>ChatGPT</strong> ${fmtInt(cg.total_tokens || 0)} tok · ${fmtUsd(cg.usd || 0)}</div>`
  );
  // Active voice first so Fish/Fable are not clipped under the totals card fold.
  if (ttsProvider === "fish") {
    rows.push(
      `<div class="spend-row active-tts"><strong>Fish Audio</strong> ${fmtInt(fishChars)} chars · ~${fmtUsd(fishUsd)}</div>`
    );
  } else if (ttsProvider === "openai") {
    rows.push(
      `<div class="spend-row active-tts"><strong>OpenAI TTS</strong> ${fmtInt(oaiChars)} chars · ~${fmtUsd(oaiUsd)}</div>`
    );
  } else {
    rows.push(
      `<div class="spend-row active-tts"><strong>ElevenLabs</strong> ${fmtInt(elb.characters || 0)} chars · ${fmtInt(elb.character_cost || 0)} cr · ~${fmtUsd(estimateElevenUsd(elb))}</div>`
    );
  }
  rows.push(
    `<div class="spend-row"><strong>Deepgram</strong> STT ${dgSttSec.toFixed(1)}s · TTS ${fmtInt(dgTts.characters || 0)} ch · ~${fmtUsd(dgUsd)}</div>`
  );
  if (ttsProvider !== "elevenlabs") {
    rows.push(
      `<div class="spend-row"><strong>ElevenLabs</strong> ${fmtInt(elb.characters || 0)} chars · ${fmtInt(elb.character_cost || 0)} cr · ~${fmtUsd(estimateElevenUsd(elb))}</div>`
    );
  }
  if (showFish && ttsProvider !== "fish") {
    rows.push(
      `<div class="spend-row"><strong>Fish Audio</strong> ${fmtInt(fishChars)} chars · ~${fmtUsd(fishUsd)}</div>`
    );
  }
  if (showOai && ttsProvider !== "openai") {
    rows.push(
      `<div class="spend-row"><strong>OpenAI TTS</strong> ${fmtInt(oaiChars)} chars · ~${fmtUsd(oaiUsd)}</div>`
    );
  }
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
        if (e.deepgram_stt) {
          const sec = Number(e.deepgram_stt.duration_sec) || 0;
          bits.push(
            `DG STT ${sec.toFixed(1)}s · ~${fmtUsd(estimateDeepgramSttUsd(e.deepgram_stt))}`
          );
        }
        if (e.deepgram_tts) {
          bits.push(
            `DG TTS ${fmtInt(e.deepgram_tts.characters)} ch · ~${fmtUsd(estimateDeepgramTtsUsd(e.deepgram_tts))}`
          );
        }
        if (e.openai_tts) {
          bits.push(
            `OpenAI TTS ${fmtInt(e.openai_tts.characters)} ch · ~${fmtUsd(estimateOpenAiTtsUsd(e.openai_tts))}`
          );
        }
        if (e.fish_tts) {
          bits.push(
            `Fish ${fmtInt(e.fish_tts.characters)} ch · ~${fmtUsd(estimateFishTtsUsd(e.fish_tts))}`
          );
        }
        return `<div class="entry"><strong>${time}</strong> · ${src} · ${bits.join(" · ") || "—"}</div>`;
      })
      .join("");
  }
  renderSpendGraph();
}

function renderSpend(turn) {
  if (!el.spendChatgpt || !el.spendEleven) return;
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

  const prefer =
    ttsProvider === "openai"
      ? "openai"
      : ttsProvider === "fish"
        ? "fish"
        : "elevenlabs";
  const elSpend = spend.elevenlabs;
  const oaiSpend = spend.openai_tts;
  const fishSpend = spend.fish_tts;
  if (prefer === "openai" && oaiSpend) {
    el.spendEleven.innerHTML =
      `<strong>OpenAI Fable</strong> ${fmtInt(oaiSpend.characters)} chars` +
      ` · ~${fmtUsd(estimateOpenAiTtsUsd(oaiSpend))}` +
      (oaiSpend.model ? ` · ${escapeHtml(oaiSpend.model)}` : "");
  } else if (prefer === "fish" && fishSpend) {
    el.spendEleven.innerHTML =
      `<strong>Fish Audio</strong> ${fmtInt(fishSpend.characters)} chars` +
      ` · ~${fmtUsd(estimateFishTtsUsd(fishSpend))}` +
      (fishSpend.model ? ` · ${escapeHtml(fishSpend.model)}` : "");
  } else if (prefer === "elevenlabs" && elSpend) {
    el.spendEleven.innerHTML =
      `<strong>ElevenLabs</strong> ${fmtInt(elSpend.characters)} chars` +
      ` · ${fmtInt(elSpend.character_cost)} credits` +
      ` · ~${fmtUsd(estimateElevenUsd(elSpend))}` +
      (elSpend.model ? ` · ${escapeHtml(elSpend.model)}` : "");
  } else if (fishSpend) {
    el.spendEleven.innerHTML =
      `<strong>Fish Audio</strong> ${fmtInt(fishSpend.characters)} chars` +
      ` · ~${fmtUsd(estimateFishTtsUsd(fishSpend))}` +
      (fishSpend.model ? ` · ${escapeHtml(fishSpend.model)}` : "");
  } else if (oaiSpend) {
    el.spendEleven.innerHTML =
      `<strong>OpenAI Fable</strong> ${fmtInt(oaiSpend.characters)} chars` +
      ` · ~${fmtUsd(estimateOpenAiTtsUsd(oaiSpend))}` +
      (oaiSpend.model ? ` · ${escapeHtml(oaiSpend.model)}` : "");
  } else if (elSpend) {
    el.spendEleven.innerHTML =
      `<strong>ElevenLabs</strong> ${fmtInt(elSpend.characters)} chars` +
      ` · ${fmtInt(elSpend.character_cost)} credits` +
      ` · ~${fmtUsd(estimateElevenUsd(elSpend))}` +
      (elSpend.model ? ` · ${escapeHtml(elSpend.model)}` : "");
  } else {
    el.spendEleven.textContent =
      prefer === "openai"
        ? "OpenAI Fable —"
        : prefer === "fish"
          ? "Fish Audio —"
          : "ElevenLabs —";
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
  const oai = estimateOpenAiTtsUsd(today.openai_tts || {});
  const fish = estimateFishTtsUsd(today.fish_tts || {});
  const dgTts = estimateDeepgramTtsUsd(today.deepgram_tts || {});
  const dgStt = estimateDeepgramSttUsd(today.deepgram_stt || {});
  return Math.round((cg + el + oai + fish + dgTts + dgStt) * 1e6) / 1e6;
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

function dayDeepgramUsd(d) {
  return (
    Math.max(0, Number(d?.deepgramSttUsd) || 0) +
    Math.max(0, Number(d?.deepgramTtsUsd) || 0)
  );
}

function dayTtsUsd(d) {
  return (
    Math.max(0, Number(d?.elevenUsd) || 0) +
    Math.max(0, Number(d?.fishTtsUsd) || 0) +
    Math.max(0, Number(d?.openaiTtsUsd) || 0) +
    Math.max(0, Number(d?.deepgramTtsUsd) || 0) +
    Math.max(0, Number(d?.deepgramSttUsd) || 0)
  );
}

function dayPartsUsd(d) {
  return {
    gpt: Math.max(0, Number(d?.chatgptUsd) || 0),
    elu: Math.max(0, Number(d?.elevenUsd) || 0),
    fish: Math.max(0, Number(d?.fishTtsUsd) || 0),
    oai: Math.max(0, Number(d?.openaiTtsUsd) || 0),
    dg: dayDeepgramUsd(d),
    total: Math.max(0, Number(d?.totalUsd) || 0),
  };
}

/** Sqrt scale so a $1.50 peak does not hide $0.01 days. */
function spendVisual(v, max) {
  const m = Math.max(0.0001, Number(max) || 0.0001);
  const n = Math.max(0, Number(v) || 0);
  return Math.sqrt(n) / Math.sqrt(m);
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
  const MIN_SEG = 2.2; // px — keep small spend days readable
  const MIN_DAY = 4;

  if (el.spendGraphTotals) {
    if (!series.length) {
      el.spendGraphTotals.textContent = "";
    } else {
      const gptSum = series.reduce(
        (s, d) => s + (Number(d.chatgptUsd) || 0),
        0
      );
      const ttsSum = series.reduce((s, d) => s + dayTtsUsd(d), 0);
      const allSum = series.reduce((s, d) => s + (Number(d.totalUsd) || 0), 0);
      el.spendGraphTotals.textContent =
        `GPT ${fmtUsd(gptSum)} · TTS ${fmtUsd(ttsSum)} · Σ ${fmtUsd(allSum)}`;
      el.spendGraphTotals.title =
        `Last ${series.length} days · ChatGPT ${fmtUsd(gptSum)} · ` +
        `TTS (ElevenLabs + Fish + OpenAI + Deepgram) ${fmtUsd(ttsSum)} · ` +
        `all ${fmtUsd(allSum)}`;
    }
  }

  if (!series.length) {
    svg.innerHTML = "";
    if (el.spendGraphAxis) el.spendGraphAxis.textContent = "";
    return;
  }

  const max = Math.max(
    0.0001,
    ...series.map((d) => {
      const p = dayPartsUsd(d);
      return Math.max(p.total, p.gpt, p.elu, p.fish, p.oai, p.dg);
    })
  );
  const n = series.length;
  const gap = 1.2;
  const barW = Math.max(2.5, (innerW - gap * (n - 1)) / n);

  const parts = [];
  parts.push(
    `<line class="sg-base" x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" />`
  );

  series.forEach((d, i) => {
    const x = padL + i * (barW + gap);
    const { gpt, elu, fish, oai, dg, total } = dayPartsUsd(d);
    const raw = [
      { cls: "sg-el", v: elu },
      { cls: "sg-oai", v: oai },
      { cls: "sg-fish", v: fish },
      { cls: "sg-dg", v: dg },
      { cls: "sg-gpt", v: gpt },
    ];
    const active = raw.filter((s) => s.v > 0);
    const title =
      `${d.label || d.day}: total ${fmtUsd(total)}` +
      ` · GPT ${fmtUsd(gpt)} · TTS ${fmtUsd(dayTtsUsd(d))}` +
      ` (EL ${fmtUsd(elu)} · Fish ${fmtUsd(fish)} · OAI ${fmtUsd(oai)} · DG ${fmtUsd(dg)})`;

    if (!active.length) {
      parts.push(
        `<rect class="sg-empty" x="${x.toFixed(2)}" y="${(H - padB - 1).toFixed(2)}" width="${barW.toFixed(2)}" height="1"><title>${escapeHtml(title)}</title></rect>`
      );
      return;
    }

    // Proportional stack with a floor so tiny days stay visible under a big peak.
    let heights = active.map((s) => spendVisual(s.v, max) * innerH);
    let sumH = heights.reduce((a, b) => a + b, 0);
    if (sumH < MIN_DAY) {
      const scale = MIN_DAY / Math.max(sumH, 0.001);
      heights = heights.map((h) => h * scale);
      sumH = MIN_DAY;
    }
    heights = heights.map((h) => Math.max(h, MIN_SEG));
    // Re-fit if floors pushed the stack past the plot.
    sumH = heights.reduce((a, b) => a + b, 0);
    if (sumH > innerH) {
      const scale = innerH / sumH;
      heights = heights.map((h) => h * scale);
    }

    let y = H - padB;
    active.forEach((s, idx) => {
      const h = heights[idx];
      y -= h;
      parts.push(
        `<rect class="${s.cls}" x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${barW.toFixed(2)}" height="${h.toFixed(2)}"><title>${escapeHtml(title)}</title></rect>`
      );
    });
  });

  // Total line (same sqrt scale as bars).
  const pts = series
    .map((d, i) => {
      const x = padL + i * (barW + gap) + barW / 2;
      const t = Number(d.totalUsd) || 0;
      let h = spendVisual(t, max) * innerH;
      if (t > 0 && h < MIN_DAY) h = MIN_DAY;
      const y = H - padB - h;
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
    const spendDays = series.filter((d) => (Number(d.totalUsd) || 0) > 0).length;
    el.spendGraphAxis.innerHTML =
      `<span>${escapeHtml(first)}</span>` +
      `<span>${spendDays} day${spendDays === 1 ? "" : "s"} · peak ${escapeHtml(peak?.label || "")} ${escapeHtml(fmtUsd(peak?.totalUsd || 0))}</span>` +
      `<span>${escapeHtml(last)}</span>`;
  }
}

function formatTurnCost(turn) {
  const spend = turn?.spend || emptySpend();
  const cg = spend.chatgpt;
  const elb = spend.elevenlabs;
  const oai = spend.openai_tts;
  const fish = spend.fish_tts;
  const dg = spend.deepgram_tts;
  const dgStt = spend.deepgram_stt;
  const detail = [];
  const tip = [];
  const cgUsd = cg ? Number(cg.usd) || 0 : 0;
  const elUsd = elb ? estimateElevenUsd(elb) : 0;
  const oaiUsd = oai ? estimateOpenAiTtsUsd(oai) : 0;
  const fishUsd = fish ? estimateFishTtsUsd(fish) : 0;
  const dgUsd = dg ? estimateDeepgramTtsUsd(dg) : 0;
  const dgSttUsd = dgStt ? estimateDeepgramSttUsd(dgStt) : 0;
  const totalUsd =
    Math.round(
      (cgUsd + elUsd + oaiUsd + fishUsd + dgUsd + dgSttUsd) * 1e6
    ) / 1e6;
  const hasSpend = !!(cg || elb || oai || fish || dg || dgStt);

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
  if (dgStt) {
    const sec = Number(dgStt.duration_sec) || 0;
    detail.push(`DG STT ${sec.toFixed(1)}s · ${fmtUsd(dgSttUsd)}`);
    tip.push(
      `Deepgram STT ${sec.toFixed(1)}s · ~${fmtUsd(dgSttUsd)}` +
        (dgStt.model ? ` · ${dgStt.model}` : "")
    );
  }
  if (dg) {
    detail.push(`DG TTS ${fmtInt(dg.characters)} ch · ${fmtUsd(dgUsd)}`);
    tip.push(
      `Deepgram TTS ${fmtInt(dg.characters)} chars · ~${fmtUsd(dgUsd)}` +
        (dg.model ? ` · ${dg.model}` : "")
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
  }
  if (fish) {
    detail.push(`Fish ${fmtInt(fish.characters)} ch · ${fmtUsd(fishUsd)}`);
    tip.push(
      `Fish Audio ${fmtInt(fish.characters)} chars · ~${fmtUsd(fishUsd)}` +
        (fish.model ? ` · ${fish.model}` : "")
    );
  }
  if (oai) {
    detail.push(`Fable ${fmtInt(oai.characters)} ch · ${fmtUsd(oaiUsd)}`);
    tip.push(
      `OpenAI Fable ${fmtInt(oai.characters)} chars · ~${fmtUsd(oaiUsd)}` +
        (oai.model ? ` · ${oai.model}` : "")
    );
  }
  if (hasSpend) {
    const parts = [
      cg ? `ChatGPT ${fmtUsd(cgUsd)}` : null,
      dgStt ? `DG STT ~${fmtUsd(dgSttUsd)}` : null,
      dg ? `DG TTS ~${fmtUsd(dgUsd)}` : null,
      elb ? `ElevenLabs ~${fmtUsd(elUsd)}` : null,
      fish ? `Fish ~${fmtUsd(fishUsd)}` : null,
      oai ? `Fable ~${fmtUsd(oaiUsd)}` : null,
    ].filter(Boolean);
    tip.unshift(`Total ${fmtUsd(totalUsd)} (${parts.join(" + ")})`);
  }
  return {
    totalUsd,
    totalText: hasSpend && totalUsd > 0 ? fmtUsd(totalUsd) : "—",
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
    const oai = estimateOpenAiTtsUsd(ledger?.today?.openai_tts || {});
    const fish = estimateFishTtsUsd(ledger?.today?.fish_tts || {});
    const dgTts = estimateDeepgramTtsUsd(ledger?.today?.deepgram_tts || {});
    const dgStt = estimateDeepgramSttUsd(ledger?.today?.deepgram_stt || {});
    el.historyTotal.title = hasToday
      ? `Today ${fmtUsd(todayUsd)} · ChatGPT ${fmtUsd(cg)} + DG STT ~${fmtUsd(dgStt)} + DG TTS ~${fmtUsd(dgTts)} + ElevenLabs ~${fmtUsd(elu)} + Fish ~${fmtUsd(fish)} + OpenAI TTS ~${fmtUsd(oai)} (resets daily; graph keeps history)`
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
      } else if (msg.type === "camera") {
        applyCameraDesired(!!msg.on, msg.seq);
      } else if (msg.type === "cameraGrab" && msg.id) {
        grabLiveCameraFrame(String(msg.id));
      } else if (msg.type === "youtube") {
        showYoutubePlayer(msg.youtubePlayer);
      } else if (msg.type === "robotVolume" && msg.robotVolume) {
        setRobotVolumeUi(msg.robotVolume);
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

el.ttsProviderSelect?.addEventListener("change", async () => {
  const next = el.ttsProviderSelect.value || "elevenlabs";
  const prev = ttsProvider;
  // Optimistic UI; revert if the hub rejects the change.
  setTtsProviderUi(next);
  try {
    const res = await fetch("/tts-provider", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: next }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.provider) {
      setTtsProviderUi(prev);
      return;
    }
    setTtsProviderUi(body.provider, body.label);
  } catch {
    setTtsProviderUi(prev);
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

el.rebootBtn?.addEventListener("click", async () => {
  if (el.rebootBtn.disabled) return;
  el.rebootBtn.disabled = true;
  el.rebootBtn.classList.add("busy");
  if (el.conn) {
    el.conn.textContent = "Rebooting…";
    el.conn.classList.remove("ok", "bad");
  }
  try {
    await fetch("/reboot", { method: "POST" });
  } catch {
    /* hub dies mid-request — expected */
  }
  // Window is usually killed + relaunched by -Restart. If this page survives
  // (browser tab), poll until the hub is back then hard-reload.
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 400));
    try {
      const res = await fetch(`/?_reboot=${Date.now()}`, { cache: "no-store" });
      if (res.ok) {
        location.reload();
        return;
      }
    } catch {
      /* still down */
    }
  }
  el.rebootBtn.disabled = false;
  el.rebootBtn.classList.remove("busy");
  if (el.conn) {
    el.conn.textContent = "Reboot timed out";
    el.conn.classList.add("bad");
  }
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

const EXPAND_SCALE = 1.55;
const EXPAND_PAD = 20;

/** @type {HTMLElement | null} */
let scrollExpandCard = null;
/** @type {HTMLElement | null} */
let scrollExpandPlaceholder = null;
let scrollExpandClearing = false;

function resetExpandInlineStyles(card) {
  if (!card) return;
  card.style.position = "";
  card.style.left = "";
  card.style.top = "";
  card.style.width = "";
  card.style.height = "";
  card.style.right = "";
  card.style.bottom = "";
  card.style.margin = "";
  card.style.zIndex = "";
  card.style.gridArea = "";
}

function expandTargetBox(card, rect) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const pad = EXPAND_PAD;
  const maxW = Math.max(120, vw - pad * 2);
  const maxH = Math.max(120, vh - pad * 2);
  const isMachine = card.classList.contains("machine-card");
  const isHero = card.classList.contains("hero");

  let tw;
  let th;
  if (isMachine) {
    // Wider sheet so rings can sit left and details right at readable size.
    tw = Math.min(
      maxW,
      Math.max(rect.width * 2.1, Math.min(920, vw * 0.72))
    );
    th = maxH;
  } else if (isHero) {
    // Pipeline needs room — nearly full viewport so stage cards can grow.
    tw = Math.min(maxW, Math.max(rect.width * 1.9, vw * 0.9));
    th = Math.min(maxH, Math.max(rect.height * 1.75, vh * 0.86));
  } else {
    tw = Math.min(rect.width * EXPAND_SCALE, maxW);
    th = Math.min(rect.height * EXPAND_SCALE, maxH);
  }

  // Start from the card's center, then pull toward viewport center and clamp
  // so left/right (and tall) panels are not cut off at the edges.
  let left = rect.left + (rect.width - tw) / 2;
  let top = rect.top + (rect.height - th) / 2;
  const centerLeft = (vw - tw) / 2;
  const centerTop = (vh - th) / 2;
  const onLeft = rect.left < vw * 0.28;
  const onRight = rect.right > vw * 0.72;
  const onEdgeY = rect.top < vh * 0.18 || rect.bottom > vh * 0.82;
  if (isMachine || isHero || onLeft || onRight) {
    left = centerLeft * 0.88 + left * 0.12;
  }
  if (isMachine || isHero || onEdgeY) {
    top = centerTop * 0.88 + top * 0.12;
  }
  left = Math.min(Math.max(pad, left), vw - pad - tw);
  top = Math.min(Math.max(pad, top), vh - pad - th);
  return { left, top, tw, th };
}

function applyExpandGeometry(card, box, { animate } = { animate: true }) {
  const apply = () => {
    card.style.left = `${box.left}px`;
    card.style.top = `${box.top}px`;
    card.style.width = `${box.tw}px`;
    card.style.height = `${box.th}px`;
  };
  if (animate) {
    requestAnimationFrame(() => requestAnimationFrame(apply));
  } else {
    apply();
  }
}

function clearScrollExpand({ animate = true } = {}) {
  if (!scrollExpandCard || scrollExpandClearing) return;
  const card = scrollExpandCard;
  const ph = scrollExpandPlaceholder;
  scrollExpandClearing = true;

  const finish = () => {
    card.classList.remove("is-scroll-expanded");
    resetExpandInlineStyles(card);
    if (ph?.parentElement) ph.remove();
    if (scrollExpandPlaceholder === ph) scrollExpandPlaceholder = null;
    if (scrollExpandCard === card) scrollExpandCard = null;
    document.documentElement.classList.remove("te-focusing");
    scrollExpandClearing = false;
  };

  if (animate && ph) {
    const r = ph.getBoundingClientRect();
    card.style.left = `${r.left}px`;
    card.style.top = `${r.top}px`;
    card.style.width = `${r.width}px`;
    card.style.height = `${r.height}px`;
    let done = false;
    const once = () => {
      if (done) return;
      done = true;
      card.removeEventListener("transitionend", onEnd);
      finish();
    };
    const onEnd = (e) => {
      if (e.target !== card) return;
      if (e.propertyName !== "left" && e.propertyName !== "width") return;
      once();
    };
    card.addEventListener("transitionend", onEnd);
    window.setTimeout(once, 480);
    return;
  }
  finish();
}

function setScrollExpandCard(card) {
  if (scrollExpandClearing) return;
  if (scrollExpandCard && scrollExpandCard !== card) {
    clearScrollExpand({ animate: false });
  }
  if (scrollExpandCard === card) return;

  const rect = card.getBoundingClientRect();
  const parent = card.parentElement;
  if (!parent) return;

  const ph = document.createElement("div");
  ph.className = "te-expand-placeholder";
  ph.setAttribute("aria-hidden", "true");
  const gridArea = getComputedStyle(card).gridArea;
  if (gridArea && gridArea !== "auto") ph.style.gridArea = gridArea;
  ph.style.width = `${rect.width}px`;
  ph.style.height = `${rect.height}px`;
  ph.style.minWidth = `${rect.width}px`;
  ph.style.minHeight = `${rect.height}px`;
  // Keep flex children (center stack) from collapsing the slot.
  if (getComputedStyle(parent).display.includes("flex")) {
    ph.style.flex = "1 1 auto";
  }
  parent.insertBefore(ph, card);

  scrollExpandPlaceholder = ph;
  scrollExpandCard = card;
  card.classList.add("is-scroll-expanded");
  document.documentElement.classList.add("te-focusing");

  card.style.position = "fixed";
  card.style.zIndex = "80";
  card.style.left = `${rect.left}px`;
  card.style.top = `${rect.top}px`;
  card.style.width = `${rect.width}px`;
  card.style.height = `${rect.height}px`;
  card.style.margin = "0";

  const box = expandTargetBox(card, rect);
  applyExpandGeometry(card, box, { animate: true });
}

function cardForScrollExpand(target) {
  if (!(target instanceof Element)) return null;
  const card = target.closest(".card");
  if (!card) return null;
  const bento = document.querySelector(".bento");
  if (!bento || !bento.contains(card)) return null;
  return /** @type {HTMLElement} */ (card);
}

function isScrollExpandInteractive(target) {
  if (!(target instanceof Element)) return false;
  return !!target.closest(
    "button, a, input, select, textarea, label, option, [role='button']"
  );
}

document.addEventListener("click", (e) => {
  if (isScrollExpandInteractive(e.target)) return;
  const card = cardForScrollExpand(e.target);
  if (!card) return;
  e.preventDefault();
  if (scrollExpandCard === card) {
    clearScrollExpand({ animate: true });
    return;
  }
  setScrollExpandCard(card);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && scrollExpandCard) {
    clearScrollExpand({ animate: true });
  }
});

window.addEventListener("resize", () => {
  if (!scrollExpandCard || scrollExpandClearing) return;
  const slot = scrollExpandPlaceholder?.getBoundingClientRect?.();
  if (!slot || !slot.width) return;
  const box = expandTargetBox(scrollExpandCard, slot);
  applyExpandGeometry(scrollExpandCard, box, { animate: false });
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

let robotVolume = 70;
let volumeDragging = false;
let volumeSaveTimer = 0;
let volumeBusy = false;

function setRobotVolumeUi(state, { force = false } = {}) {
  if (!state || typeof state !== "object") return;
  const n = Math.max(0, Math.min(100, Math.round(Number(state.volume) || 70)));
  robotVolume = n;
  if ((!volumeDragging || force) && el.volumeRange) {
    if (Number(el.volumeRange.value) !== n) el.volumeRange.value = String(n);
  }
  if (el.volumeVal) el.volumeVal.textContent = `${n}%`;
  el.volumeCtl?.classList.toggle("err", state.ok === false);
  if (state.ok === false && state.error && el.volumeCtl) {
    el.volumeCtl.title = `Robot volume — ${state.error}`;
  } else if (el.volumeCtl) {
    el.volumeCtl.title = "Robot speaker volume (POST /settings volume)";
  }
}

async function postRobotVolume(n) {
  const volume = Math.max(0, Math.min(100, Math.round(Number(n) || 0)));
  if (volumeBusy) return;
  volumeBusy = true;
  el.volumeCtl?.classList.add("busy");
  try {
    const res = await fetch("/robot-volume", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ volume }),
    });
    const body = await res.json().catch(() => ({}));
    setRobotVolumeUi(
      {
        volume: Number(body.volume) || volume,
        ok: !!body.ok,
        error: body.error,
      },
      { force: true }
    );
  } catch (err) {
    setRobotVolumeUi(
      {
        volume: robotVolume,
        ok: false,
        error: String(err?.message || err),
      },
      { force: true }
    );
  } finally {
    volumeBusy = false;
    el.volumeCtl?.classList.remove("busy");
  }
}

function scheduleRobotVolumeSave(n) {
  if (el.volumeVal) el.volumeVal.textContent = `${n}%`;
  if (volumeSaveTimer) clearTimeout(volumeSaveTimer);
  volumeSaveTimer = window.setTimeout(() => {
    volumeSaveTimer = 0;
    postRobotVolume(n);
  }, 280);
}

el.volumeRange?.addEventListener("pointerdown", () => {
  volumeDragging = true;
});
el.volumeRange?.addEventListener("pointerup", () => {
  volumeDragging = false;
});
el.volumeRange?.addEventListener("input", () => {
  const n = Math.max(0, Math.min(100, Math.round(Number(el.volumeRange.value) || 0)));
  robotVolume = n;
  scheduleRobotVolumeSave(n);
});
el.volumeRange?.addEventListener("change", () => {
  volumeDragging = false;
  const n = Math.max(0, Math.min(100, Math.round(Number(el.volumeRange.value) || 0)));
  if (volumeSaveTimer) {
    clearTimeout(volumeSaveTimer);
    volumeSaveTimer = 0;
  }
  postRobotVolume(n);
});

fetch("/robot-volume")
  .then((r) => r.json())
  .then((body) => setRobotVolumeUi(body, { force: true }))
  .catch(() => {});

function playBootComputerSound() {
  // PC speakers only (HTMLAudio in this WebView) — never robot /play.
  try {
    const audio = new Audio("/sounds/boot-computer.wav?v=1");
    audio.preload = "auto";
    audio.volume = 0.85;
    audio._teBlocked = false;
    const tryPlay = () => {
      const play = audio.play();
      if (play && typeof play.catch === "function") {
        play
          .then(() => {
            audio._teBlocked = false;
          })
          .catch(() => {
            audio._teBlocked = true;
          });
      }
    };
    tryPlay();
    audio._teRetry = tryPlay;
    return audio;
  } catch {
    return null;
  }
}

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

  // Local PC SFX on the host speakers (not the robot).
  const bootSfx = playBootComputerSound();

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

  const stopBootSfx = () => {
    if (!bootSfx) return;
    try {
      bootSfx.pause();
      bootSfx.currentTime = 0;
    } catch {
      /* ignore */
    }
  };

  const finish = () => {
    if (finished) return;
    finished = true;
    // Let the computer sting finish; only cut it if the user skipped early.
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
      // If autoplay was blocked, a click unlocks PC audio — play then skip UI.
      if (bootSfx?._teBlocked && typeof bootSfx._teRetry === "function") {
        bootSfx._teRetry();
      } else {
        stopBootSfx();
      }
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
  fetch("/camera", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ on: false }),
  }).catch(() => {});
}

let youtubeActiveId = "";
let youtubePollKey = "";

function showYoutubePlayer(player) {
  const layer = el.ytLayer;
  const frame = el.ytFrame;
  const stage = el.cameraStage;
  if (!layer || !frame || !stage) return;
  if (!player?.videoId || !player?.embedUrl) {
    youtubeActiveId = "";
    youtubePollKey = "";
    // Unload embed so WebView2 releases media before the next getUserMedia.
    try {
      frame.src = "about:blank";
    } catch {
      /* ignore */
    }
    frame.removeAttribute("src");
    layer.hidden = true;
    stage.classList.remove("yt-on");
    if (el.ytTitle) el.ytTitle.textContent = "YouTube";
    return;
  }
  const label = player.title || player.query || player.videoId;
  if (el.ytTitle) el.ytTitle.textContent = label;
  stage.classList.add("yt-on");
  layer.hidden = false;
  if (youtubeActiveId !== player.videoId || frame.getAttribute("src") !== player.embedUrl) {
    youtubeActiveId = player.videoId;
    frame.src = player.embedUrl;
  }
}

async function dismissYoutubePlayer() {
  const hadYt = Boolean(youtubeActiveId) || Boolean(el.ytLayer && !el.ytLayer.hidden);
  showYoutubePlayer(null);
  try {
    await fetch("/youtube/stop", { method: "POST" });
  } catch {
    /* ignore */
  }
  // Brief settle after tearing down the embed (WebView2 / exclusive cam).
  if (hadYt) {
    await new Promise((r) => setTimeout(r, 150));
  }
}

el.ytClose?.addEventListener("click", () => {
  dismissYoutubePlayer().catch(() => {});
});

/** Still from the live <video> for Jarvis vision while getUserMedia holds the cam. */
async function grabLiveCameraFrame(grabId) {
  const id = String(grabId || "").trim();
  if (!id) return;
  const video = el.cameraPreview;
  if (!cameraOn || !video || video.readyState < 2) return;
  try {
    const w = video.videoWidth || 640;
    const h = video.videoHeight || 480;
    if (w < 16 || h < 16) return;
    const canvas = document.createElement("canvas");
    // Keep vision uploads snappy — fingers/shirt don't need full HD.
    const maxW = 960;
    const scale = w > maxW ? maxW / w : 1;
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/jpeg", 0.82)
    );
    if (!blob || blob.size < 200) return;
    await fetch("/eyes-frame", {
      method: "POST",
      headers: {
        "Content-Type": "image/jpeg",
        "X-Grab-Id": id,
        "X-Sticky": "1",
      },
      body: blob,
    });
  } catch {
    /* hub grab times out; PTT falls back to ffmpeg */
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

let cameraDesireSeq = 0;

function applyCameraDesired(wantOn, seq) {
  const n = Number(seq);
  const ytShowing =
    Boolean(youtubeActiveId) || Boolean(el.ytLayer && !el.ytLayer.hidden);
  // Visual "camera on" means live preview, not stream-under-YouTube.
  const previewShowing = !!(cameraOn && cameraStream && !ytShowing);
  const already = wantOn ? previewShowing : !cameraOn && !cameraStream;
  if (Number.isFinite(n) && n > 0) {
    // Only ignore a stale/equal seq when the UI already matches. After a hub
    // restart, client desireSeq can sit ahead of hub seq and used to drop the
    // first real "turn camera on".
    if (n <= cameraDesireSeq && already) return;
    if (n > cameraDesireSeq) cameraDesireSeq = n;
  }
  if (wantOn) {
    // Stream still open under YouTube: voice "camera on" must dismiss the
    // overlay (same as the Camera button), not treat it as already showing.
    if (cameraOn && cameraStream && ytShowing) {
      dismissYoutubePlayer()
        .catch(() => {})
        .finally(() => setCameraUi(true));
      return;
    }
    // Already live with preview visible: leave alone (hub re-syncs often).
    if (cameraOn && cameraStream) return;
    // Turning on from off — clear YouTube so the preview is visible.
    dismissYoutubePlayer()
      .catch(() => {})
      .finally(() => {
        if (!cameraBusy) startCamera();
      });
  } else if (cameraOn || cameraStream) {
    stopCamera();
  }
}

async function startCamera() {
  if (cameraBusy) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    setCameraUi(false, "Camera unavailable");
    return;
  }
  cameraBusy = true;
  // Voice "turn on camera" after a video must clear the embed first.
  await dismissYoutubePlayer().catch(() => {});
  if (el.cameraIdle) el.cameraIdle.textContent = "Starting…";
  el.cameraStage?.classList.remove("error");
  // Drop any half-dead tracks before requesting exclusive access again.
  if (cameraStream) {
    for (const track of cameraStream.getTracks()) {
      try {
        track.stop();
      } catch {
        /* ignore */
      }
    }
    cameraStream = null;
  }
  if (el.cameraPreview) el.cameraPreview.srcObject = null;
  let lastErr = null;
  // Retry: wake-local may briefly hold the Logi device; WebView2 can flake once.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (attempt > 0) {
        await new Promise((r) => setTimeout(r, 350 * attempt));
        if (el.cameraIdle) el.cameraIdle.textContent = `Starting… (${attempt + 1})`;
      }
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
      // Keep hub cameraDesired in sync so Jarvis/PTT know the preview owns the cam.
      fetch("/camera", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ on: true }),
      }).catch(() => {});
      cameraBusy = false;
      return;
    } catch (err) {
      lastErr = err;
    }
  }
  await stopCamera();
  const name = String(lastErr?.name || "");
  const msg = String(lastErr?.message || lastErr || "");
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
  cameraBusy = false;
}

/** Host WebView poll / Jarvis POST /camera bridge. */
window.__teSetCamera = (on, seq) => {
  const n = Number(seq);
  applyCameraDesired(
    !!on,
    Number.isFinite(n) && n > 0 ? n : cameraDesireSeq + 1
  );
};

el.cameraBtn?.addEventListener("click", () => {
  if (cameraBusy) return;
  if (cameraOn) {
    // If YouTube is covering a live preview, first tap returns to the camera.
    if (el.ytLayer && !el.ytLayer.hidden) {
      dismissYoutubePlayer()
        .catch(() => {})
        .finally(() => setCameraUi(true));
      return;
    }
    stopCamera();
  } else startCamera();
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
