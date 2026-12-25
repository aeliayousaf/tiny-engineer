const STAGE_ORDER = [
  "wake",
  "live_connect",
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
  live_connect: "Live connect",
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
  live_connect: "✺",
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
/** Gemini Live turns: no wake/command step; TTS only with a TTS live speaker. */
const LIVE_CORE = ["listening", "stt", "brain", "tools", "answer", "tts", "play", "done"];
const CURSOR_CORE = ["cursor", "anim", "tts", "play", "done"];
const SPEAK_CORE = ["speak", "tts", "play", "done"];

const LIVE_SPEAKER_LABELS = { elevenlabs: "ElevenLabs", fish: "Fish Audio", openai: "OpenAI TTS" };

function isLiveTurn(turn) {
  return String(turn?.id || "").startsWith("live-");
}

/** Dashboard follows Gemini Live (voice select) or the turn is a Live turn. */
function liveView(turn) {
  return voiceMode === "live" || isLiveTurn(turn);
}

/** Voice that speaks replies now: classic TTS provider, Live TTS speaker, or "gemini" (native). */
function activeVoice() {
  if (voiceMode === "live") return liveSpeaker || "gemini";
  return ttsProvider || "elevenlabs";
}

function stageLabel(id, stage) {
  const liveTts = !stage?.detail?.provider && voiceMode === "live" && LIVE_SPEAKER_LABELS[liveSpeaker];
  if (id === "tts" && liveTts) return liveTts;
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
  if (id === "brain" && (stage?.detail?.gemini || (voiceMode === "live" && !stage?.detail?.chatgpt))) {
    return "Gemini Live";
  }
  if (id === "stt" && (stage?.detail?.live || voiceMode === "live")) return "Heard";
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
    gemini: null,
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
  if (detail.gemini && typeof detail.gemini === "object") {
    turn.spend.gemini = { ...detail.gemini };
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
let geminiTokenBudget = 500_000;

let memAlertOn = true;

function setMemAlertUi(m) {
  if (!m) return;
  memAlertOn = Boolean(m.enabled);
  const btn = document.getElementById("memAlertBtn");
  if (btn) {
    btn.classList.toggle("off", !memAlertOn);
    btn.setAttribute("aria-pressed", memAlertOn ? "true" : "false");
    if (m.limitGb) {
      btn.title = `High-memory warning at ${m.limitGb} GB. On: the robot says so when PC memory use reaches the limit. Off: no warning.`;
    }
  }
  const label = document.getElementById("memAlertLabel");
  if (label) label.textContent = memAlertOn ? "Mem Warn On" : "Mem Warn Off";
}

document.getElementById("memAlertBtn")?.addEventListener("click", async () => {
  try {
    const res = await fetch("/memory-alert", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !memAlertOn }),
    });
    const j = await res.json().catch(() => ({}));
    if (j.memoryAlert) setMemAlertUi(j.memoryAlert);
  } catch {
    /* ignore */
  }
});

function setAudioTransportUi(value) {
  const sel = document.getElementById("audioTransportSelect");
  if (sel && ["auto", "usb", "wifi"].includes(value)) sel.value = value;
}

/** Header chip: which cable the last spoken clip took to the robot. */
function setVoiceLinkUi(v) {
  const el = document.getElementById("voiceLink");
  if (!el || !v?.link) return;
  const usb = v.link === "usb";
  el.textContent = usb ? "Voice · USB" : "Voice · Wi-Fi";
  el.classList.toggle("ok", usb);
  el.classList.toggle("wifi", !usb);
  const when = v.t ? new Date(v.t).toLocaleTimeString() : "";
  const parts = [usb ? "Speech audio is going over the USB cable" : "Speech audio is going over Wi-Fi"];
  if (!usb && v.reason) parts.push(`Why: ${v.reason}`);
  if (v.source) parts.push(`From: ${v.source}`);
  if (when) parts.push(`Last clip: ${when}`);
  el.title = parts.join("\n");
}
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
  totalsTodayBars: document.getElementById("totalsTodayBars"),
  totalsWeekBars: document.getElementById("totalsWeekBars"),
  sourceMeta: document.getElementById("sourceMeta"),
  pulseDetail: document.getElementById("pulseDetail"),
  gaugeTokensCap: document.getElementById("gaugeTokensCap"),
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
  musicDanceBtn: document.getElementById("musicDanceBtn"),
  musicDanceLabel: document.getElementById("musicDanceLabel"),
  musicDanceIco: document.getElementById("musicDanceIco"),
  voiceModeSelect: document.getElementById("voiceModeSelect"),
  liveVoiceSelect: document.getElementById("liveVoiceSelect"),
  actionsBtn: document.getElementById("actionsBtn"),
  actionsLabel: document.getElementById("actionsLabel"),
  askFirstBtn: document.getElementById("askFirstBtn"),
  overlayTestBtn: document.getElementById("overlayTestBtn"),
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
  topHost: document.getElementById("topHost"),
  topHostState: document.getElementById("topHostState"),
  mCpuVal: document.getElementById("mCpuVal"),
  mMemVal: document.getElementById("mMemVal"),
  mGpuVal: document.getElementById("mGpuVal"),
  cpuSpark: document.getElementById("cpuSpark"),
  memSpark: document.getElementById("memSpark"),
  diskList: document.getElementById("diskList"),
  netList: document.getElementById("netList"),
  netGraph: document.getElementById("netGraph"),
  netLive: document.getElementById("netLive"),
  appGraphs: document.getElementById("appGraphs"),
  appList: document.getElementById("appList"),
  appCount: document.getElementById("appCount"),
  memDetail: document.getElementById("memDetail"),
};

/** @type {null | object} */
let systemStats = null;
/** @type {Map<number, number[]>} */
const appMemHistMap = new Map();
let lastAppHistT = 0;

const TASK_COLORS = [
  "#38bdf8",
  "#5ef0ff",
  "#a78bfa",
  "#2dd4bf",
  "#fb923c",
  "#f472b6",
  "#facc15",
  "#4ade80",
  "#818cf8",
  "#fb7185",
  "#22d3ee",
  "#c084fc",
];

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

function fmtBytesShort(n) {
  const v = Number(n) || 0;
  if (v < 1024 ** 2) return `${Math.max(1, Math.round(v / 1024))}K`;
  if (v < 1024 ** 3) return `${Math.round(v / 1024 ** 2)}M`;
  return `${(v / 1024 ** 3).toFixed(1)}G`;
}

function shortTaskLabel(raw) {
  const cleaned = String(raw || "app")
    .replace(/\.(exe|Root|QuickAccess)$/i, "")
    .replace(/\.Framework.*$/i, "");
  return cleaned.length > 9 ? `${cleaned.slice(0, 8)}…` : cleaned;
}

function buildAppSparkSvg(hist, color) {
  const w = 88;
  const h = 22;
  const pad = 2.5;
  const pts = Array.isArray(hist) ? hist : [];
  if (pts.length < 2) {
    const mid = (h / 2).toFixed(1);
    return (
      `<svg class="app-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">` +
      `<line x1="${pad}" y1="${mid}" x2="${w - pad}" y2="${mid}" stroke="${color}" stroke-opacity="0.45" stroke-width="1.5" stroke-dasharray="2 2" />` +
      `<circle cx="${w - pad}" cy="${mid}" r="2.2" fill="${color}" />` +
      `</svg>`
    );
  }
  const minV = Math.min(...pts);
  const maxV = Math.max(...pts);
  const span = Math.max(maxV - minV, Math.max(4 * 1024 * 1024, maxV * 0.08));
  const lo = Math.max(0, (minV + maxV) / 2 - span / 2);
  const step = (w - pad * 2) / (pts.length - 1);
  const xy = pts.map((v, i) => {
    const x = pad + i * step;
    const norm = Math.max(0, Math.min(1, (v - lo) / span));
    const y = h - pad - norm * (h - pad * 2);
    return [x, y];
  });
  const linePts = xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const last = xy[xy.length - 1];
  const areaPts =
    `${xy[0][0].toFixed(1)},${(h - 1).toFixed(1)} ` +
    `${linePts} ` +
    `${last[0].toFixed(1)},${(h - 1).toFixed(1)}`;
  return (
    `<svg class="app-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">` +
    `<polygon points="${areaPts}" fill="${color}" fill-opacity="0.16" />` +
    `<polyline points="${linePts}" fill="none" stroke="${color}" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" />` +
    `<circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="2.3" fill="${color}" />` +
    `</svg>`
  );
}

function renderAppGraphs(apps, memUsed) {
  if (!el.appGraphs) return;
  if (!apps.length) {
    el.appGraphs.innerHTML = "";
    return;
  }
  const totalAppMem = apps.reduce((sum, a) => sum + (Number(a.mem) || 0), 0);
  const maxMem = Math.max(1, ...apps.map((a) => Number(a.mem) || 0));
  const usedShare =
    Number(memUsed) > 0
      ? Math.min(100, Math.round((totalAppMem / Number(memUsed)) * 100))
      : 0;

  const stackSegs = apps
    .filter((a) => (Number(a.mem) || 0) > 0)
    .map((a, i) => {
      const c = TASK_COLORS[i % TASK_COLORS.length];
      const w = ((Number(a.mem) / Math.max(totalAppMem, 1)) * 100).toFixed(2);
      const pct = Math.round((Number(a.mem) / Math.max(totalAppMem, 1)) * 100);
      return `<i style="width:${w}%;background:${c}" title="${escapeHtml(`${a.name} · ${fmtBytes(a.mem)} (${pct}% of task RAM)`)}"></i>`;
    })
    .join("");

  const top = apps.slice(0, 10);
  const W = 480;
  const H = 154;
  const padL = 8;
  const padR = 8;
  const padT = 22;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const baseY = H - padB;
  const slotW = plotW / top.length;
  const barW = Math.min(34, Math.max(14, slotW * 0.62));

  const gridLines = [0.25, 0.5, 0.75, 1]
    .map((f) => {
      const y = (baseY - f * plotH).toFixed(1);
      return `<line class="ag-grid" x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" />`;
    })
    .join("");

  const bars = top
    .map((a, i) => {
      const c = TASK_COLORS[i % TASK_COLORS.length];
      const mem = Number(a.mem) || 0;
      const bh = Math.max(3, (mem / maxMem) * plotH);
      const cx = padL + slotW * (i + 0.5);
      const bx = cx - barW / 2;
      const by = baseY - bh;
      const pct = Math.round((mem / Math.max(totalAppMem, 1)) * 100);
      const tip =
        `${a.name}${a.title && a.title !== a.name ? ` — ${a.title}` : ""}` +
        ` · ${fmtBytes(mem)} (${pct}% of task RAM) · pid ${a.pid}` +
        (a.cpuPct != null ? ` · ${a.cpuPct.toFixed(1)}% CPU` : "");
      return (
        `<g class="ag-bar">` +
        `<title>${escapeHtml(tip)}</title>` +
        `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${c}" fill-opacity="0.82" />` +
        `<line x1="${bx.toFixed(1)}" y1="${by.toFixed(1)}" x2="${(bx + barW).toFixed(1)}" y2="${by.toFixed(1)}" stroke="#e8fbff" stroke-width="1.6" />` +
        `<text class="ag-val" x="${cx.toFixed(1)}" y="${(by - 5).toFixed(1)}" text-anchor="middle">${escapeHtml(fmtBytesShort(mem))}</text>` +
        `<text class="ag-lbl" x="${cx.toFixed(1)}" y="${(baseY + 16).toFixed(1)}" text-anchor="middle">${escapeHtml(shortTaskLabel(a.name))}</text>` +
        `</g>`
      );
    })
    .join("");

  const cpuActive = apps
    .map((a, i) => ({ a, color: TASK_COLORS[i % TASK_COLORS.length] }))
    .filter(({ a }) => Number(a.cpuPct) >= 0.2)
    .sort((x, y) => Number(y.a.cpuPct) - Number(x.a.cpuPct))
    .slice(0, 5);
  const maxCpu = Math.max(5, ...cpuActive.map(({ a }) => Number(a.cpuPct) || 0));
  const cpuHtml = cpuActive.length
    ? `<div class="ag-cpu">` +
      `<div class="ag-cpu-head">Active CPU tasks</div>` +
      cpuActive
        .map(
          ({ a, color }) =>
            `<div class="ag-cpu-row">` +
            `<span class="ag-cpu-name"><i style="background:${color}"></i>${escapeHtml(shortTaskLabel(a.name))}</span>` +
            `<span class="ag-cpu-track"><i style="width:${((Number(a.cpuPct) / maxCpu) * 100).toFixed(1)}%;background:${color}"></i></span>` +
            `<span class="ag-cpu-val">${Number(a.cpuPct).toFixed(1)}%</span>` +
            `</div>`
        )
        .join("") +
      `</div>`
    : "";

  el.appGraphs.innerHTML =
    `<div class="ag-head">` +
    `<span class="ag-sub">Task memory footprint</span>` +
    `<strong class="ag-tot">${fmtBytes(totalAppMem)}${usedShare > 0 ? ` <em>· ${usedShare}% of used RAM</em>` : ""}</strong>` +
    `</div>` +
    `<div class="ag-stack">${stackSegs}</div>` +
    `<svg class="ag-chart" viewBox="0 0 ${W} ${H}" aria-label="Running tasks memory bar graph">` +
    gridLines +
    `<line class="ag-base" x1="${padL}" y1="${baseY}" x2="${W - padR}" y2="${baseY}" />` +
    bars +
    `</svg>` +
    cpuHtml;
}

/** Memory details: speed, used / available, and the programs using the most RAM. */
function renderMemDetail(s) {
  if (!el.memDetail) return;
  const total = Number(s.memTotal) || 0;
  const used = Number(s.memUsed) || 0;
  const free = Number(s.memFree) || Math.max(0, total - used);
  const pct = total > 0 ? Math.min(100, (used / total) * 100) : 0;
  const barCls = pct >= 90 ? "crit" : pct >= 75 ? "warn" : "";

  const sticks = Array.isArray(s.ramSticks) ? s.ramSticks : [];
  const speed = Number(s.ramConfiguredMTs) || Number(s.ramRatedMTs) || 0;
  const rated = Number(s.ramRatedMTs) || 0;
  const speedTxt = speed
    ? `${s.ramType ? `${escapeHtml(s.ramType)} · ` : ""}${speed} MT/s` +
      (rated && rated !== speed ? ` <em>(rated ${rated})</em>` : "")
    : s.ramType
      ? escapeHtml(s.ramType)
      : "speed n/a";
  const sizes = sticks.map((r) => Number(r.capacityGb) || 0).filter((g) => g > 0);
  const modulesTxt = sizes.length
    ? sizes.every((g) => g === sizes[0])
      ? `${sizes.length} × ${sizes[0]} GB`
      : sizes.map((g) => `${g} GB`).join(" + ")
    : "";

  const procs = (Array.isArray(s.memProcs) ? s.memProcs : []).slice(0, 5);
  const maxProc = Math.max(1, ...procs.map((p) => Number(p.mem) || 0));
  const procHtml = procs.length
    ? procs
        .map((p, i) => {
          const mem = Number(p.mem) || 0;
          const color = TASK_COLORS[i % TASK_COLORS.length];
          const share = total > 0 ? Math.round((mem / total) * 100) : 0;
          const label = String(p.name).replace(/\.exe$/i, "");
          const cnt = p.count > 1 ? ` <em>×${p.count}</em>` : "";
          return (
            `<div class="md-proc" title="${escapeHtml(`${p.name} · ${fmtBytes(mem)} · ${p.count} process${p.count === 1 ? "" : "es"}`)}">` +
            `<span class="md-pname"><i style="background:${color}"></i>${escapeHtml(label)}${cnt}</span>` +
            `<span class="md-ptrack"><i style="width:${((mem / maxProc) * 100).toFixed(1)}%;background:${color}"></i></span>` +
            `<span class="md-pval">${fmtBytes(mem)} <em>${share}%</em></span>` +
            `</div>`
          );
        })
        .join("")
    : `<div class="md-empty">Sampling…</div>`;

  el.memDetail.innerHTML =
    `<div class="md-head"><span class="qa-label">Memory</span>` +
    `<span class="md-speed">${speedTxt}${modulesTxt ? ` <em>· ${escapeHtml(modulesTxt)}</em>` : ""}</span></div>` +
    `<div class="bar md-bar ${barCls}"><i style="width:${pct.toFixed(1)}%"></i></div>` +
    `<div class="md-stats">` +
    `<div><span>Used</span><strong>${fmtBytes(used)}</strong><em>${pct.toFixed(0)}%</em></div>` +
    `<div><span>Available</span><strong>${fmtBytes(free)}</strong><em>${(100 - pct).toFixed(0)}%</em></div>` +
    `<div><span>Total</span><strong>${fmtBytes(total)}</strong></div>` +
    `</div>` +
    `<div class="md-procs"><div class="md-sub">Top memory users</div>${procHtml}</div>`;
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
    if (el.topHost) el.topHost.textContent = "—";
    setMachineGauge("cpu", 0, "—");
    setMachineGauge("mem", 0, "—");
    setMachineGauge("gpu", 0, "—");
    if (el.diskList) el.diskList.textContent = "Sampling…";
    if (el.netList) el.netList.textContent = "—";
    if (el.appList) el.appList.textContent = "—";
    if (el.appGraphs) el.appGraphs.innerHTML = "";
    if (el.memDetail) el.memDetail.innerHTML = "";
    if (el.appCount) el.appCount.textContent = "";
    return;
  }
  if (el.hostName) el.hostName.textContent = s.hostname || "host";
  if (el.topHost) el.topHost.textContent = s.hostname || "host";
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
  renderMemDetail(s);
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
            <div class="meta disk-sub">${fmtBytes(d.free)} free · ${fmtBytes(d.size)}</div>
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
    const sampleT = Number(s.t) || 0;
    if (sampleT && sampleT !== lastAppHistT) {
      lastAppHistT = sampleT;
      const livePids = new Set();
      for (const a of apps) {
        const pid = Number(a.pid) || 0;
        if (!pid) continue;
        livePids.add(pid);
        let h = appMemHistMap.get(pid);
        if (!h) {
          h = [];
          appMemHistMap.set(pid, h);
        }
        h.push(Number(a.mem) || 0);
        if (h.length > 30) h.shift();
      }
      for (const pid of appMemHistMap.keys()) {
        if (!livePids.has(pid)) appMemHistMap.delete(pid);
      }
    }

    renderAppGraphs(apps, s.memUsed);

    if (el.appCount) {
      el.appCount.textContent = apps.length ? `(${apps.length})` : "";
    }
    if (!apps.length) {
      el.appList.textContent = "None detected";
    } else {
      const totalAppMem = apps.reduce((sum, a) => sum + (Number(a.mem) || 0), 0);
      const maxMem = Math.max(1, ...apps.map((a) => Number(a.mem) || 0));
      el.appList.innerHTML = apps
        .map((a, idx) => {
          const label = a.title || a.name;
          const showName = a.title && a.title !== a.name;
          const color = TASK_COLORS[idx % TASK_COLORS.length];
          const mem = Number(a.mem) || 0;
          const relPct = ((mem / maxMem) * 100).toFixed(1);
          const sharePct = Math.round((mem / Math.max(totalAppMem, 1)) * 100);
          const hist = appMemHistMap.get(Number(a.pid) || 0) || [mem];
          const spark = buildAppSparkSvg(hist, color);
          const cpuBadge =
            a.cpuPct != null && Number.isFinite(Number(a.cpuPct))
              ? `<span class="app-cpu">${Number(a.cpuPct).toFixed(1)}% CPU</span>`
              : "";
          return `<div class="app-row" data-pid="${Number(a.pid) || 0}" data-name="${escapeHtml(label)}" title="${escapeHtml(a.name)} · pid ${a.pid} · right-click or long-press to end">
            <span class="app-name"><i class="app-dot" style="background:${color}"></i>${escapeHtml(showName ? a.name : label)}${cpuBadge}</span>
            <span class="app-mem">${fmtBytes(mem)}<em class="app-pct"> · ${sharePct}%</em></span>
            <div class="app-viz">
              <div class="app-bar"><i style="width:${relPct}%;background:${color};box-shadow:0 0 8px ${color}66"></i></div>
              ${spark}
            </div>
            ${showName ? `<span class="app-title">${escapeHtml(a.title)}</span>` : ""}
          </div>`;
        })
        .join("");
    }
  }
}

/* ——— Open apps: right-click / long-press → End task ——— */
const LONG_PRESS_MS = 550;
let appMenuEl = null;
/** After a long-press, eat the click from lifting the finger (Infinity = finger still down). */
let swallowClickUntil = 0;

function closeAppMenu() {
  appMenuEl?.remove();
  appMenuEl = null;
}

function placeAppMenu(menu, x, y) {
  const r = menu.getBoundingClientRect();
  const left = Math.max(6, Math.min(x, window.innerWidth - r.width - 6));
  const top = Math.max(6, Math.min(y, window.innerHeight - r.height - 6));
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

function showAppMenu(pid, name, x, y) {
  closeAppMenu();
  if (!pid) return;
  const menu = document.createElement("div");
  menu.className = "app-menu glass";
  menu.setAttribute("role", "menu");
  document.body.appendChild(menu);
  appMenuEl = menu;

  const render = (html) => {
    menu.innerHTML = html;
    placeAppMenu(menu, x, y);
  };
  const ask = (force) =>
    render(
      `<div class="app-menu-title">${force ? "Force kill" : "End"} ${escapeHtml(name)}?</div>` +
        `<div class="app-menu-note">${
          force ? "Unsaved work will be lost." : "The app may ask to save first."
        }</div>` +
        `<div class="app-menu-row"><button type="button" class="danger-btn" data-act="${
          force ? "kill" : "end"
        }">${force ? "Kill" : "End task"}</button><button type="button" data-act="cancel">Cancel</button></div>`
    );

  render(
    `<div class="app-menu-title">${escapeHtml(name)}</div>` +
      `<button type="button" data-act="ask-end">End task</button>` +
      `<button type="button" class="danger-btn" data-act="ask-kill">Force kill</button>` +
      `<button type="button" data-act="cancel">Cancel</button>`
  );

  menu.addEventListener("click", async (ev) => {
    ev.stopPropagation();
    const act = ev.target.closest("button")?.dataset.act;
    if (!act) return;
    if (act === "cancel") return closeAppMenu();
    if (act === "ask-end") return ask(false);
    if (act === "ask-kill") return ask(true);
    const force = act === "kill";
    render(`<div class="app-menu-title">${force ? "Killing" : "Closing"} ${escapeHtml(name)}…</div>`);
    let r;
    try {
      const res = await fetch("/apps/end", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pid, force }),
      });
      r = await res.json().catch(() => ({ ok: res.ok }));
    } catch (err) {
      r = { ok: false, error: String(err?.message || err) };
    }
    if (appMenuEl !== menu) return;
    render(
      r.ok
        ? `<div class="app-menu-title">${force ? "Killed" : "Close sent to"} ${escapeHtml(name)}</div>`
        : `<div class="app-menu-title">Could not end ${escapeHtml(name)}</div><div class="app-menu-note">${escapeHtml(
            r.error || "failed"
          )}</div>`
    );
    setTimeout(() => {
      if (appMenuEl === menu) closeAppMenu();
    }, r.ok ? 1400 : 3200);
  });
}

function appRowInfo(target) {
  const row = target instanceof Element ? target.closest(".app-row") : null;
  if (!row) return null;
  return { pid: Number(row.dataset.pid) || 0, name: row.dataset.name || "app" };
}

if (el.appList) {
  // Own the right-click here so the window's opacity menu doesn't open instead.
  el.appList.addEventListener("contextmenu", (ev) => {
    const info = appRowInfo(ev.target);
    if (!info) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (appMenuEl) return; // touch long-press already opened it
    showAppMenu(info.pid, info.name, ev.clientX, ev.clientY);
  });

  // Touch / pen long-press. Rows re-render every stats tick, so remember the pid now.
  let press = null;
  const cancelPress = () => {
    if (press) clearTimeout(press.timer);
    press = null;
  };
  el.appList.addEventListener("pointerdown", (ev) => {
    if (ev.pointerType === "mouse") return;
    const info = appRowInfo(ev.target);
    if (!info) return;
    cancelPress();
    press = {
      x: ev.clientX,
      y: ev.clientY,
      timer: setTimeout(() => {
        const p = press;
        press = null;
        if (!p || appMenuEl) return;
        swallowClickUntil = Infinity;
        navigator.vibrate?.(30);
        showAppMenu(info.pid, info.name, p.x, p.y);
      }, LONG_PRESS_MS),
    };
  });
  el.appList.addEventListener("pointermove", (ev) => {
    if (press && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > 12) cancelPress();
  });
  for (const t of ["pointerup", "pointercancel", "pointerleave"]) {
    el.appList.addEventListener(t, cancelPress);
  }
}
document.addEventListener(
  "pointerup",
  () => {
    if (swallowClickUntil === Infinity) swallowClickUntil = Date.now() + 500;
  },
  true
);

// The finger lift after a long-press must not also zoom the card.
document.addEventListener(
  "click",
  (ev) => {
    const inMenu = appMenuEl?.contains(ev.target);
    if (!inMenu && Date.now() < swallowClickUntil) {
      swallowClickUntil = 0;
      ev.stopPropagation();
      ev.preventDefault();
      return;
    }
    if (appMenuEl && !inMenu) {
      closeAppMenu();
      ev.stopPropagation();
      ev.preventDefault();
    }
  },
  true
);
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && appMenuEl) closeAppMenu();
});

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
      hour: "numeric",
      minute: "2-digit",
    });
    el.clock.title = d.toLocaleString();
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

/** @type {"on"|"off"} */
let musicDance = "on";

function setMusicDanceUi(mode) {
  musicDance = mode === "off" ? "off" : "on";
  const off = musicDance === "off";
  if (el.musicDanceLabel) el.musicDanceLabel.textContent = off ? "Dance Off" : "Dance On";
  if (el.musicDanceIco) el.musicDanceIco.textContent = off ? "🚫" : "💃";
  if (el.musicDanceBtn) {
    el.musicDanceBtn.classList.toggle("off", off);
    el.musicDanceBtn.setAttribute("aria-pressed", off ? "false" : "true");
  }
}

/** @type {"classic"|"live"} */
let voiceMode = "classic";
let liveVoice = "Charon";
let liveVoices = ["Charon"];
/** "gemini" or a TTS provider that voices Gemini's transcript. */
let liveSpeaker = "gemini";
let ttsConfigured = {};
const LIVE_TTS_LABELS = { elevenlabs: "ElevenLabs", fish: "Fish Audio", openai: "OpenAI" };
let actionsState = { allowActions: false, askBeforeRisky: true };

const CLASSIC_TTS_LABELS = { elevenlabs: "ElevenLabs", fish: "Fish Audio", openai: "OpenAI Fable" };

/** One voice picker for both modes: Classic robot voices, or Gemini Live voices + TTS speakers. */
function renderVoiceSelect() {
  const sel = el.liveVoiceSelect;
  if (!sel) return;
  const noKey = (id) => (ttsConfigured[id] === false ? " (no key)" : "");
  let html;
  let value;
  let title;
  if (voiceMode === "live") {
    const gemini = liveVoices.map((v) => `<option value="gemini:${v}">${v}</option>`).join("");
    const tts = Object.entries(LIVE_TTS_LABELS)
      .map(([id, label]) => `<option value="tts:${id}">${label}${noKey(id)}</option>`)
      .join("");
    html =
      `<optgroup label="Gemini voices">${gemini}</optgroup>` +
      `<optgroup label="Your TTS voice">${tts}</optgroup>`;
    value = liveSpeaker === "gemini" ? `gemini:${liveVoice}` : `tts:${liveSpeaker}`;
    title =
      liveSpeaker === "gemini"
        ? "Gemini Live voice"
        : `Gemini Live replies voiced by ${LIVE_TTS_LABELS[liveSpeaker] || liveSpeaker}`;
  } else {
    html = Object.entries(CLASSIC_TTS_LABELS)
      .map(([id, label]) => `<option value="classic:${id}">${label}</option>`)
      .join("");
    value = `classic:${ttsProvider || "elevenlabs"}`;
    title = `Robot voice: ${CLASSIC_TTS_LABELS[ttsProvider] || "ElevenLabs"}`;
  }
  if (sel.dataset.mode !== voiceMode || sel.dataset.html !== html) {
    sel.innerHTML = html;
    sel.dataset.mode = voiceMode;
    sel.dataset.html = html;
  }
  sel.value = value;
  sel.title = title;
  sel.setAttribute("aria-label", voiceMode === "live" ? "Gemini Live voice" : "Robot voice");
  sel.hidden = false;
}

async function postTtsProvider(next) {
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
}

function setVoiceModeUi(data = {}) {
  if (data.voiceMode) voiceMode = data.voiceMode === "live" ? "live" : "classic";
  if (data.liveVoice) liveVoice = data.liveVoice;
  if (Array.isArray(data.liveVoices) && data.liveVoices.length) liveVoices = data.liveVoices;
  if (data.liveSpeaker) liveSpeaker = data.liveSpeaker;
  if (data.ttsConfigured) ttsConfigured = data.ttsConfigured;
  if (el.voiceModeSelect) {
    el.voiceModeSelect.value = voiceMode;
    const liveOpt = el.voiceModeSelect.querySelector('option[value="live"]');
    if (liveOpt && data.geminiConfigured != null) {
      liveOpt.textContent = data.geminiConfigured ? "Gemini Live" : "Gemini Live (no key)";
    }
  }
  renderVoiceSelect();
  const modeKey = `${voiceMode}|${liveSpeaker}|${liveVoice}`;
  if (modeKey !== lastVoiceModeKey) {
    lastVoiceModeKey = modeKey;
    setTimeout(() => render(), 0);
  }
}
let lastVoiceModeKey = "";

/** The "Live · …" chip was removed (the pipeline shows live state); kept so callers stay valid. */
function setLiveStatusUi(_status) {}

/** True while the mic is open waiting for speech; the Listening card glows yellow. */
let micLive = false;

/** "Hey Jarvis" / F8: zoom the speak pipeline open, then fold it back once things go quiet. */
const AUTO_COLLAPSE_MS = 10_000;
let heroAutoExpanded = false;
let autoCollapseTimer = 0;

function touchAutoCollapse() {
  if (!heroAutoExpanded) return;
  if (autoCollapseTimer) clearTimeout(autoCollapseTimer);
  autoCollapseTimer = setTimeout(() => {
    autoCollapseTimer = 0;
    // User folded it themselves (or opened another card): nothing to do.
    if (!el.hero || scrollExpandCard !== el.hero) {
      heroAutoExpanded = false;
      return;
    }
    const t = activeTurn();
    const busy =
      micLive || (t && Object.values(t.stages || {}).some((s) => s && s.status === "active"));
    if (busy) {
      touchAutoCollapse();
      return;
    }
    heroAutoExpanded = false;
    clearScrollExpand({ animate: true });
  }, AUTO_COLLAPSE_MS);
}

function autoExpandHero() {
  if (!el.hero || scrollExpandClearing) return;
  if (scrollExpandCard === el.hero) {
    touchAutoCollapse();
    return;
  }
  if (scrollExpandCard) return; // user has another card zoomed
  setScrollExpandCard(el.hero);
  heroAutoExpanded = true;
  touchAutoCollapse();
}

function setMicLiveUi(state) {
  const on = !!state?.on;
  if (on && (state.kind === "wake" || state.kind === "record")) autoExpandHero();
  else touchAutoCollapse();
  if (on === micLive) return;
  micLive = on;
  try {
    renderFlow(activeTurn());
  } catch {
    /* flow not ready yet */
  }
}

function setActionsUi(actions) {
  if (!actions) return;
  actionsState = { ...actionsState, ...actions };
  const on = Boolean(actionsState.allowActions);
  if (el.actionsBtn) {
    el.actionsBtn.classList.toggle("off", !on);
    el.actionsBtn.setAttribute("aria-pressed", on ? "true" : "false");
  }
  if (el.actionsLabel) el.actionsLabel.textContent = on ? "Actions On" : "Actions Off";
  if (el.askFirstBtn) {
    el.askFirstBtn.hidden = !on;
    el.askFirstBtn.classList.toggle("off", !actionsState.askBeforeRisky);
    el.askFirstBtn.setAttribute("aria-pressed", actionsState.askBeforeRisky ? "true" : "false");
  }
}

async function postVoiceMode(body) {
  try {
    const res = await fetch("/voice-mode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => ({}));
    if (j.voiceMode) setVoiceModeUi(j);
  } catch {
    /* ignore */
  }
}

async function postActions(body) {
  try {
    const res = await fetch("/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = await res.json().catch(() => ({}));
    if (j.actions) setActionsUi(j.actions);
  } catch {
    /* ignore */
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
  renderVoiceSelect();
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
  if (data.geminiTokenBudget != null) {
    const n = Number(data.geminiTokenBudget);
    if (Number.isFinite(n) && n > 0) geminiTokenBudget = n;
  }
  if (data.voiceLink) setVoiceLinkUi(data.voiceLink);
  if (data.audioTransport) setAudioTransportUi(data.audioTransport);
  if (data.memoryAlertSetting) setMemAlertUi(data.memoryAlertSetting);
  if (data.elevenlabsQuota) elevenlabsQuota = data.elevenlabsQuota;
  if (data.systemStats) systemStats = data.systemStats;
  if (data.talkAmplitude) startTalkAmplitude(data.talkAmplitude);
  if (data.talkMode) setTalkModeUi(data.talkMode);
  if (data.musicDance) setMusicDanceUi(data.musicDance);
  if (data.voiceMode) setVoiceModeUi(data);
  if (data.actions) setActionsUi(data.actions);
  if (data.liveStatus) setLiveStatusUi(data.liveStatus);
  if (data.micLive) setMicLiveUi(data.micLive);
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
  touchAutoCollapse();
  if (msg.event) {
    recentEvents.push(msg.event);
    if (recentEvents.length > 300) recentEvents = recentEvents.slice(-200);
  }
  const e = msg.event;
  const incomingId = (e && e.turnId) || msg.turnId || null;
  if (incomingId) {
    const known = turns.get(incomingId);
    const cur = currentTurnId ? turns.get(currentTurnId) : null;
    // Do not jump backwards when an older turn's late play/done event arrives.
    const newerOrSame = !known || !cur || incomingId === currentTurnId || known.startedAt >= cur.startedAt;
    if (newerOrSame) {
      const isNewTurn = incomingId !== currentTurnId;
      currentTurnId = incomingId;
      // New question/turn → always jump the diagram to a fresh pipeline.
      if (isNewTurn || followLive || !selectedTurnId) {
        selectedTurnId = incomingId;
        followLive = true;
      }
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
  if (id === "brain" && d.gemini) {
    return `${fmtInt(d.gemini.total_tokens)} tok · ${fmtUsd(d.gemini.usd)}`;
  }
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

/** Line icons (24×24, stroke) for pipeline cards. */
const PIPE_ICONS = {
  wake: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  live_connect: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  listening:
    '<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/>',
  stt: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  command: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  eyes_capture: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  eyes_analyze: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  brain:
    '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  tools:
    '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
  answer: '<path d="M4 5h16v11H9l-5 4z"/>',
  cursor: '<path d="M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z"/>',
  anim: '<circle cx="12" cy="4.5" r="2"/><path d="M12 7v7M7 10l5-2 5 2M9 21l3-7 3 7"/>',
  speak: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 10h8"/>',
  tts: '<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2"/>',
  play: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
  done: '<path d="M5 21V4M5 4h13l-2.5 4L18 12H5"/>',
  error: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.5"/>',
};

const PIPE_CLOCK =
  '<svg viewBox="0 0 24 24" class="pc-mini" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';

function pipePill(id, status) {
  if (status === "active") {
    if (id === "play") return "Playing";
    if (id === "listening") return "Listening";
    if (id === "brain") return "Thinking";
    return "Running";
  }
  if (status === "done") return "Complete";
  if (status === "error") return "Error";
  if (status === "skipped") return "Skipped";
  return "Waiting";
}

/** Decorative waveform; heights are deterministic per seed so re-renders don't jitter. */
function pipeWave(seed, n = 44) {
  let bars = "";
  for (let i = 0; i < n; i++) {
    const env = Math.sin((i / (n - 1)) * Math.PI);
    const v = 0.16 + env * (0.4 + 0.42 * Math.abs(Math.sin(i * 1.7 + seed) * Math.cos(i * 0.6 + seed * 2)));
    bars += `<i style="height:${Math.round(v * 100)}%;--d:${((i % 9) * 0.08).toFixed(2)}s"></i>`;
  }
  return `<div class="pc-wave">${bars}</div>`;
}

function pipeMs(st) {
  return st.ms != null ? `${Math.round(st.ms)} ms` : st.status === "active" ? "…" : "—";
}

function pipeFoot(st, extra = "") {
  return `${PIPE_CLOCK}<span>${pipeMs(st)}${extra ? ` · ${escapeHtml(extra)}` : ""}</span>`;
}

const pipeOk = (text) => `<span class="pc-ok">✓ ${escapeHtml(text)}</span>`;
const pipeDim = (text) => `<span class="pc-dim">${escapeHtml(text)}</span>`;
const pipeKv = (k, v) => `<div class="pc-kv"><span>${escapeHtml(k)}:</span> <b>${escapeHtml(v)}</b></div>`;
const pipeText = (t, cls = "") => `<p class="pc-text ${cls}">${escapeHtml(t)}</p>`;

/** Body + footer HTML for one pipeline card, from the stage's debug-event detail. */
function pipeContent(id, st, turn) {
  const d = st.detail || {};
  const done = st.status === "done";
  const active = st.status === "active";
  switch (id) {
    case "wake": {
      const hotkey = /toggle/i.test(String(d.mode || ""));
      return {
        body:
          pipeText(hotkey ? "F8 hotkey" : "\u201CHey Jarvis\u201D", "pc-quote") +
          (done
            ? pipeOk(hotkey ? "Hotkey pressed" : "Wake word detected")
            : pipeDim(active ? "Waking…" : "Waiting for wake word")),
        foot: pipeFoot(st),
      };
    }
    case "listening":
      return {
        body:
          pipeWave(1.3) +
          (done ? pipeOk("User speech captured") : pipeDim(active ? "Listening…" : "Mic idle")),
        foot: `${PIPE_CLOCK}<span>${
          st.ms != null ? `${(st.ms / 1000).toFixed(1)} s audio` : active ? "recording…" : "—"
        }</span>`,
      };
    case "stt": {
      if (st.status === "error") {
        const msg = d.error === "empty transcript" ? "No speech detected" : String(d.error || "STT failed");
        return { body: pipeText(msg, "pc-err"), foot: pipeFoot(st) };
      }
      const t = d.transcript || turn.question || "";
      const extra = d.deepgram_stt ? "Deepgram" : done ? "Final transcript" : "";
      return {
        body: t ? pipeText(t) : pipeText(active ? "Transcribing…" : "—", "pc-dim"),
        foot: pipeFoot(st, extra),
      };
    }
    case "command": {
      const tool = turn.stages?.tools?.detail?.tool;
      const intent = d.hard_stop
        ? "session.stop"
        : tool
          ? String(tool).replace(/_/g, ".")
          : turn.stages?.brain
            ? "chat.reply"
            : "—";
      const ask = String(d.transcript || turn.question || "—");
      return {
        body: pipeKv("Intent", intent) + pipeKv("Request", ask.length > 52 ? `${ask.slice(0, 51)}…` : ask),
        foot: pipeFoot(st),
      };
    }
    case "brain": {
      const c = d.chatgpt || d.gemini || null;
      const name = stageLabel(id, st);
      const segs = 24;
      let segHtml = "";
      for (let i = 0; i < segs; i++) segHtml += `<i${done ? ' class="on"' : ""} style="--i:${i}"></i>`;
      const extra = c
        ? `${fmtInt(c.total_tokens)} tokens · ${fmtUsd(c.usd)}`
        : d.deterministic
          ? `direct · ${d.deterministic}`
          : "";
      return {
        body:
          pipeKv("Model", c?.model ? `${name} · ${c.model}` : name) +
          `<div class="pc-sub">${done ? "Output" : "Streaming output"}:</div>` +
          `<div class="pc-segs${active ? " streaming" : ""}">${segHtml}</div>`,
        foot: pipeFoot(st, extra),
      };
    }
    case "tools":
      return {
        body:
          pipeKv("Tool", d.tool || "—") +
          (d.summary ? pipeKv("Result", String(d.summary)) : d.ok != null ? pipeKv("Result", d.ok ? "ok" : "failed") : ""),
        foot: pipeFoot(st),
      };
    case "answer": {
      const t = turn.answer || d.reply || "";
      return {
        body: t ? pipeText(t) : pipeText(active ? "Composing…" : "—", "pc-dim"),
        foot: done || t ? pipeOk("Response ready") : pipeFoot(st),
      };
    }
    case "tts": {
      const chars =
        d.elevenlabs?.characters ?? d.openai_tts?.characters ?? d.fish_tts?.characters ?? d.deepgram_tts?.characters;
      const bits = [];
      if (chars != null) bits.push(`${fmtInt(chars)} chars`);
      if (d.elevenlabs?.character_cost != null) bits.push(`${fmtInt(d.elevenlabs.character_cost)} credits`);
      return {
        body: pipeKv("Provider", stageLabel(id, st)) + pipeWave(4.1),
        foot: pipeFoot(st, bits.join(" · ")),
      };
    }
    case "play": {
      const dur = Number(d.duration_ms) || 0;
      const played = st.ms != null ? Number(st.ms) : 0;
      const total = dur || played;
      const timeTxt = total
        ? `${((done ? played : 0) / 1000).toFixed(1)} / ${(total / 1000).toFixed(1)} s`
        : "—";
      const live = active && st.startedAt && dur ? ` data-play-start="${st.startedAt}" data-play-dur="${dur}"` : "";
      let foot = pipeFoot(st);
      if (d.interrupted) {
        foot = `<span class="pc-warn">⏹ Interrupted after ${(Number(d.heard_ms || played) / 1000).toFixed(1)} s</span>`;
      } else if (done) foot = pipeOk("Playback finished");
      else if (active) foot = pipeDim("Speaking on robot…");
      return {
        body:
          pipeKv("Output", "Robot speaker") +
          pipeWave(2.2) +
          `<div class="pc-progress"${live}><span class="pc-track"><i style="width:${done ? 100 : 0}%"></i></span>` +
          `<span class="pc-time">${timeTxt}</span></div>`,
        foot,
      };
    }
    case "done": {
      const total =
        done && st.endedAt && turn.startedAt ? `${((st.endedAt - turn.startedAt) / 1000).toFixed(1)} s total` : "";
      return {
        body: done
          ? pipeText("Turn complete")
          : pipeText(stagePastStart(turn.stages?.play) ? "Waiting for playback" : "Waiting for pipeline", "pc-dim"),
        foot: total ? `${PIPE_CLOCK}<span>${total}</span>` : pipeFoot(st),
      };
    }
    case "error":
      return { body: pipeText(String(d.error || "Error"), "pc-err"), foot: pipeFoot(st) };
    default: {
      const t = detailPreview(id, st);
      return {
        body: t ? pipeText(t) : pipeText(active ? "Working…" : "—", "pc-dim"),
        foot: pipeFoot(st),
      };
    }
  }
}

// Advance the Playback card's progress bar between hub events.
setInterval(() => {
  for (const p of document.querySelectorAll(".pc-progress[data-play-start]")) {
    const start = Number(p.dataset.playStart);
    const dur = Number(p.dataset.playDur);
    if (!dur) continue;
    const t = Math.max(0, Math.min(dur, Date.now() - start));
    const bar = p.querySelector(".pc-track i");
    const time = p.querySelector(".pc-time");
    if (bar) bar.style.width = `${(t / dur) * 100}%`;
    if (time) time.textContent = `${(t / 1000).toFixed(1)} / ${(dur / 1000).toFixed(1)} s`;
  }
}, 200);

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
  const live = isLiveTurn(turn);
  const core = live
    ? LIVE_CORE.filter((id) => id !== "tts" || activeVoice() !== "gemini")
    : source === "cursor"
      ? CURSOR_CORE
      : source === "speak"
        ? SPEAK_CORE
        : JARVIS_CORE;
  const ids = [];
  for (const id of STAGE_ORDER) {
    if (live && !core.includes(id) && !stages[id]) continue;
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

/** Stages that time the user talking or the robot speaking, not processing. */
const NON_LATENCY_STAGES = new Set(["listening", "play"]);

/** Stage id with the highest finished processing ms this turn (null if none timed yet). */
function longestStageId(stages, ids) {
  let bestId = null;
  let bestMs = -1;
  for (const id of ids) {
    if (NON_LATENCY_STAGES.has(id)) continue;
    const ms = Number(stages?.[id]?.ms);
    if (!Number.isFinite(ms) || ms < 0) continue;
    if (ms > bestMs) {
      bestMs = ms;
      bestId = id;
    }
  }
  return bestId;
}

function patchPipeCard(card, id, st, turn, num, { longest = false } = {}) {
  // Mic open (waiting for speech) forces the Listening card active, even on a finished turn.
  const mic = id === "listening" && micLive;
  if (mic) st = { ...st, status: "active", detail: { ...(st.detail || {}), error: false } };
  const status = st.status || "pending";
  card.className = `pcard ${status}${longest ? " longest" : ""}${mic ? " mic-live" : ""}`;
  card.dataset.stageId = id;
  if (longest) card.title = "Longest processing stage (excludes listening and playback)";
  else card.removeAttribute("title");
  const { body, foot } = pipeContent(id, st, turn);
  const html =
    `<div class="pc-head"><svg viewBox="0 0 24 24" class="pc-ico" aria-hidden="true">${
      PIPE_ICONS[id] || PIPE_ICONS.tools
    }</svg><span class="pc-num">${String(num).padStart(2, "0")}</span>` +
    `<span class="pc-name">${escapeHtml(stageLabel(id, st))}</span>` +
    `<span class="pc-pill">${pipePill(id, status)}</span></div>` +
    `<div class="pc-body">${body}</div><div class="pc-foot">${foot}</div>`;
  if (card.dataset.html !== html) {
    card.innerHTML = html;
    card.dataset.html = html;
  }
}

/** Cards per row in the snake layout, from the flow's width. */
function pipeCols() {
  const w = el.flow?.clientWidth || el.hero?.clientWidth || 420;
  return w >= 760 ? 3 : w >= 470 ? 2 : 1;
}

function estimateFlowRows(stageCount) {
  if (!stageCount) return 1;
  return Math.max(1, Math.ceil(stageCount / pipeCols()));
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
  el.flow.classList.add("pipe");

  const stages = turn.stages || {};
  const ids = visibleStageIds(turn);
  const longest = longestStageId(stages, ids);
  const cols = pipeCols();
  const idKey = `${ids.join(",")}|${cols}`;
  const sameLayout =
    el.flow.dataset.turnId === turn.id && el.flow.dataset.ids === idKey;

  syncHeroFlowMeta(ids.length);

  // Snake layout: rows alternate direction; cards sit on odd grid columns/rows,
  // arrows in the gaps between them (and a down-arrow where a row wraps).
  if (!sameLayout) {
    el.flow.innerHTML = "";
    el.flow.dataset.turnId = turn.id;
    el.flow.dataset.ids = idKey;
    el.flow.style.gridTemplateColumns = Array.from({ length: cols }, () => "minmax(0, 1fr)").join(
      " var(--pipe-gap) "
    );
    // Card rows alternate with arrow rows. Zoomed view splits the height evenly so
    // every card fits without scrolling; the normal view sizes rows to content.
    const rowCount = Math.max(1, Math.ceil(ids.length / cols));
    el.flow.style.setProperty(
      "--pipe-rows-auto",
      Array.from({ length: rowCount }, () => "auto").join(" var(--pipe-vgap) ")
    );
    el.flow.style.setProperty(
      "--pipe-rows-fit",
      Array.from({ length: rowCount }, () => "minmax(0, 1fr)").join(" var(--pipe-vgap) ")
    );
    const pos = ids.map((_, i) => {
      const r = Math.floor(i / cols);
      const c = r % 2 ? cols - 1 - (i % cols) : i % cols;
      return { r, c };
    });
    ids.forEach((id, i) => {
      const card = document.createElement("div");
      card.className = "pcard";
      card.style.gridRow = String(pos[i].r * 2 + 1);
      card.style.gridColumn = String(pos[i].c * 2 + 1);
      el.flow.appendChild(card);
      if (i === ids.length - 1) return;
      const a = pos[i];
      const b = pos[i + 1];
      const conn = document.createElement("div");
      conn.className = "pconn";
      if (a.r === b.r) {
        conn.dataset.dir = b.c > a.c ? "right" : "left";
        conn.style.gridRow = String(a.r * 2 + 1);
        conn.style.gridColumn = String(Math.min(a.c, b.c) * 2 + 2);
      } else {
        conn.dataset.dir = "down";
        conn.dataset.side = cols === 1 ? "center" : a.c === cols - 1 ? "end" : "start";
        conn.style.gridRow = String(a.r * 2 + 2);
        conn.style.gridColumn = String(a.c * 2 + 1);
      }
      conn.innerHTML = '<span class="pconn-line"></span><span class="pconn-head"></span>';
      el.flow.appendChild(conn);
    });
  }

  const cards = el.flow.querySelectorAll(":scope > .pcard");
  const conns = el.flow.querySelectorAll(":scope > .pconn");
  ids.forEach((id, i) => {
    const st = stages[id] || { status: "pending", ms: null, detail: {} };
    if (cards[i]) patchPipeCard(cards[i], id, st, turn, i + 1, { longest: id === longest });
    if (conns[i]) {
      const dir = conns[i].dataset.dir;
      const side = conns[i].dataset.side;
      conns[i].className = connectorClass(st, stages[ids[i + 1]]).replace("connector", "pconn");
      conns[i].dataset.dir = dir;
      if (side) conns[i].dataset.side = side;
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
    for (const [id, st] of Object.entries(turn.stages)) {
      if (NON_LATENCY_STAGES.has(id)) continue;
      if (st?.ms != null) totalMs += Number(st.ms) || 0;
    }
  }
  const latPct = Math.min(1, totalMs / 8000);
  setGauge(
    "latency",
    totalMs ? latPct : 0,
    totalMs ? `${Math.round(totalMs)}ms` : "—"
  );

  const brainKey = liveView(turn) ? "gemini" : "chatgpt";
  const brainName = brainKey === "gemini" ? "Gemini Live" : "ChatGPT";
  if (el.gaugeTokensCap) el.gaugeTokensCap.textContent = brainKey === "gemini" ? "Gemini tok" : "GPT tok";
  const tok = ledger?.today?.[brainKey]?.total_tokens ?? turn?.spend?.[brainKey]?.total_tokens;
  // Neither OpenAI nor Gemini exposes a "tokens left" wallet or a daily token
  // quota to an API key. The number is today's usage as reported per turn; the
  // ring is vs a self-set soft limit (OPENAI_ / GEMINI_DAILY_TOKEN_BUDGET).
  const budget = brainKey === "gemini" ? geminiTokenBudget : openaiTokenBudget;
  const tokCap = Math.max(1, Number(budget) > 0 ? Number(budget) : 500_000);
  const budgetEnv = brainKey === "gemini" ? "GEMINI_DAILY_TOKEN_BUDGET" : "OPENAI_DAILY_TOKEN_BUDGET";
  const tokN = tok != null ? Number(tok) : null;
  setGauge(
    "tokens",
    tokN != null ? Math.min(1, tokN / tokCap) : 0,
    tokN != null ? fmtCompact(tokN) : "—"
  );
  const tokGauge = document.querySelector('.gauge[data-gauge="tokens"]');
  if (tokGauge) {
    tokGauge.dataset.brain = brainKey;
    const softNote =
      `ring vs your ${fmtCompact(tokCap)} soft daily limit (${budgetEnv}) — not a provider quota` +
      (brainKey === "gemini" ? "; Google's free-tier limits are per minute, see AI Studio" : "");
    tokGauge.title =
      tokN != null
        ? `${brainName} today · ${fmtInt(tokN)} tokens (as reported per turn) · ${softNote}`
        : `${brainName} tokens today · ${softNote}`;
  }

  // Voice gauge follows active TTS voice (EL quota / Fable today).
  // ChatGPT tokens stay on the middle gauge. Deepgram is STT-only.
  renderVoiceGauge(turn);
  renderPulseDetail(turn, { totalMs, tokN, tokCap, brainKey });
}

const PULSE_STAGE_COLORS = [
  "#38bdf8",
  "#a78bfa",
  "#5ef0ff",
  "#fb923c",
  "#2dd4bf",
  "#f472b6",
  "#facc15",
  "#4ade80",
  "#818cf8",
  "#f87171",
];

function pulseBarRow(label, frac, value, { color, cls = "", note = "" } = {}) {
  const w = (Math.max(0, Math.min(1, frac)) * 100).toFixed(2);
  const style = color ? `background:${color};box-shadow:0 0 8px ${color}66;` : "";
  return (
    `<div class="pd-row ${cls}">` +
    `<span class="pd-label">${color ? `<i class="pd-dot" style="background:${color}"></i>` : ""}${escapeHtml(label)}</span>` +
    `<span class="pd-track"><i class="pd-fill" style="width:${w}%;${style}"></i></span>` +
    `<span class="pd-val">${escapeHtml(value)}</span>` +
    (note ? `<span class="pd-note">${escapeHtml(note)}</span>` : "") +
    `</div>`
  );
}

function pulseMeter(frac, label) {
  const p = Math.max(0, Math.min(1, frac));
  const hot = p > 0.85 ? " hot" : p > 0.6 ? " warm" : "";
  return (
    `<div class="pd-meter${hot}"><i style="width:${(p * 100).toFixed(2)}%"></i></div>` +
    `<div class="pd-meter-cap">${escapeHtml(label)}</div>`
  );
}

/** Zoomed Pipeline pulse: break each ring into a readable graphical breakdown. */
function renderPulseDetail(turn, { totalMs, tokN, tokCap, brainKey = "chatgpt" }) {
  if (!el.pulseDetail) return;

  // Latency: per-stage stacked bar + rows.
  const stageRows = turn?.stages
    ? visibleStageIds(turn)
        .map((id) => ({ id, st: turn.stages[id] }))
        .filter(
          (r) =>
            !NON_LATENCY_STAGES.has(r.id) && r.st && r.st.ms != null && Number(r.st.ms) > 0
        )
    : [];
  const maxStage = Math.max(1, ...stageRows.map((r) => Number(r.st.ms)));
  const sumStage = stageRows.reduce((s, r) => s + Number(r.st.ms), 0);
  const stack = stageRows
    .map((r, i) => {
      const c = PULSE_STAGE_COLORS[i % PULSE_STAGE_COLORS.length];
      const w = ((Number(r.st.ms) / Math.max(sumStage, 1)) * 100).toFixed(2);
      return `<i style="width:${w}%;background:${c}" title="${escapeHtml(`${stageLabel(r.id, r.st)} ${fmtDuration(r.st.ms)}`)}"></i>`;
    })
    .join("");
  const latency =
    `<div class="pd-panel">` +
    `<div class="pd-head"><span class="qa-label">Latency</span><strong>${totalMs ? fmtDuration(totalMs) : "—"}</strong></div>` +
    pulseMeter(totalMs / 8000, `${totalMs ? Math.round((totalMs / 8000) * 100) : 0}% of 8s ring budget`) +
    `<div class="pd-stack">${stack || '<i class="empty" style="width:100%"></i>'}</div>` +
    `<div class="pd-rows">` +
    (stageRows.length
      ? stageRows
          .map((r, i) =>
            pulseBarRow(stageLabel(r.id, r.st), Number(r.st.ms) / maxStage, fmtDuration(r.st.ms), {
              color: PULSE_STAGE_COLORS[i % PULSE_STAGE_COLORS.length],
              note: `${Math.round((Number(r.st.ms) / Math.max(sumStage, 1)) * 100)}%`,
            })
          )
          .join("")
      : `<p class="pd-empty">No timed stages yet</p>`) +
    `</div></div>`;

  // Brain tokens (ChatGPT or Gemini Live): today vs budget, this turn in/out split.
  const brainShort = brainKey === "gemini" ? "Gemini" : "GPT";
  const cg = turn?.spend?.[brainKey];
  const inTok = Number(cg?.prompt_tokens) || 0;
  const outTok = Number(cg?.completion_tokens) || 0;
  const turnTok = inTok + outTok || Number(cg?.total_tokens) || 0;
  const todayCg = ledger?.today?.[brainKey] || {};
  const weekCg = ledger?.week?.[brainKey] || {};
  const weekTok = Number(weekCg.total_tokens) || 0;
  const tokMax = Math.max(1, turnTok, Number(todayCg.total_tokens) || 0, weekTok);
  const splitIn = turnTok > 0 ? (inTok / turnTok) * 100 : 0;
  const gpt =
    `<div class="pd-panel">` +
    `<div class="pd-head"><span class="qa-label">${brainShort} tokens · today</span><strong>${tokN != null ? fmtInt(tokN) : "—"}</strong></div>` +
    pulseMeter(
      (tokN || 0) / tokCap,
      `${tokN ? ((tokN / tokCap) * 100).toFixed(1) : 0}% of your ${fmtCompact(tokCap)} soft daily limit (not a ${brainKey === "gemini" ? "Google" : "OpenAI"} quota)`
    ) +
    `<div class="pd-sub qa-label">This turn${cg?.model ? ` · ${escapeHtml(cg.model)}` : ""}</div>` +
    (turnTok > 0
      ? `<div class="pd-split"><i class="in" style="width:${splitIn.toFixed(2)}%"></i><i class="out" style="width:${(100 - splitIn).toFixed(2)}%"></i></div>` +
        `<div class="pd-split-legend"><span><i class="in"></i>In ${fmtInt(inTok)}</span><span><i class="out"></i>Out ${fmtInt(outTok)}</span><span>${fmtUsd(cg?.usd || 0)}</span></div>`
      : `<p class="pd-empty">No ${brainShort} call this turn</p>`) +
    `<div class="pd-rows">` +
    pulseBarRow("This turn", turnTok / tokMax, fmtCompact(turnTok), { color: "#7dd3fc" }) +
    pulseBarRow("Today", (Number(todayCg.total_tokens) || 0) / tokMax, fmtCompact(todayCg.total_tokens || 0), {
      color: "#38bdf8",
      note: fmtUsd(todayCg.usd || 0),
    }) +
    pulseBarRow("7 days", weekTok / tokMax, fmtCompact(weekTok), {
      color: "#0ea5e9",
      note: fmtUsd(weekCg.usd || 0),
    }) +
    `</div></div>`;

  // Voice: active provider quota / usage + per-provider chars today.
  const provider = activeVoice();
  const t = ledger?.today || {};
  const elChars = Number(t.elevenlabs?.characters) || 0;
  const fishChars = Number(t.fish_tts?.characters) || 0;
  const oaiChars = Number(t.openai_tts?.characters) || 0;
  const dgChars = Number(t.deepgram_tts?.characters) || 0;
  const sttSec = Number(t.deepgram_stt?.duration_sec) || 0;
  const charMax = Math.max(1, elChars, fishChars, oaiChars, dgChars);
  const q = elevenlabsQuota;
  let voiceHead;
  let voiceMeter;
  if (provider === "gemini") {
    const g = t.gemini || {};
    const outTok = Number(g.completion_tokens) || 0;
    voiceHead = `${fmtCompact(outTok)} tok`;
    voiceMeter = pulseMeter(outTok / GEMINI_VOICE_SOFT_DAILY, `Gemini audio out today · ${fmtUsd(g.usd || 0)} total Live`);
  } else if (provider === "elevenlabs" && q?.ok && q.character_limit > 0) {
    const left = Number(q.character_remaining) || 0;
    const limit = Number(q.character_limit) || 1;
    voiceHead = `${fmtCompact(left)} left`;
    voiceMeter = pulseMeter(1 - left / limit, `${fmtInt(limit - left)} / ${fmtInt(limit)} used${q.tier ? ` · ${q.tier}` : ""}`);
  } else {
    const chars = provider === "fish" ? fishChars : provider === "openai" ? oaiChars : elChars;
    const cap = VOICE_SOFT_DAILY[provider] || 10_000;
    voiceHead = `${fmtInt(chars)} chars`;
    voiceMeter = pulseMeter(chars / cap, `${Math.round((chars / cap) * 100)}% of ${fmtCompact(cap)} soft daily cap`);
  }
  const providerName =
    provider === "gemini"
      ? `Gemini · ${liveVoice}`
      : provider === "fish"
        ? "Fish Audio"
        : provider === "openai"
          ? "OpenAI Fable"
          : "ElevenLabs";
  const voice =
    `<div class="pd-panel">` +
    `<div class="pd-head"><span class="qa-label">Voice · ${providerName}</span><strong>${voiceHead}</strong></div>` +
    voiceMeter +
    `<div class="pd-sub qa-label">Characters today</div>` +
    `<div class="pd-rows">` +
    pulseBarRow("ElevenLabs", elChars / charMax, fmtInt(elChars), {
      color: "#5ef0ff",
      cls: provider === "elevenlabs" ? "active" : "",
      note: `~${fmtUsd(estimateElevenUsd(t.elevenlabs))}`,
    }) +
    pulseBarRow("Fish Audio", fishChars / charMax, fmtInt(fishChars), {
      color: "#2dd4bf",
      cls: provider === "fish" ? "active" : "",
      note: `~${fmtUsd(estimateFishTtsUsd(t.fish_tts))}`,
    }) +
    pulseBarRow("OpenAI TTS", oaiChars / charMax, fmtInt(oaiChars), {
      color: "#fb923c",
      cls: provider === "openai" ? "active" : "",
      note: `~${fmtUsd(estimateOpenAiTtsUsd(t.openai_tts))}`,
    }) +
    pulseBarRow("Deepgram TTS", dgChars / charMax, fmtInt(dgChars), {
      color: "#a78bfa",
      note: `~${fmtUsd(estimateDeepgramTtsUsd(t.deepgram_tts))}`,
    }) +
    `</div>` +
    `<div class="pd-foot">Deepgram STT today · <strong>${sttSec.toFixed(1)}s</strong> · ~${fmtUsd(estimateDeepgramSttUsd(t.deepgram_stt))}</div>` +
    `</div>`;

  el.pulseDetail.innerHTML = latency + gpt + voice;
}

/** Soft daily char budgets for ring fill when the provider has no live quota API. */
/** Soft daily Gemini audio-out token budget for the voice ring (native Live voice). */
const GEMINI_VOICE_SOFT_DAILY = 100_000;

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
  const provider = activeVoice();

  if (provider === "gemini") {
    const g = ledger?.today?.gemini || turn?.spend?.gemini || {};
    const outTok = Number(g.completion_tokens) || 0;
    setGauge(
      "credits",
      outTok > 0 ? Math.min(1, outTok / GEMINI_VOICE_SOFT_DAILY) : 0,
      outTok > 0 ? fmtCompact(outTok) : "0"
    );
    setVoiceGaugeMeta(
      "gemini",
      liveVoice || "Gemini",
      `Gemini Live voice ${liveVoice} · ${fmtInt(outTok)} audio-out tokens today · ${fmtUsd(g.usd || 0)} Live spend today`
    );
    return;
  }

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
    renderFlow(activeTurn());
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
  const gem = bucket.gemini || {};
  const voice = activeVoice();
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
    fishChars > 0 || fishUsd > 0 || voice === "fish" || (Number(fish.calls) || 0) > 0;
  const showOai =
    oaiChars > 0 || oaiUsd > 0 || voice === "openai" || (Number(oai.calls) || 0) > 0;
  const rows = [];
  const gptRow = `<div class="spend-row"><strong>ChatGPT</strong> ${fmtInt(cg.total_tokens || 0)} tok · ${fmtUsd(cg.usd || 0)}</div>`;
  const gemRow = `<div class="spend-row${voiceMode === "live" ? " active-tts" : ""}"><strong>Gemini Live</strong> ${fmtInt(gem.total_tokens || 0)} tok · ${fmtUsd(gem.usd || 0)}</div>`;
  const showGem = voiceMode === "live" || (Number(gem.total_tokens) || 0) > 0;
  if (voiceMode === "live") {
    rows.push(gemRow, gptRow);
  } else {
    rows.push(gptRow);
    if (showGem) rows.push(gemRow);
  }
  // Active voice first so Fish/Fable are not clipped under the totals card fold.
  if (voice === "gemini") {
    // Native Gemini voice is billed inside the Gemini Live row.
  } else if (voice === "fish") {
    rows.push(
      `<div class="spend-row active-tts"><strong>Fish Audio</strong> ${fmtInt(fishChars)} chars · ~${fmtUsd(fishUsd)}</div>`
    );
  } else if (voice === "openai") {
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
  if (voice !== "elevenlabs") {
    rows.push(
      `<div class="spend-row"><strong>ElevenLabs</strong> ${fmtInt(elb.characters || 0)} chars · ${fmtInt(elb.character_cost || 0)} cr · ~${fmtUsd(estimateElevenUsd(elb))}</div>`
    );
  }
  if (showFish && voice !== "fish") {
    rows.push(
      `<div class="spend-row"><strong>Fish Audio</strong> ${fmtInt(fishChars)} chars · ~${fmtUsd(fishUsd)}</div>`
    );
  }
  if (showOai && voice !== "openai") {
    rows.push(
      `<div class="spend-row"><strong>OpenAI TTS</strong> ${fmtInt(oaiChars)} chars · ~${fmtUsd(oaiUsd)}</div>`
    );
  }
  return rows.join("");
}

function bucketProviderParts(bucket) {
  const b = bucket || {};
  const cg = b.chatgpt || {};
  const gem = b.gemini || {};
  const elb = b.elevenlabs || {};
  const dgStt = b.deepgram_stt || {};
  const dgTts = b.deepgram_tts || {};
  return [
    {
      cls: "gpt",
      label: "ChatGPT",
      usd: Number(cg.usd) || 0,
      note: `${fmtInt(cg.total_tokens || 0)} tok`,
    },
    {
      cls: "gem",
      label: "Gemini Live",
      usd: Number(gem.usd) || 0,
      note: `${fmtInt(gem.total_tokens || 0)} tok`,
    },
    {
      cls: "el",
      label: "ElevenLabs",
      usd: estimateElevenUsd(elb),
      note: `${fmtInt(elb.characters || 0)} chars`,
    },
    {
      cls: "dg",
      label: "Deepgram",
      usd: estimateDeepgramSttUsd(dgStt) + estimateDeepgramTtsUsd(dgTts),
      note: `STT ${(Number(dgStt.duration_sec) || 0).toFixed(1)}s`,
    },
    {
      cls: "oai",
      label: "OpenAI TTS",
      usd: estimateOpenAiTtsUsd(b.openai_tts),
      note: `${fmtInt(b.openai_tts?.characters || 0)} chars`,
    },
    {
      cls: "fish",
      label: "Fish Audio",
      usd: estimateFishTtsUsd(b.fish_tts),
      note: `${fmtInt(b.fish_tts?.characters || 0)} chars`,
    },
  ];
}

/** Stacked share bar + per-provider bars (shown only when the card is zoomed). */
function formatBucketBarsHtml(bucket) {
  if (!bucket) return "";
  const parts = bucketProviderParts(bucket);
  const total = parts.reduce((s, p) => s + p.usd, 0);
  const max = Math.max(0.000001, ...parts.map((p) => p.usd));
  const stack = parts
    .filter((p) => p.usd > 0)
    .map(
      (p) =>
        `<i class="sb-seg sb-${p.cls}" style="width:${((p.usd / Math.max(total, 1e-9)) * 100).toFixed(2)}%" title="${escapeHtml(`${p.label} ${fmtUsd(p.usd)}`)}"></i>`
    )
    .join("");
  const rows = parts
    .map((p) => {
      const pct = total > 0 ? Math.round((p.usd / total) * 100) : 0;
      return (
        `<div class="sb-row${p.usd > 0 ? "" : " zero"}">` +
        `<span class="sb-label"><i class="sb-dot sb-${p.cls}"></i>${p.label}</span>` +
        `<span class="sb-track"><i class="sb-fill sb-${p.cls}" style="width:${((p.usd / max) * 100).toFixed(2)}%"></i></span>` +
        `<span class="sb-val">${fmtUsd(p.usd)}</span>` +
        `<span class="sb-note">${pct}% · ${escapeHtml(p.note)}</span>` +
        `</div>`
      );
    })
    .join("");
  return (
    `<div class="sb-total"><span class="qa-label">Total</span><strong>${fmtUsd(total)}</strong></div>` +
    `<div class="sb-stack">${stack || '<i class="sb-seg sb-empty" style="width:100%"></i>'}</div>` +
    `<div class="sb-rows">${rows}</div>`
  );
}

/** Last 7 daily totals (the days summed into the week bucket), newest first. */
function formatWeekDaysHtml(history) {
  const days = Array.isArray(history) ? history.slice(-7) : [];
  if (!days.length) return "";
  const sum = days.reduce((s, d) => s + (Number(d.totalUsd) || 0), 0);
  const max = Math.max(0.000001, ...days.map((d) => Number(d.totalUsd) || 0));
  const rows = days
    .slice()
    .reverse()
    .map((d) => {
      const v = Number(d.totalUsd) || 0;
      const p = dayPartsUsd(d);
      const segs = [
        ["gpt", p.gpt],
        ["gem", p.gem],
        ["el", p.elu],
        ["dg", p.dg],
        ["oai", p.oai],
        ["fish", p.fish],
      ]
        .filter(([, x]) => x > 0)
        .map(
          ([cls, x]) =>
            `<i class="sb-seg sb-${cls}" style="width:${((x / max) * 100).toFixed(2)}%"></i>`
        )
        .join("");
      return (
        `<div class="sb-row sb-day${v > 0 ? "" : " zero"}">` +
        `<span class="sb-label">${escapeHtml(d.label || d.day)}</span>` +
        `<span class="sb-track sb-daytrack">${segs}</span>` +
        `<span class="sb-val">${fmtUsd(v)}</span>` +
        `<span class="sb-note">${sum > 0 ? Math.round((v / sum) * 100) : 0}% of week</span>` +
        `</div>`
      );
    })
    .join("");
  const range = `${days[0].label || days[0].day} – ${days[days.length - 1].label || days[days.length - 1].day}`;
  return (
    `<div class="sb-days-head"><span class="qa-label">By day · ${escapeHtml(range)}</span>` +
    `<strong>Σ ${fmtUsd(sum)}</strong></div>` +
    `<div class="sb-rows">${rows}</div>`
  );
}

function renderTotals() {
  if (!el.totalsToday) return;
  if (!ledger) {
    el.totalsToday.textContent = "—";
    el.totalsWeek.textContent = "—";
    el.spendLog.textContent = "—";
    if (el.totalsTodayBars) el.totalsTodayBars.innerHTML = "";
    if (el.totalsWeekBars) el.totalsWeekBars.innerHTML = "";
    return;
  }
  el.totalsToday.innerHTML = formatBucketHtml(ledger.today);
  el.totalsWeek.innerHTML = formatBucketHtml(ledger.week);
  if (el.totalsTodayBars) el.totalsTodayBars.innerHTML = formatBucketBarsHtml(ledger.today);
  if (el.totalsWeekBars) {
    el.totalsWeekBars.innerHTML =
      formatBucketBarsHtml(ledger.week) + formatWeekDaysHtml(ledger.history);
  }
  const entries = Array.isArray(ledger.entries) ? ledger.entries.slice(0, 40) : [];
  if (!entries.length) {
    el.spendLog.textContent = "No spend recorded yet.";
  } else {
    el.spendLog.innerHTML = entries
      .map((e) => {
        const time = new Date(e.t).toLocaleTimeString();
        const src = escapeHtml(e.source || "?");
        const bits = [];
        if (e.chatgpt) bits.push(`${fmtInt(e.chatgpt.total_tokens)} tok ${fmtUsd(e.chatgpt.usd)}`);
        if (e.gemini) bits.push(`Gemini ${fmtInt(e.gemini.total_tokens)} tok ${fmtUsd(e.gemini.usd)}`);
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
  const useGem = Boolean(spend.gemini) || (!spend.chatgpt && liveView(turn));
  const cg = useGem ? spend.gemini : spend.chatgpt;
  const brainName = useGem ? "Gemini Live" : "ChatGPT";
  if (cg) {
    el.spendChatgpt.innerHTML =
      `<strong>${brainName}</strong> ${fmtInt(cg.total_tokens)} tokens` +
      ` (in ${fmtInt(cg.prompt_tokens)} / out ${fmtInt(cg.completion_tokens)})` +
      ` · ${fmtUsd(cg.usd)}` +
      (cg.model ? ` · ${escapeHtml(cg.model)}` : "");
  } else {
    el.spendChatgpt.textContent = `${brainName} —`;
  }

  const voice = liveView(turn) && voiceMode === "live" ? activeVoice() : ttsProvider || "elevenlabs";
  if (voice === "gemini") {
    el.spendEleven.innerHTML = `<strong>Gemini voice</strong> ${escapeHtml(liveVoice)} · billed in Gemini Live`;
    return;
  }
  const prefer = voice === "openai" ? "openai" : voice === "fish" ? "fish" : "elevenlabs";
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
    const detJson = e.detail ? JSON.stringify(e.detail) : "";
    const detShort = escapeHtml(detJson.slice(0, 120));
    const detFull = escapeHtml(detJson.slice(0, 800));
    row.innerHTML =
      `<strong>${time}</strong> <span class="log-ev">${escapeHtml(`${e.stage}:${e.status}`)}</span> ` +
      `<span class="log-det-short">${detShort}</span><span class="log-det-full">${detFull}</span>`;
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
  const cg = (Number(today.chatgpt?.usd) || 0) + (Number(today.gemini?.usd) || 0);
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
    gem: Math.max(0, Number(d?.geminiUsd) || 0),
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
      const gemSum = series.reduce((s, d) => s + (Number(d.geminiUsd) || 0), 0);
      const ttsSum = series.reduce((s, d) => s + dayTtsUsd(d), 0);
      const allSum = series.reduce((s, d) => s + (Number(d.totalUsd) || 0), 0);
      el.spendGraphTotals.textContent =
        `GPT ${fmtUsd(gptSum)}${gemSum > 0 ? ` · Gemini ${fmtUsd(gemSum)}` : ""} · TTS ${fmtUsd(ttsSum)} · Σ ${fmtUsd(allSum)}`;
      el.spendGraphTotals.title =
        `Last ${series.length} days · ChatGPT ${fmtUsd(gptSum)} · Gemini Live ${fmtUsd(gemSum)} · ` +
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
      return Math.max(p.total, p.gpt, p.gem, p.elu, p.fish, p.oai, p.dg);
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
    const { gpt, gem, elu, fish, oai, dg, total } = dayPartsUsd(d);
    const raw = [
      { cls: "sg-el", v: elu },
      { cls: "sg-oai", v: oai },
      { cls: "sg-fish", v: fish },
      { cls: "sg-dg", v: dg },
      { cls: "sg-gpt", v: gpt },
      { cls: "sg-gem", v: gem },
    ];
    const active = raw.filter((s) => s.v > 0);
    const title =
      `${d.label || d.day}: total ${fmtUsd(total)}` +
      ` · GPT ${fmtUsd(gpt)}${gem > 0 ? ` · Gemini ${fmtUsd(gem)}` : ""} · TTS ${fmtUsd(dayTtsUsd(d))}` +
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
  const gem = spend.gemini;
  const elb = spend.elevenlabs;
  const oai = spend.openai_tts;
  const fish = spend.fish_tts;
  const dg = spend.deepgram_tts;
  const dgStt = spend.deepgram_stt;
  const detail = [];
  const tip = [];
  const cgUsd = cg ? Number(cg.usd) || 0 : 0;
  const gemUsd = gem ? Number(gem.usd) || 0 : 0;
  const elUsd = elb ? estimateElevenUsd(elb) : 0;
  const oaiUsd = oai ? estimateOpenAiTtsUsd(oai) : 0;
  const fishUsd = fish ? estimateFishTtsUsd(fish) : 0;
  const dgUsd = dg ? estimateDeepgramTtsUsd(dg) : 0;
  const dgSttUsd = dgStt ? estimateDeepgramSttUsd(dgStt) : 0;
  const totalUsd =
    Math.round(
      (cgUsd + gemUsd + elUsd + oaiUsd + fishUsd + dgUsd + dgSttUsd) * 1e6
    ) / 1e6;
  const hasSpend = !!(cg || gem || elb || oai || fish || dg || dgStt);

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
  if (gem) {
    const tok = Number(gem.total_tokens) || 0;
    detail.push(`Gemini ${fmtInt(tok)} tok · ${fmtUsd(gemUsd)}`);
    tip.push(
      `Gemini Live ${fmtInt(tok)} tokens` +
        ` (in ${fmtInt(gem.prompt_tokens)} / out ${fmtInt(gem.completion_tokens)})` +
        ` · ${fmtUsd(gemUsd)}` +
        (gem.model ? ` · ${gem.model}` : "")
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
      gem ? `Gemini ${fmtUsd(gemUsd)}` : null,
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
    const gem = Number(ledger?.today?.gemini?.usd) || 0;
    const elu = estimateElevenUsd(ledger?.today?.elevenlabs || {});
    const oai = estimateOpenAiTtsUsd(ledger?.today?.openai_tts || {});
    const fish = estimateFishTtsUsd(ledger?.today?.fish_tts || {});
    const dgTts = estimateDeepgramTtsUsd(ledger?.today?.deepgram_tts || {});
    const dgStt = estimateDeepgramSttUsd(ledger?.today?.deepgram_stt || {});
    el.historyTotal.title = hasToday
      ? `Today ${fmtUsd(todayUsd)} · ChatGPT ${fmtUsd(cg)} + Gemini Live ${fmtUsd(gem)} + DG STT ~${fmtUsd(dgStt)} + DG TTS ~${fmtUsd(dgTts)} + ElevenLabs ~${fmtUsd(elu)} + Fish ~${fmtUsd(fish)} + OpenAI TTS ~${fmtUsd(oai)} (resets daily; graph keeps history)`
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
    if (el.sourceMeta) el.sourceMeta.innerHTML = "";
    return;
  }
  const src = turnSource(turn);
  if (el.sourceMeta) {
    const ids = visibleStageIds(turn);
    const done = ids.filter((id) => turn.stages?.[id]?.status === "done").length;
    const started = turn.startedAt;
    const total = turnTotalMs(turn);
    const cost = formatTurnCost(turn);
    const cells = [
      ["Turn", escapeHtml(String(turn.id || "—"))],
      ["Started", started ? new Date(started).toLocaleTimeString() : "—"],
      ["Total", total ? fmtDuration(total) : "—"],
      ["Stages", `${done} / ${ids.length} done`],
      ["Cost", escapeHtml(cost.totalText)],
    ];
    el.sourceMeta.innerHTML =
      cells
        .map(
          ([k, v]) =>
            `<div class="sm-cell"><span class="qa-label">${k}</span><strong>${v}</strong></div>`
        )
        .join("") +
      `<div class="sm-answer"><span class="qa-label">Answer</span><p>${escapeHtml(turn.answer || "—")}</p></div>`;
  }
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

function setHostStateUi(ok) {
  if (!el.topHostState) return;
  el.topHostState.textContent = ok ? "(Connected)" : "(Reconnecting)";
  el.topHostState.classList.toggle("ok", ok);
  el.topHostState.classList.toggle("bad", !ok);
}

function connect() {
  const es = new EventSource("/events");
  es.onopen = () => {
    el.conn.textContent = "Live";
    el.conn.className = "conn ok";
    setHostStateUi(true);
  };
  es.onerror = () => {
    el.conn.textContent = "Reconnecting…";
    el.conn.className = "conn bad";
    setHostStateUi(false);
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
      } else if (msg.type === "musicDance" && msg.musicDance) {
        setMusicDanceUi(msg.musicDance);
      } else if (msg.type === "voiceMode") {
        setVoiceModeUi(msg);
      } else if (msg.type === "actions" && msg.actions) {
        setActionsUi(msg.actions);
      } else if (msg.type === "memoryAlertSetting" && msg.memoryAlert) {
        setMemAlertUi(msg.memoryAlert);
      } else if (msg.type === "audioTransport" && msg.audioTransport) {
        setAudioTransportUi(msg.audioTransport);
      } else if (msg.type === "voiceLink" && msg.voiceLink) {
        setVoiceLinkUi(msg.voiceLink);
      } else if (msg.type === "liveStatus" && msg.liveStatus) {
        setLiveStatusUi(msg.liveStatus);
      } else if (msg.type === "micLive" && msg.micLive) {
        setMicLiveUi(msg.micLive);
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

el.musicDanceBtn?.addEventListener("click", async () => {
  const next = musicDance === "off" ? "on" : "off";
  try {
    const res = await fetch("/music-dance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: next }),
    });
    const body = await res.json().catch(() => ({}));
    if (body.mode) setMusicDanceUi(body.mode);
  } catch {
    /* ignore */
  }
});

el.voiceModeSelect?.addEventListener("change", () => {
  postVoiceMode({ mode: el.voiceModeSelect.value || "classic" });
});

document.getElementById("audioTransportSelect")?.addEventListener("change", async (e) => {
  try {
    const res = await fetch("/audio-transport", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ audioTransport: e.target.value || "auto" }),
    });
    const j = await res.json().catch(() => ({}));
    if (j.audioTransport) setAudioTransportUi(j.audioTransport);
  } catch {
    /* ignore */
  }
});

el.liveVoiceSelect?.addEventListener("change", () => {
  const [kind, id] = String(el.liveVoiceSelect.value || "").split(":");
  if (kind === "classic") {
    postTtsProvider(id || "elevenlabs");
    return;
  }
  postVoiceMode(kind === "tts" ? { speaker: id } : { speaker: "gemini", voice: id || "Charon" });
});

el.actionsBtn?.addEventListener("click", () => {
  postActions({ allowActions: !actionsState.allowActions });
});

el.askFirstBtn?.addEventListener("click", () => {
  postActions({ askBeforeRisky: !actionsState.askBeforeRisky });
});

el.overlayTestBtn?.addEventListener("click", async () => {
  try {
    await fetch("/overlay/test", { method: "POST" });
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

const WIDE_ZOOM_CARDS = [
  "history-card",
  "log-card",
  "spendlog-card",
  "totals-card",
  "week-card",
  "source-card",
  "gauges-card",
];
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
  const isHistory = WIDE_ZOOM_CARDS.some((c) => card.classList.contains(c));

  let tw;
  let th;
  if (isHistory) {
    tw = Math.min(maxW, Math.max(rect.width * 2.2, Math.min(1280, vw * 0.82)));
    th = Math.min(maxH, Math.max(rect.height * 1.6, vh * 0.9));
  } else if (isMachine) {
    // Wide 3-column sheet: rings left, storage/network middle, running-task graphs right.
    tw = Math.min(
      maxW,
      Math.max(rect.width * 2.8, Math.min(1520, vw * 0.92))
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
  if (isMachine || isHero || isHistory || onLeft || onRight) {
    left = centerLeft * 0.88 + left * 0.12;
  }
  if (isMachine || isHero || isHistory || onEdgeY) {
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

// Borderless window: the header bar is the drag handle; Settings has Minimize / Close app.
if (globalThis.chrome?.webview) {
  for (const id of ["minimizeBtn", "closeAppBtn", "screenMenu"]) {
    document.getElementById(id)?.removeAttribute("hidden");
  }
  const NO_DRAG = "button, input, select, textarea, summary, label, a, details, .menu-pop";
  const headerEl = document.querySelector("header.top");
  // The host's native drag loop swallows the page's dblclick, so detect the
  // second press here: a quick second press toggles maximize instead of dragging.
  let lastDown = { t: 0, x: 0, y: 0 };
  headerEl?.addEventListener("mousedown", (ev) => {
    if (ev.button !== 0 || ev.target.closest(NO_DRAG)) return;
    const now = Date.now();
    const isDouble =
      now - lastDown.t < 450 &&
      Math.abs(ev.screenX - lastDown.x) < 8 &&
      Math.abs(ev.screenY - lastDown.y) < 8;
    if (isDouble) {
      lastDown = { t: 0, x: 0, y: 0 };
      postHostMessage({ type: "toggleMax" });
      return;
    }
    lastDown = { t: now, x: ev.screenX, y: ev.screenY };
    postHostMessage({ type: "drag" });
  });

  // Settings → Restore / Maximize on Monitor N (host replies with the monitor list).
  const screenMenu = document.getElementById("screenMenu");
  const settingsMenu = document.getElementById("settingsMenu");
  settingsMenu?.addEventListener("toggle", () => {
    if (settingsMenu.open) postHostMessage({ type: "getScreens" });
  });
  globalThis.chrome.webview.addEventListener("message", (ev) => {
    const msg = ev.data;
    if (!msg || msg.type !== "screens" || !screenMenu) return;
    const screens = Array.isArray(msg.screens) ? msg.screens : [msg.screens].filter(Boolean);
    screenMenu.innerHTML =
      (msg.maximized
        ? `<button type="button" data-screen-act="restore"><span class="btn-ico" aria-hidden="true">❐</span> Restore size</button>`
        : "") +
      screens
        .map(
          (s) =>
            `<button type="button" data-screen-act="max" data-index="${Number(s.index) || 0}"${
              s.current && msg.maximized ? ' class="on"' : ""
            }><span class="btn-ico" aria-hidden="true">▣</span> Maximize on ${escapeHtml(s.label)}${
              s.primary ? " · Primary" : ""
            }</button>`
        )
        .join("");
  });
  screenMenu?.addEventListener("click", (ev) => {
    const btn = ev.target.closest("button[data-screen-act]");
    if (!btn) return;
    if (btn.dataset.screenAct === "restore") postHostMessage({ type: "restore" });
    else postHostMessage({ type: "maximizeOn", index: Number(btn.dataset.index) || 0 });
    if (settingsMenu) settingsMenu.open = false;
  });
  document.getElementById("minimizeBtn")?.addEventListener("click", () => postHostMessage({ type: "minimize" }));
  document.getElementById("closeAppBtn")?.addEventListener("click", () => postHostMessage({ type: "close" }));
}

/** Filled-track sliders read --fill (CSS can't style the left part of a range in Chromium). */
function paintRange(input) {
  if (!input) return;
  const min = Number(input.min) || 0;
  const max = Number(input.max) || 100;
  const pct = ((Number(input.value) - min) / (max - min || 1)) * 100;
  input.style.setProperty("--fill", `${Math.max(0, Math.min(100, pct))}%`);
}
document.addEventListener("input", (ev) => {
  if (ev.target instanceof HTMLInputElement && ev.target.type === "range") paintRange(ev.target);
});
paintRange(el.volumeRange);

// Header dropdowns: one open at a time; close on outside click, Esc, or after picking an item.
const headerMenus = [...document.querySelectorAll(".top details.menu")];
for (const m of headerMenus) {
  m.addEventListener("toggle", () => {
    if (m.open) for (const o of headerMenus) if (o !== m) o.open = false;
  });
  m.querySelector(".menu-pop")?.addEventListener("click", (ev) => {
    if (ev.target.closest("button") && !ev.target.closest(".ask-first-btn")) m.open = false;
  });
}
document.addEventListener("click", (ev) => {
  for (const m of headerMenus) if (m.open && !m.contains(ev.target)) m.open = false;
});
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") for (const m of headerMenus) m.open = false;
});

function applyOpacityUi(pct, { notifyHost = false } = {}) {
  const n = Math.max(40, Math.min(100, Math.round(Number(pct) || 94)));
  if (el.opacityRange && Number(el.opacityRange.value) !== n) {
    el.opacityRange.value = String(n);
  }
  if (el.opacityVal) el.opacityVal.textContent = `${n}%`;
  paintRange(el.opacityRange);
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
  paintRange(el.volumeRange);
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
