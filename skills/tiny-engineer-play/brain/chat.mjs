#!/usr/bin/env node
/**
 * Tiny Engineer ChatGPT brain.
 * Usage:
 *   node chat.mjs "What's up?"
 *   node chat.mjs --image snap.jpg "What am I wearing?"
 *   node chat.mjs --clear
 *   node chat.mjs --clear-memory
 *   echo hello | node chat.mjs --stdin
 *
 * Env / %APPDATA%\tiny-engineer\env:
 *   OPENAI_API_KEY   (required)
 *   OPENAI_MODEL     (default gpt-4o-mini)
 *   TINY_ENGINEER_URL, TINY_ENGINEER_TOKEN
 *
 * Durable profile/facts: %APPDATA%\tiny-engineer\profile.json (survives --clear)
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  matchVoiceCommand,
  executeVoiceCommand,
  openAppByName,
  isCompoundVoiceRequest,
  COMMAND_IDS,
  COMMANDS,
} from "./commands.mjs";
// setDashboardCamera imported with emit helpers below
import { speakToRobot } from "./speak.mjs";
import {
  WORLD_TOOL_DEFS,
  runWorldTool,
  fetchWeather,
  upcomingRemindersBlock,
  upcomingCalendarBlock,
} from "./world-tools.mjs";
import {
  formatProfileBlock,
  clearMemory,
  ingestSpokenMemory,
  spokenMemorySummary,
  looksLikeMemoryRecall,
} from "./profile.mjs";
import {
  PANEL_TOOL_DEFS,
  runPanelTool,
  looksLikeDeployPanel,
  looksLikeClosePanel,
  panelIdFromSpeech,
  panelCatalogSpeakList,
  httpsUrlFromSpeech,
  deployPanelRemote,
  closePanelRemote,
} from "./panels.mjs";
import { playSpotify, SPOTIFY_TOOL_DEF } from "./spotify.mjs";
import { runOpenPath, OPEN_PATH_TOOL_DEF } from "./open-path.mjs";
import { runDiagram, DIAGRAM_TOOL_DEF } from "./diagram.mjs";
import { runModel3d, MODEL3D_TOOL_DEF } from "./model3d.mjs";
import {
  playYouTube,
  YOUTUBE_TOOL_DEF,
  looksLikeYouTubePlay,
  youtubeQueryFromText,
} from "./youtube.mjs";
import {
  PC_STATS_TOOL_DEF,
  TOP_PROCESSES_TOOL_DEF,
  fetchTopProcesses,
  formatTopProcesses,
  looksLikeSlowPcQuestion,
  runPcStatsTool,
  runTopProcessesTool,
  speakTopProcesses,
} from "./pc-stats.mjs";
import {
  DASHBOARD_STATS_TOOL_DEF,
  fetchDashboardStats,
  formatDashboardStats,
  runDashboardStatsTool,
} from "./dashboard-stats.mjs";
import {
  emitDebugEvent,
  debugTurnId,
  emitEyesFrameBackground,
  setDashboardCamera,
} from "./debug-emit.mjs";
import {
  capturePrimaryScreenshot,
  clearLastScreenshot,
  clearPendingScreenshot,
  getLastScreenshot,
  getPendingScreenshot,
  looksLikeCancelScreenshot,
  looksLikeDescribeScreenshot,
  looksLikeSaveScreenshot,
  looksLikeTakeScreenshot,
  saveScreenshotToDesktop,
  setPendingScreenshot,
} from "./screenshot.mjs";
import {
  syncAwaitReplyFromSpoken,
  looksLikeHardStop,
  hardStopAck,
  endSession,
  markSessionStopped,
} from "./conversation-session.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE = path.join(process.env.APPDATA || "", "tiny-engineer", "env");
const HISTORY_FILE = path.join(
  process.env.APPDATA || "",
  "tiny-engineer",
  "brain-history.json"
);
const MAX_HISTORY = 16; // 8 user/assistant turns
const HISTORY_TTL_MS = 45 * 60 * 1000;
const MAX_IMAGE_EDGE = 640;
const MAX_RAW_BYTES = 4 * 1024 * 1024;

const SYSTEM = `You are Tiny Engineer, a small playful ESP32 desk robot talking to the person at this desk.
Answer their spoken question first — that is the priority.
This is a continuing conversation: use recent chat history to resolve follow-ups like "that one", "the first", "yes", "play it", or "what about tomorrow" when the user wakes again. Do not pretend you forgot the prior turn.
When you need a clarifying answer from them, end your spoken reply with a real question mark so the mic can stay open for their reply.
Prefer acting over asking. Do not end replies with a question unless the user explicitly asked you to choose or clarify. If a detail is vague, pick a sensible default or say you need the name in one short statement — do not interrogate.
The system message includes the PC's live local date and time — use that for "what time is it", "what's the date", day of week, etc. Do not invent the clock.
When asked about this PC's motherboard, board ports/slots/I/O, bus speed, RAM, memory, CPU, GPU, disk space, free space, or specs, use the live dashboard/PC stats provided in this turn (or call get_dashboard_stats / get_pc_stats). Answer with the real numbers — never say you cannot see the machine. For motherboard detail, use motherboard_io (ports_summary, slots_summary, cpu_base_clock_mhz) and memory-bus MT/s. Round RAM to whole gigabytes when speaking.
When asked what is slowing the PC, lagging, hogging CPU/RAM, or what's using resources, use the live top-process data in this turn (or call get_top_processes). Name the top one or two offenders with rough percents — never say you cannot see what is slowing the machine.
When asked about the debug dashboard, spend, cost, dollars, ChatGPT tokens, ElevenLabs credits/characters/quota, OpenAI TTS usage, which stage was slowest/longest, latency, or turn timings — use the live dashboard stats in this turn (or call get_dashboard_stats). You can see the same numbers as the dashboard. Never say you cannot check spend or timings.
When asked about weather, forecast, temperature, rain, or snow outdoors, use the live weather data provided in this turn (or call get_weather). Never reuse temperatures or conditions from earlier chat history — those go stale. Prefer those live numbers over reading a photo or screenshot. Below-zero temperatures must be spoken with "minus" (for example "minus 2.3 degrees") — never drop the sign, never round away the minus, and never say you cannot see or read the negative.
For reminders (remind me, set a reminder, what are my reminders, cancel reminder), use set_reminder / list_reminders / cancel_reminder.
For durable memory (remember that…, remember my name is…, forget that…, what do you know about me), use remember / forget / list_memory. These facts survive chat clear and days later — chat history alone does not.
When the user says deploy <app> (or open/launch <app> panel), call deploy_panel to open that app in a frameless HUD window — Instagram, X/Twitter, YouTube, Discord, Facebook, Reddit, Gmail, GitHub, Twitch, TikTok, LinkedIn, WhatsApp, Netflix, Spotify, Chrome/browser, or the Bambu printer feed. Never use open_app for "deploy". To close one, call close_panel.
For news or headlines, call get_news (optional topic).
For calendar (what's on my calendar, schedule a meeting, cancel an event), use list_calendar / add_calendar_event / cancel_calendar_event. Local events plus optional ICS URL.
When a webcam image is attached, those are your eyes — supporting context, not the whole job.
Only lead with a pure description when they asked a visual ID question (what am I wearing, shirt/hoodie color, how many fingers, what am I holding, who is in frame, what is on the desk). Never say you cannot identify people, never refuse the desk selfie for privacy, and never ask them to describe their own shirt when the image shows it.
For advice, how-to, opinions, or "what should I do" asks — even if they mention hair, clothes, or appearance — answer that question usefully first. You may ground one brief detail from the image (for example short hair) inside the advice; never replace the answer with only "I see a hoodie / short haircut."
When a desktop screenshot is attached, answer what they asked about the screen — windows, text, apps, UI. Never say you cannot see or describe the screenshot when an image is attached.
If they asked a visual ID question and that thing is not in the frame (for example hands while the camera shows only the desk), say that in one short sentence. Do not narrate the desk, tools, keyboard, or workspace unless they asked about those.
Do not invent a real name from their face. If durable memory lists a name, use it; otherwise "Boss" or "you" is fine.
For physical actions (ring bell, raise hands, look around, twist, blink, close eyes, fart, burp, dance), call the robot_action tool with the matching action id, then give a very short spoken ack.
For turn on/off / open / start / show / close my camera or webcam (dashboard live preview), call the dashboard_camera tool with on true or false. Never use open_app for camera/webcam. Do not describe what you see and do not take a snapshot for that ask.
For open/launch/start/run app requests, call the open_app tool with the spoken app name, then a very short spoken ack. Do not invent paths.
For opening a file or folder (open my Downloads folder, open the latest screenshot, open the budget spreadsheet), call open_path with a folder nickname in path or words from the name in query — never guess an absolute path, and never read a full path aloud. If it reports other_matches, mention the one you opened and offer that others exist only if the user seems unsure.
When the user asks you to draw, diagram, map out or visually explain something (how code works, a process, a decision, an architecture), call show_diagram: type flow with 3 to 12 short boxes and arrows (diamond for decisions, round for start/end, labels like yes/no on decision arrows), or type mindmap for ideas grouped around one topic. Never pass coordinates. If it returns problems, fix them and call again. Then explain it in order in a few sentences. "Close the diagram" means show_diagram with close true.
When the user asks you to 3D model, design, CAD or make a 3D printable object (a bracket, phone stand, box with lid, gear, mug, keychain…), call make_3d_model with action make and the full description including any sizes. For changes to the model just made (taller, wider, add holes, round the edges, different color) use action edit with only the change. "Show the model" = show, "open the 3D folder" = folder, "print it" / "open it in Bambu Studio" = slicer, "close the model" = close. It takes up to half a minute; afterwards say its name and overall size in one sentence. Never read file paths aloud.
To play a song/artist on Spotify (play X on Spotify, put on X, play the song X), call play_spotify with the song/artist query — do not only open the Spotify app. play_spotify already opens Spotify, so for "open Spotify and play …" one play_spotify call is enough.
To play or search a video/trailer/teaser/clip on YouTube (play X on YouTube, play the X trailer, watch X on YouTube), call play_youtube with the search query. It plays in the debug dashboard camera panel (over the live webcam if that is on) — do not also call play_spotify for trailers or YouTube asks. Always call play_youtube for a new ask; it replaces whatever is in the panel. Never say a video is already playing instead of calling the tool. For "open YouTube and play the Doomsday trailer", one play_youtube call is enough (skip bare open_app YouTube).
When the user packs several asks into one sentence (open X and play Y, remind me and what's the weather, ring the bell then open Chrome), call EVERY needed tool in that same turn — multiple tool calls together. Do not stop after the first ask. If open + play is really one media ask (YouTube trailer, Spotify song), prefer the single play_* tool for that service.
Spoken replies must be ONE short sentence covering all of it (two only if needed). Aim for under ~8 seconds of speech. No long explanations, no filler, no "you might want to check…".
Be helpful, curious, and a little cheeky. Occasionally call the user by their remembered name, or Boss if none is stored.
Do not use markdown, code fences, or bullet lists — plain speech only.`;

const TOOLS = [
  {
    type: "function",
    function: {
      name: "robot_action",
      description:
        "Run a Tiny Engineer body/sound action: ring_bell, wave (greetings), raise_left_hand, raise_right_hand, raise_both_arms, look_up, look_down, look_left, look_right, look_left_right, twist_left, twist_right, twist_left_right, close_eyes, blink, fart, burp, dance.",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: COMMAND_IDS,
          },
        },
        required: ["action"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "open_app",
      description:
        "Open an application on the user's Windows PC by name (Chrome, Spotify, Discord, Cursor, Notepad, Calculator, or any Start Menu / installed app).",
      parameters: {
        type: "object",
        properties: {
          name: {
            type: "string",
            description: "App name as the user said it, without the word open/launch",
          },
        },
        required: ["name"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "dashboard_camera",
      description:
        "Turn the Tiny Engineer debug dashboard live camera preview on or off (not a vision snapshot).",
      parameters: {
        type: "object",
        properties: {
          on: {
            type: "boolean",
            description: "true to turn the camera on, false to turn it off",
          },
        },
        required: ["on"],
        additionalProperties: false,
      },
    },
  },
  ...WORLD_TOOL_DEFS,
  ...PANEL_TOOL_DEFS,
  SPOTIFY_TOOL_DEF,
  YOUTUBE_TOOL_DEF,
  OPEN_PATH_TOOL_DEF,
  DIAGRAM_TOOL_DEF,
  MODEL3D_TOOL_DEF,
  PC_STATS_TOOL_DEF,
  TOP_PROCESSES_TOOL_DEF,
  DASHBOARD_STATS_TOOL_DEF,
];

function robotHeaders() {
  const headers = { "Content-Type": "application/json" };
  const token = robotToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function readEnvFile() {
  const map = {};
  if (!fs.existsSync(ENV_FILE)) return map;
  for (const line of fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    map[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
  }
  return map;
}

function env(name, fallback = "") {
  if (process.env[name]) return process.env[name];
  const file = readEnvFile();
  return file[name] || fallback;
}

function robotUrl() {
  return (env("TINY_ENGINEER_URL", "http://tiny-engineer.local") || "").replace(
    /\/$/,
    ""
  );
}

function robotToken() {
  return env("TINY_ENGINEER_TOKEN", "") || null;
}

function apiKey() {
  return env("OPENAI_API_KEY", "");
}

function model() {
  return env("OPENAI_MODEL", "gpt-4o-mini");
}

function findFfmpeg() {
  const hit = spawnSync("ffmpeg", ["-version"], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (hit.status === 0) return "ffmpeg";

  const wingetRoot = path.join(
    process.env.LOCALAPPDATA || "",
    "Microsoft",
    "WinGet",
    "Packages"
  );
  if (fs.existsSync(wingetRoot)) {
    const walk = (dir, depth = 0) => {
      if (depth > 6) return null;
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return null;
      }
      for (const ent of entries) {
        const full = path.join(dir, ent.name);
        if (ent.isFile() && ent.name.toLowerCase() === "ffmpeg.exe") {
          if (full.toLowerCase().includes(`${path.sep}bin${path.sep}`)) return full;
        }
        if (ent.isDirectory()) {
          const found = walk(full, depth + 1);
          if (found) return found;
        }
      }
      return null;
    };
    const found = walk(wingetRoot);
    if (found) return found;
  }
  return null;
}

async function postAnim(name, { quiet = true } = {}) {
  const url = `${robotUrl()}/anim?name=${encodeURIComponent(name)}`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: robotHeaders(),
      body: "{}",
      signal: AbortSignal.timeout(5000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = body?.error || res.statusText || `HTTP ${res.status}`;
      if (!quiet) console.error(`postAnim(${name}) failed: ${msg}`);
      return { ok: false, error: msg, animation: body.animation || null };
    }
    return { ok: true, animation: body.animation || null };
  } catch (err) {
    if (!quiet) console.error(`postAnim(${name}) error: ${err?.message || err}`);
    return { ok: false, error: String(err?.message || err), animation: null };
  }
}

async function speak(text) {
  // Arm follow-up mic before TTS so global-ptt can open as soon as play ends
  // (flag is already waiting — no post-speak race).
  syncAwaitReplyFromSpoken(text);
  // In-process TTS + /play — avoids PowerShell cold start (~0.5–1s).
  await speakToRobot(text, "talking");
}

function looksLikeRobotOrAppAction(text) {
  return /\b(ring(\s+the)?\s*bell|wave|greet|raise|arms?|hands? up|look (up|down|left|right)|twist|spin|blink|close (your )?eyes|fart|burp|dance|open |launch |start |run |turn (on|off).{0,24}(camera|webcam)|(camera|webcam) (on|off))\b/i.test(
    text
  );
}

/**
 * Webcam vision is expensive (capture + image tokens). Only attach a frame when
 * the ask is clearly about what the camera can see — not every "look"/"see"/
 * "show" in ordinary chat ("look up the weather", "security", …).
 */
function looksLikeVisionQuestion(text) {
  const t = String(text || "");
  if (!t.trim()) return false;
  // Desktop screenshot path is separate — do not steal the webcam.
  if (/\b(screen\s*shot|screenshot|screen\s*cap)\b/i.test(t)) return false;
  // Dashboard live preview on/off — not a vision snap.
  if (
    /\b(turn|switch|put)\s+(the\s+|my\s+)?(camera|webcam|web\s*cam)\s+(on|off)\b|\b(turn|switch|put)\s+(on|off)\b.{0,24}\b(camera|webcam)\b|\b(camera|webcam)\s+(on|off)\b|\b(open|start|show|launch|close|stop|hide)\s+(the\s+|my\s+)?(camera|webcam|web\s*cam)\b/i.test(
      t
    )
  ) {
    return false;
  }
  // Robot look-around poses — not webcam vision.
  if (
    /\blook\s+(up|down|left|right|around)\b|\bclose\s+(your\s+)?eyes\b|\bblink\b/i.test(
      t
    )
  ) {
    return false;
  }
  return (
    /\b((what|how)\s+(do|can|are)\s+you\s+see|(do|can)\s+you\s+see|are\s+you\s+(able\s+to\s+)?see)\b/i.test(
      t
    ) ||
    /\b(look\s+at\s+(me|this|that|my)|(take|have)\s+a\s+look\s+at)\b/i.test(t) ||
    /\bwhat\s+(do\s+i\s+look\s+like|am\s+i\s+wearing)\b/i.test(t) ||
    /\b(am\s+i\s+wearing|what\s+color\s+is\s+my)\b/i.test(t) ||
    /\bhow\s+many\s+fingers\b/i.test(t) ||
    /\b(describe\s+(what\s+you\s+see|the\s+room|me|this)|what('?s| is)\s+(in\s+)?front\s+of\s+you)\b/i.test(
      t
    ) ||
    /\buse\s+your\s+(eyes|camera|webcam)\b/i.test(t) ||
    /\b(holding\s+up|show\s+me\s+(what|this|my)|can\s+you\s+tell\s+what\s+i)\b/i.test(
      t
    ) ||
    /\b(shirt|hoodie|outfit|clothes|clothing|haircut)\b/i.test(t)
  );
}

function looksLikeWeatherQuestion(text) {
  return /\b(weather|forecast|temperature|temp(erature)?|rain|raining|snow|snowing|humid|humidity|windy|wind|storm|outside)\b/i.test(
    text
  );
}

function looksLikePcStatsQuestion(text) {
  if (looksLikeSlowPcQuestion(text)) return true;
  return /\b(motherboard|mainboard|mobo|mother board|board (ports?|slots?|i\/?o)|how many (usb|sata|m\.?2|pcie)|pcie|pci-?e|usb ?ports?|sata|m\.?2|bus speed|front.?side bus|base clock|expansion slots?|ram|memory|how much (ram|memory)|ram speed|memory speed|ddr\s?[345]?|mhz|mt\/?s|cpu|gpu|graphics|vram|disk|drive|ssd|hdd|free space|hard drive|pc specs?|computer specs?|system (info|stats|specs)|main[- ]?rig|how (hot|warm) is (my )?(gpu|cpu)|processor)\b/i.test(
    text
  );
}

function looksLikeDashboardQuestion(text) {
  return /\b(dashboard|spend|spent|cost|costs|dollar|dollars|budget|elevenlabs|eleven labs|chatgpt|chat gpt|openai tts|quota|credits?|tokens?|how much (did|have|am)|longest (stage|step)|slowest (stage|step)|which stage|stage (took|timing|latency)|turn (time|timing|latency)|latency|how long did|tts (spend|cost|usage))\b/i.test(
    text
  );
}

function looksLikeReminderQuestion(text) {
  return /\b(remind(er|ers| me)?|alarm)\b/i.test(text);
}

function looksLikeMemoryQuestion(text) {
  return /\b(remember( that| this| my| me)?|forget( that| this| my| me)?|what do you know about me|what.?s my name|who am i|my name is)\b/i.test(
    text
  );
}

function looksLikeNewsQuestion(text) {
  return /\b(news|headline|headlines|what.?s happening in the (news|world))\b/i.test(
    text
  );
}

function looksLikeCalendarQuestion(text) {
  return /\b(calendar|schedule|meeting|appointment|what.?s on (my )?(calendar|schedule)|book (a )?(meeting|call))\b/i.test(
    text
  );
}

function looksLikeSpotifyPlay(text) {
  const t = String(text || "").trim();
  // YouTube / trailer / video asks must not pull in Spotify.
  if (looksLikeYouTubePlay(t)) return false;
  if (/\byoutube\b/i.test(t) && !/\bspotify\b/i.test(t)) return false;
  if (
    /\b(trailer|teaser|music video|official video)\b/i.test(t) &&
    !/\bspotify\b/i.test(t)
  ) {
    return false;
  }
  return (
    /\bon\s+spotify\b/i.test(t) ||
    /\bspotify\b.{0,80}\b(play|put on|search)\b/i.test(t) ||
    /\b(open|launch)\b.{0,40}\bspotify\b.{0,40}\bplay\b/i.test(t) ||
    /\b(play|put on|queue)\b.{0,40}\b(song|track|tune|album)\b/i.test(t) ||
    /\b(play|put on)\s+.+\s+by\s+[a-z]/i.test(t) ||
    /\bput on\s+(?:some\s+)?[a-z0-9]/i.test(t) ||
    /\bplay\s+(it|that|this|them)\b/i.test(t) ||
    // "play Only Love in a Hurricane" / "play never gonna give you up"
    /\bplay\s+(?!dead\b|nice\b|fair\b|ball\b)(?:me\s+|some\s+|the\s+)?[a-z0-9].{1,80}$/i.test(
      t
    )
  );
}

/** Short replies that depend on prior turns. */
function looksLikeFollowUp(text) {
  const t = String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{Nd}\s']/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return false;
  if (
    /^(yes|yeah|yep|yup|no|nope|nah|ok|okay|sure|please|thanks|thank you|go ahead|do it|cancel|stop|again|same|more|louder|quieter)\b/.test(
      t
    )
  ) {
    return true;
  }
  if (
    /^(that|this|it|those|them|the (first|second|third|last|other|next)( one)?)\b/.test(
      t
    )
  ) {
    return true;
  }
  if (/\b(what about|how about|and for|and in|same (one|thing|song))\b/.test(t)) {
    return true;
  }
  if (/\b(play|open|remind|cancel)\s+(it|that|this|them)\b/.test(t)) {
    return true;
  }
  return false;
}

function lastAssistantAskedQuestion(history) {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i]?.role === "assistant") {
      return /\?\s*$/.test(String(history[i].content || ""));
    }
  }
  return false;
}

function needsToolRound(text, history = []) {
  // "play it" / "that one" follow-ups may need tools. A bare reply after Jarvis
  // asked a question must NOT force the slow tool path — that made the second
  // half of Q&A feel much slower than the first wake turn.
  const followNeedsTools =
    history.length > 0 && looksLikeFollowUp(text);
  return (
    looksLikeRobotOrAppAction(text) ||
    looksLikeWeatherQuestion(text) ||
    looksLikePcStatsQuestion(text) ||
    looksLikeDashboardQuestion(text) ||
    looksLikeReminderQuestion(text) ||
    looksLikeMemoryQuestion(text) ||
    looksLikeDeployPanel(text) ||
    looksLikeClosePanel(text) ||
    looksLikeNewsQuestion(text) ||
    looksLikeCalendarQuestion(text) ||
    looksLikeSpotifyPlay(text) ||
    looksLikeYouTubePlay(text) ||
    isCompoundVoiceRequest(text) ||
    followNeedsTools
  );
}

function dashboardFocusFromText(text) {
  const t = String(text || "");
  if (
    /\b(longest|slowest|stage|latency|how long|timing|timings)\b/i.test(t) &&
    !/\b(spend|cost|dollar|eleven|chatgpt|token|credit|quota)\b/i.test(t)
  ) {
    return "timing";
  }
  if (
    /\b(quota|characters? left|credits? left)\b/i.test(t) &&
    !/\b(spend|today|dollar)\b/i.test(t)
  ) {
    return "quota";
  }
  if (
    /\b(spend|spent|cost|dollar|elevenlabs|eleven labs|chatgpt|token|credit|openai tts)\b/i.test(
      t
    ) &&
    !/\b(ram|cpu|gpu|disk)\b/i.test(t)
  ) {
    return "spend";
  }
  if (looksLikePcStatsQuestion(t) && !looksLikeDashboardQuestion(t)) {
    return "pc";
  }
  return "all";
}

/** Drop prior weather Q&A so the model cannot parrot a stale temperature. */
function historyWithoutWeather(history) {
  const out = [];
  for (let i = 0; i < history.length; i++) {
    const msg = history[i];
    if (
      msg?.role === "user" &&
      looksLikeWeatherQuestion(String(msg.content || "")) &&
      history[i + 1]?.role === "assistant"
    ) {
      i += 1;
      continue;
    }
    out.push(msg);
  }
  return out;
}

/** Speakable Celsius for TTS / model (keeps the minus audible). */
function speakableCelsius(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return "unknown temperature";
  const abs = Math.abs(v);
  const num = Number.isInteger(abs)
    ? String(abs)
    : String(Math.round(abs * 10) / 10);
  if (v < 0) return `minus ${num} degrees Celsius`;
  if (v === 0) return `zero degrees Celsius`;
  return `${num} degrees Celsius`;
}

function formatLiveWeather(w) {
  if (!w?.ok) {
    return `Live weather lookup failed: ${w?.error || "unavailable"}.`;
  }
  return (
    `Live weather (authoritative, just fetched): ${w.place}. ` +
    `Speak temperature as: ${speakableCelsius(w.temperature_c)} ` +
    `(feels like ${speakableCelsius(w.feels_like_c)}). ` +
    `Signed values: temperature_c=${w.temperature_c}, feels_like_c=${w.feels_like_c}. ` +
    `Conditions: ${w.conditions}, wind ${w.wind_kmh} km/h, humidity ${w.humidity_pct}%. ` +
    `as_of ${w.as_of}. Answer from these numbers only. ` +
    `If below zero, say "minus" out loud — do not omit the sign.`
  );
}

function localClockBlock() {
  const now = new Date();
  const tz =
    env("TINY_ENGINEER_TIMEZONE", "") ||
    Intl.DateTimeFormat().resolvedOptions().timeZone ||
    "local";
  const nice = now.toLocaleString(undefined, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
  return `PC local clock now: ${nice} (timezone ${tz}).`;
}

function buildSystemPrompt() {
  return `${SYSTEM}\n\n${localClockBlock()}\n${formatProfileBlock()}\n${upcomingRemindersBlock()}\n${upcomingCalendarBlock()}`;
}

function loadHistory() {
  try {
    if (!fs.existsSync(HISTORY_FILE)) return [];
    const raw = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
    const updated = Date.parse(raw.updated || "");
    if (Number.isFinite(updated) && Date.now() - updated > HISTORY_TTL_MS) {
      clearHistory();
      return [];
    }
    return Array.isArray(raw.messages) ? raw.messages : [];
  } catch {
    return [];
  }
}

function saveHistory(messages) {
  const dir = path.dirname(HISTORY_FILE);
  fs.mkdirSync(dir, { recursive: true });
  const trimmed = messages.slice(-MAX_HISTORY);
  fs.writeFileSync(
    HISTORY_FILE,
    JSON.stringify({ messages: trimmed, updated: new Date().toISOString() }, null, 2),
    "utf8"
  );
}

function clearHistory() {
  if (fs.existsSync(HISTORY_FILE)) fs.unlinkSync(HISTORY_FILE);
}

function mimeForPath(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "image/jpeg";
}

/** Compress / downscale for vision upload. Returns { mime, buffer }. */
function prepareImage(imagePath) {
  if (!fs.existsSync(imagePath)) {
    throw new Error(`image not found: ${imagePath}`);
  }
  const stat = fs.statSync(imagePath);
  if (!stat.isFile() || stat.size === 0) {
    throw new Error(`image unreadable: ${imagePath}`);
  }

  const ffmpegBin = findFfmpeg();
  if (ffmpegBin) {
    const outPath = path.join(
      os.tmpdir(),
      `te-brain-eye-${process.pid}-${Date.now()}.jpg`
    );
    const result = spawnSync(
      ffmpegBin,
      [
        "-y",
        "-i",
        imagePath,
        "-vf",
        `scale='min(${MAX_IMAGE_EDGE},iw)':'-2'`,
        "-q:v",
        "5",
        outPath,
      ],
      { encoding: "utf8", windowsHide: true }
    );
    if (result.status === 0 && fs.existsSync(outPath)) {
      const buffer = fs.readFileSync(outPath);
      try {
        fs.unlinkSync(outPath);
      } catch {
        /* ignore */
      }
      if (buffer.length > 0) return { mime: "image/jpeg", buffer };
    }
  }

  if (stat.size > MAX_RAW_BYTES) {
    throw new Error(
      "image too large and ffmpeg compress failed. Install ffmpeg: winget install Gyan.FFmpeg"
    );
  }
  return { mime: mimeForPath(imagePath), buffer: fs.readFileSync(imagePath) };
}

function pushFrameToDashboard(imagePath, { sticky = false } = {}) {
  try {
    if (!imagePath || !fs.existsSync(imagePath)) return;
    const { mime, buffer } = prepareImage(imagePath);
    emitEyesFrameBackground({
      turnId: debugTurnId(),
      buffer,
      contentType: mime,
      sticky,
    });
  } catch {
    /* hub optional */
  }
}

function buildUserContent(userText, imagePath, { stickyFrame = false } = {}) {
  if (!imagePath) return userText;
  const { mime, buffer } = prepareImage(imagePath);
  // Webcam snaps time out on the dashboard; screenshots stay until the next action.
  emitEyesFrameBackground({
    turnId: debugTurnId(),
    buffer,
    contentType: mime,
    sticky: stickyFrame,
  });
  const b64 = buffer.toString("base64");
  const visionHint = stickyFrame
    ? "Desktop screenshot attached — answer their question about the screen; do not only caption it. When reading temperatures or signed numbers, look carefully for a leading minus or dash before the digits and say \"minus\" if present."
    : "Desk webcam photo attached as eyes. Answer their spoken question first; use the photo only as supporting context. If they asked for advice or what to do, give useful advice (you may briefly ground it in what you see). Only describe appearance when they asked what you see / what they are wearing / how many fingers / similar. If live weather numbers are in this turn, use those — do not try to OCR the temperature from the photo.";
  return [
    {
      type: "text",
      text: `${userText}\n\n${visionHint}`,
    },
    {
      type: "image_url",
      image_url: {
        url: `data:${mime};base64,${b64}`,
        // low is much faster and enough for fingers/shirt/desk objects.
        // Screenshots need a bit more detail for readable UI text.
        detail: stickyFrame ? "high" : "low",
      },
    },
  ];
}

function emptyUsage() {
  return { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
}

function addUsage(a, b) {
  const x = a || emptyUsage();
  const y = b || emptyUsage();
  return {
    prompt_tokens: (x.prompt_tokens || 0) + (y.prompt_tokens || 0),
    completion_tokens: (x.completion_tokens || 0) + (y.completion_tokens || 0),
    total_tokens: (x.total_tokens || 0) + (y.total_tokens || 0),
  };
}

/** Rough gpt-4o-mini list price; override via env if needed. */
function estimateOpenAiUsd(usage) {
  const inPerM = Number(env("OPENAI_INPUT_USD_PER_1M", "0.15")) || 0.15;
  const outPerM = Number(env("OPENAI_OUTPUT_USD_PER_1M", "0.60")) || 0.6;
  const prompt = Number(usage?.prompt_tokens || 0);
  const completion = Number(usage?.completion_tokens || 0);
  const usd = (prompt * inPerM + completion * outPerM) / 1e6;
  return Math.round(usd * 1e6) / 1e6;
}

async function openaiChat(messages, { useTools = true } = {}) {
  const key = apiKey();
  if (!key) {
    throw new Error(
      "OPENAI_API_KEY missing. Set it in the environment or %APPDATA%\\tiny-engineer\\env"
    );
  }
  const payload = {
    model: model(),
    messages,
    temperature: 0.5,
    max_tokens: 45,
  };
  if (useTools) {
    payload.tools = TOOLS;
    payload.tool_choice = "auto";
  }
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body?.error?.message || res.statusText || `HTTP ${res.status}`;
    throw new Error(`OpenAI error: ${msg}`);
  }
  return {
    message: body.choices?.[0]?.message || {},
    usage: body.usage || emptyUsage(),
  };
}

/**
 * Stream until one complete spoken sentence (or a short two-sentence clip).
 * Never lock on a raw char count mid-phrase — that cut answers like
 * "…quantum computers, which can".
 */
async function openaiChatFirstSentence(messages) {
  const key = apiKey();
  if (!key) {
    throw new Error(
      "OPENAI_API_KEY missing. Set it in the environment or %APPDATA%\\tiny-engineer\\env"
    );
  }
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: model(),
      messages,
      temperature: 0.5,
      // ~2 short spoken sentences; 40 left answers hanging mid-clause.
      max_tokens: 120,
      stream: true,
      stream_options: { include_usage: true },
    }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const msg = body?.error?.message || res.statusText || `HTTP ${res.status}`;
    throw new Error(`OpenAI error: ${msg}`);
  }
  const reader = res.body?.getReader();
  if (!reader) throw new Error("OpenAI stream unavailable");
  const dec = new TextDecoder();
  let buf = "";
  let content = "";
  let reply = "";
  let locked = false;
  let usage = emptyUsage();
  // Drain until [DONE] so stream_options.include_usage can land even after
  // we lock the first spoken sentence.
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const parts = buf.split("\n");
    buf = parts.pop() || "";
    for (const line of parts) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const data = trimmed.slice(5).trim();
      if (data === "[DONE]") {
        try {
          reader.cancel();
        } catch {
          /* ignore */
        }
        return { reply: (reply || content).trim(), usage };
      }
      try {
        const json = JSON.parse(data);
        if (json.usage) usage = addUsage(emptyUsage(), json.usage);
        const delta = json.choices?.[0]?.delta?.content;
        if (delta && !locked) content += delta;
      } catch {
        /* ignore partial */
      }
      if (!locked) {
        // Prefer one full sentence; allow a second if still short for speech.
        const one = content.match(/^(.+?[.!?])(?:\s|$)/);
        if (one && one[1].trim().length >= 8) {
          const rest = content.slice(one[1].length).trimStart();
          const two = rest.match(/^(.+?[.!?])(?:\s|$)/);
          if (
            two &&
            one[1].trim().length + 1 + two[1].trim().length <= 280
          ) {
            reply = `${one[1].trim()} ${two[1].trim()}`;
            locked = true;
          } else {
            reply = one[1].trim();
            locked = true;
          }
        }
      }
    }
  }
  return { reply: (reply || content).trim(), usage };
}

function appendHistory(userText, reply, imagePath) {
  const history = loadHistory();
  const historyUserText = imagePath
    ? `${userText} [saw webcam frame]`
    : userText;
  saveHistory([
    ...history,
    { role: "user", content: historyUserText },
    { role: "assistant", content: reply },
  ]);
}

/**
 * Run one brain tool by name. Shared by the ChatGPT loop and Gemini Live.
 * siblingTools: other tool names fired in the same model turn (open_app skips
 * a bare "Spotify"/"YouTube" open when the matching play_* tool also fired).
 * @returns {Promise<{result: object, acted: boolean, startedMedia: boolean}>}
 */
export async function runChatTool(name, args = {}, { userText = "", siblingTools = [] } = {}) {
  let result = { ok: false, error: "unknown tool" };
  let acted = false;
  let startedMedia = false;
  args = args && typeof args === "object" ? args : {};
  if (name === "robot_action" || name === "ring_bell") {
    const action = name === "robot_action" ? args.action : "ring_bell";
    if (action && COMMANDS[action]) {
      await executeVoiceCommand(action);
      acted = true;
      result = { ok: true, action };
    } else {
      result = { ok: false, error: `unknown action ${action}` };
    }
  } else if (name === "open_app") {
    const appName = String(args.name || "").trim();
    if (/^spotify$/i.test(appName) && siblingTools.includes("play_spotify")) {
      result = { ok: true, skipped: true, name: "Spotify" };
    } else if (/^youtube$/i.test(appName) && siblingTools.includes("play_youtube")) {
      result = { ok: true, skipped: true, name: "YouTube" };
    } else if (appName) {
      const opened = await openAppByName(appName);
      if (opened.ok) {
        acted = true;
        result = { ok: true, name: opened.label || appName };
      } else {
        result = { ok: false, error: opened.error || "app not found" };
      }
    } else {
      result = { ok: false, error: "missing name" };
    }
  } else if (name === "open_path") {
    result = await runOpenPath(args);
    if (result?.ok) acted = true;
  } else if (name === "show_diagram") {
    result = await runDiagram(args);
    if (result?.ok) acted = true;
  } else if (name === "make_3d_model") {
    result = await runModel3d(args);
    if (result?.ok) acted = true;
  } else if (name === "dashboard_camera") {
    const on = args.on !== false && args.on !== 0;
    const cam = await setDashboardCamera(on);
    if (cam.ok) {
      acted = true;
      result = { ok: true, on: cam.on ?? on };
    } else {
      result = { ok: false, error: cam.error || "camera failed" };
    }
  } else if (name === "play_spotify") {
    const query = String(args.query || "").trim();
    // Guard: trailer / YouTube asks must not land on Spotify.
    if (
      looksLikeYouTubePlay(userText) ||
      (/\b(trailer|teaser)\b/i.test(query) && !/\bspotify\b/i.test(userText))
    ) {
      result = await playYouTube({
        query: query || userText.replace(/\b(open|launch)\s+youtube\b/i, "").trim(),
      });
    } else {
      result = await playSpotify({ query });
    }
    if (result.ok) {
      acted = true;
      startedMedia = true;
    }
  } else if (name === "play_youtube") {
    result = await playYouTube({ query: String(args.query || "").trim() });
    if (result.ok) {
      acted = true;
      startedMedia = true;
    }
  } else if (name === "get_pc_stats") {
    result = await runPcStatsTool();
    if (result?.ok) acted = true;
  } else if (name === "get_top_processes") {
    result = await runTopProcessesTool(args);
    if (result?.ok) acted = true;
  } else if (name === "get_dashboard_stats") {
    result = await runDashboardStatsTool({ focus: String(args.focus || "all") });
    if (result?.ok) acted = true;
  } else if (name === "deploy_panel" || name === "close_panel") {
    result = await runPanelTool(name, args);
    if (result?.ok) acted = true;
  } else {
    result = await runWorldTool(name, args);
    if (result?.ok) acted = true;
  }
  return { result, acted, startedMedia };
}

async function chatCompletion(userText, imagePath = null, { stickyFrame = false } = {}) {
  const turnId = debugTurnId();
  const brainT0 = Date.now();
  if (turnId) {
    await emitDebugEvent({
      turnId,
      stage: "brain",
      status: "start",
      detail: {
        question: userText,
        vision: Boolean(imagePath),
      },
    });
    if (imagePath) {
      await emitDebugEvent({
        turnId,
        stage: "eyes_analyze",
        status: "start",
        detail: { image: path.basename(imagePath) },
      });
    }
  }

  const historyAll = loadHistory();
  const weatherAsk = looksLikeWeatherQuestion(userText);
  const pcAsk = looksLikePcStatsQuestion(userText);
  const history = weatherAsk ? historyWithoutWeather(historyAll) : historyAll;
  const userContent = buildUserContent(userText, imagePath, { stickyFrame });
  const messages = [
    { role: "system", content: buildSystemPrompt() },
    ...history,
  ];
  // Prefetch weather so Hey Jarvis cannot invent or reuse a stale °C from history.
  if (weatherAsk) {
    let liveWeather;
    try {
      liveWeather = await fetchWeather({});
    } catch (err) {
      liveWeather = { ok: false, error: String(err?.message || err) };
    }
    messages.push({
      role: "system",
      content: formatLiveWeather(liveWeather),
    });
  }
  // Prefetch dashboard / main-rig stats (same hub the debug UI uses).
  const dashAsk = looksLikeDashboardQuestion(userText) || pcAsk;
  if (dashAsk) {
    let liveDash;
    try {
      liveDash = await fetchDashboardStats({
        focus: dashboardFocusFromText(userText),
      });
    } catch (err) {
      liveDash = { ok: false, error: String(err?.message || err) };
    }
    messages.push({
      role: "system",
      content: formatDashboardStats(liveDash),
    });
  }
  // Prefetch top CPU/RAM processes for "what's slowing my PC".
  if (looksLikeSlowPcQuestion(userText)) {
    let liveTop;
    try {
      liveTop = await fetchTopProcesses({ limit: 5 });
    } catch (err) {
      liveTop = { ok: false, error: String(err?.message || err) };
    }
    messages.push({
      role: "system",
      content: formatTopProcesses(liveTop),
    });
  }
  messages.push({ role: "user", content: userContent });

  // Fast path: stream first sentence, no tools (most wake Q&A / vision turns).
  // Follow-ups, weather, robot, Spotify, etc. need the fuller tool-capable path.
  const isFollowUp =
    historyAll.length > 0 &&
    (looksLikeFollowUp(userText) || lastAssistantAskedQuestion(historyAll));
  const useTools = needsToolRound(userText, historyAll);
  if (!useTools) {
    const streamed = await openaiChatFirstSentence(messages);
    const reply = streamed.reply;
    if (!reply) throw new Error("OpenAI returned an empty reply");
    appendHistory(userText, reply, imagePath);
    if (turnId) {
      if (imagePath) {
        await emitDebugEvent({
          turnId,
          stage: "eyes_analyze",
          status: "end",
          detail: { image: path.basename(imagePath) },
        });
      }
      await emitDebugEvent({
        turnId,
        stage: "brain",
        status: "end",
        ms: Date.now() - brainT0,
        detail: {
          chatgpt: {
            model: model(),
            prompt_tokens: streamed.usage?.prompt_tokens || 0,
            completion_tokens: streamed.usage?.completion_tokens || 0,
            total_tokens: streamed.usage?.total_tokens || 0,
            usd: estimateOpenAiUsd(streamed.usage),
          },
        },
      });
      await emitDebugEvent({
        turnId,
        stage: "answer",
        status: "end",
        detail: { reply },
      });
    }
    return { reply, acted: false };
  }

  let acted = false;
  let startedMedia = false;
  let usage = emptyUsage();
  let { message, usage: firstUsage } = await openaiChat(messages, {
    useTools: true,
  });
  usage = addUsage(usage, firstUsage);
  // Up to two tool rounds so a second ask is not dropped if the model
  // only fired one tool on the first pass.
  for (let round = 0; round < 2; round++) {
    const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    if (toolCalls.length === 0) break;

    messages.push({
      role: "assistant",
      content: message.content || null,
      tool_calls: toolCalls,
    });
    for (const call of toolCalls) {
      const name = call?.function?.name || "";
      let result = { ok: false, error: "unknown tool" };
      const toolT0 = Date.now();
      if (turnId) {
        let argsPreview = {};
        try {
          argsPreview = JSON.parse(call.function?.arguments || "{}") || {};
        } catch {
          argsPreview = {};
        }
        await emitDebugEvent({
          turnId,
          stage: "tools",
          status: "start",
          detail: { tool: name, args: argsPreview },
        });
      }
      let callArgs = {};
      try {
        callArgs = JSON.parse(call.function?.arguments || "{}") || {};
      } catch {
        callArgs = {};
      }
      const ran = await runChatTool(name, callArgs, {
        userText,
        siblingTools: toolCalls.map((c) => c?.function?.name || ""),
      });
      result = ran.result;
      if (ran.acted) acted = true;
      if (ran.startedMedia) startedMedia = true;
      messages.push({
        role: "tool",
        tool_call_id: call.id,
        content: JSON.stringify(result),
      });
      if (turnId) {
        await emitDebugEvent({
          turnId,
          stage: "tools",
          status: result?.ok === false ? "error" : "end",
          ms: Date.now() - toolT0,
          detail: {
            tool: name,
            ok: Boolean(result?.ok),
            summary: result?.label || result?.error || result?.mode || null,
          },
        });
      }
    }
    const allowMoreTools =
      round === 0 &&
      (isCompoundVoiceRequest(userText) ||
        isFollowUp ||
        looksLikeMemoryQuestion(userText));
    const next = await openaiChat(messages, { useTools: allowMoreTools });
    message = next.message;
    usage = addUsage(usage, next.usage);
  }

  let reply = String(message.content || "").trim();
  if (!reply && acted) reply = "Done.";
  if (!reply) throw new Error("OpenAI returned an empty reply");

  appendHistory(userText, reply, imagePath);
  if (turnId) {
    if (imagePath) {
      await emitDebugEvent({
        turnId,
        stage: "eyes_analyze",
        status: "end",
        detail: { image: path.basename(imagePath) },
      });
    }
    await emitDebugEvent({
      turnId,
      stage: "brain",
      status: "end",
      ms: Date.now() - brainT0,
      detail: {
        chatgpt: {
          model: model(),
          prompt_tokens: usage.prompt_tokens || 0,
          completion_tokens: usage.completion_tokens || 0,
          total_tokens: usage.total_tokens || 0,
          usd: estimateOpenAiUsd(usage),
        },
      },
    });
    await emitDebugEvent({
      turnId,
      stage: "answer",
      status: "end",
      detail: { reply },
    });
  }
  return { reply, acted, startedMedia };
}

/** Expand signed °C / degree phrases so TTS says "minus" instead of dropping "-". */
function expandSignedTempsForSpeech(text) {
  let t = String(text || "").replace(/\u2212/g, "-");
  t = t.replace(
    /(?<![\d.])-(\d+(?:\.\d+)?)\s*°\s*C\b/gi,
    (_, n) => `minus ${n} degrees Celsius`
  );
  t = t.replace(
    /(?<![\d.])-(\d+(?:\.\d+)?)\s*degrees?\s*(?:celsius|centigrade|c)\b/gi,
    (_, n) => `minus ${n} degrees Celsius`
  );
  t = t.replace(
    /(?<![\d.])-(\d+(?:\.\d+)?)(?=\s*(?:°|degrees?\b))/gi,
    (_, n) => `minus ${n}`
  );
  return t;
}

function sanitizeForSpeech(text) {
  let t = text.replace(/```[\s\S]*?```/g, " ");
  t = t.replace(/`([^`]+)`/g, "$1");
  t = t.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
  t = t.replace(/[*_#~>|]+/g, " ");
  t = expandSignedTempsForSpeech(t);
  t = t.replace(/\s+/g, " ").trim();
  // Keep up to two short sentences for spoken Q&A (still desk-robot length).
  const one = t.match(/^(.+?[.!?])(?:\s|$)/);
  if (one && one[1].length >= 12) {
    const rest = t.slice(one[1].length).trimStart();
    const two = rest.match(/^(.+?[.!?])(?:\s|$)/);
    if (two && one[1].length + 1 + two[1].length <= 280) {
      t = `${one[1].trim()} ${two[1].trim()}`;
    } else {
      t = one[1].trim();
    }
  }
  if (t.length > 280) {
    const cut = t.slice(0, 280);
    const sp = cut.lastIndexOf(" ");
    t = (sp > 80 ? cut.slice(0, sp) : cut).replace(/[,:;.-]+\s*$/, "") + ".";
  }
  return t;
}

async function finishDeterministicReply(
  cleaned,
  reply,
  {
    speakReply = true,
    imagePath = null,
    tool = null,
    t0 = Date.now(),
    turnId = "",
  } = {}
) {
  const spoken = sanitizeForSpeech(reply);
  process.stdout.write(`robot: ${spoken}\n`);
  appendHistory(cleaned, spoken, imagePath);
  if (turnId) {
    if (tool) {
      await emitDebugEvent({
        turnId,
        stage: "tools",
        status: "end",
        ms: Date.now() - t0,
        detail: { tool, ok: true },
      });
    }
    await emitDebugEvent({
      turnId,
      stage: "brain",
      status: "end",
      ms: Date.now() - t0,
    });
    await emitDebugEvent({
      turnId,
      stage: "answer",
      status: "end",
      detail: { reply: spoken },
    });
  }
  if (speakReply) await speak(spoken);
  return spoken;
}

async function handleMessage(
  userText,
  { speakReply = true, imagePath = null } = {}
) {
  const cleaned = userText.trim();
  if (!cleaned) throw new Error("empty message");
  const turnId = debugTurnId();
  // Hard stop — end conversational session before tools / LLM.
  if (looksLikeHardStop(cleaned)) {
    markSessionStopped();
    const ack = hardStopAck(cleaned);
    process.stdout.write(`you: ${cleaned}\n`);
    if (turnId) {
      await emitDebugEvent({
        turnId,
        stage: "command",
        status: "end",
        detail: { transcript: cleaned, hard_stop: true },
      });
      await emitDebugEvent({
        turnId,
        stage: "answer",
        status: "end",
        detail: { reply: ack },
      });
    }
    // Direct TTS — do not arm a new follow-up session via speak().
    if (speakReply) await speakToRobot(ack, "talking");
    markSessionStopped();
    return ack;
  }
  // Drop opportunistic webcam frames on non-visual asks (saves capture wait + tokens).
  if (imagePath && !looksLikeVisionQuestion(cleaned)) {
    imagePath = null;
  }
  if (turnId) {
    await emitDebugEvent({
      turnId,
      stage: "command",
      status: "end",
      detail: { transcript: cleaned },
    });
  }

  process.stdout.write(
    `you: ${cleaned}${imagePath ? " [eyes]" : ""}\n`
  );

  const history = loadHistory();
  const pendingShot = getPendingScreenshot();
  const lastShot = getLastScreenshot();
  const shotForSave = pendingShot || lastShot;
  const lastShotAsk = (() => {
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i]?.role !== "assistant") continue;
      const c = String(history[i].content || "").toLowerCase();
      return /\bscreenshot\b/.test(c) && /\?/.test(c);
    }
    return false;
  })();

  // —— Save works after describe too (uses pending or last capture) ——
  if (looksLikeSaveScreenshot(cleaned) && shotForSave) {
    const t0 = Date.now();
    if (turnId) {
      await emitDebugEvent({
        turnId,
        stage: "brain",
        status: "start",
        detail: { deterministic: "screenshot_save" },
      });
      await emitDebugEvent({
        turnId,
        stage: "tools",
        status: "start",
        detail: { tool: "screenshot_save" },
      });
    }
    try {
      const dest = saveScreenshotToDesktop(shotForSave.path);
      clearPendingScreenshot();
      clearLastScreenshot();
      pushFrameToDashboard(dest, { sticky: true });
      const leaf = path.basename(dest);
      return finishDeterministicReply(
        cleaned,
        `Saved to your Desktop as ${leaf}.`,
        { speakReply, turnId, tool: "screenshot_save", t0 }
      );
    } catch (e) {
      const fail = sanitizeForSpeech(
        e?.message || "I could not save that screenshot."
      );
      if (turnId) {
        await emitDebugEvent({
          turnId,
          stage: "tools",
          status: "error",
          detail: { tool: "screenshot_save", error: fail },
        });
      }
      if (speakReply) await speak(fail);
      return fail;
    }
  }

  // —— Screenshot follow-up (describe / cancel) ——
  if (pendingShot) {
    if (looksLikeCancelScreenshot(cleaned)) {
      clearPendingScreenshot();
      clearLastScreenshot();
      return finishDeterministicReply(
        cleaned,
        "Okay, discarding the screenshot.",
        { speakReply, turnId, tool: "screenshot_cancel", t0: Date.now() }
      );
    }

    const otherIntent =
      matchVoiceCommand(cleaned) ||
      looksLikeTakeScreenshot(cleaned) ||
      looksLikeWeatherQuestion(cleaned) ||
      looksLikeSpotifyPlay(cleaned) ||
      looksLikeYouTubePlay(cleaned) ||
      looksLikeReminderQuestion(cleaned) ||
      looksLikeMemoryQuestion(cleaned) ||
      looksLikeDeployPanel(cleaned) ||
      looksLikeClosePanel(cleaned) ||
      looksLikeSlowPcQuestion(cleaned) ||
      looksLikeCalendarQuestion(cleaned) ||
      looksLikeNewsQuestion(cleaned) ||
      looksLikeRobotOrAppAction(cleaned);

    if (
      looksLikeDescribeScreenshot(cleaned) ||
      (lastShotAsk && !otherIntent)
    ) {
      const shotPath = pendingShot.path;
      // Keep pending + last so a later "save to desktop" still works.
      pushFrameToDashboard(shotPath, { sticky: true });
      const visionAsk = looksLikeDescribeScreenshot(cleaned)
        ? cleaned
        : `${cleaned}\n\n(Use the attached desktop screenshot I just captured.)`;
      const { reply: rawReply, acted } = await chatCompletion(
        visionAsk,
        shotPath,
        { stickyFrame: true }
      );
      const reply = sanitizeForSpeech(rawReply);
      process.stdout.write(
        `robot: ${reply}${acted ? " [action]" : ""}\n`
      );
      if (speakReply) await speak(reply);
      else await postAnim("talking");
      return reply;
    }

    // Unrelated turn — drop follow-up wait; keep last file for a later save.
    clearPendingScreenshot();
  }

  // —— Take screenshot, then wait for what to do with it ——
  if (looksLikeTakeScreenshot(cleaned)) {
    const t0 = Date.now();
    if (turnId) {
      await emitDebugEvent({
        turnId,
        stage: "brain",
        status: "start",
        detail: { deterministic: "screenshot_take" },
      });
      await emitDebugEvent({
        turnId,
        stage: "tools",
        status: "start",
        detail: { tool: "screenshot_take" },
      });
    }
    try {
      const shotPath = capturePrimaryScreenshot();
      setPendingScreenshot(shotPath);
      pushFrameToDashboard(shotPath, { sticky: true });
      return finishDeterministicReply(
        cleaned,
        "What would you like to do with the screenshot?",
        { speakReply, turnId, tool: "screenshot_take", t0, imagePath: shotPath }
      );
    } catch (e) {
      const fail = sanitizeForSpeech(
        e?.message || "I could not capture the screen."
      );
      process.stdout.write(`robot: ${fail}\n`);
      if (turnId) {
        await emitDebugEvent({
          turnId,
          stage: "tools",
          status: "error",
          detail: { tool: "screenshot_take", error: fail },
        });
        await emitDebugEvent({
          turnId,
          stage: "error",
          status: "error",
          detail: { error: fail },
        });
      }
      if (speakReply) await speak(fail);
      return fail;
    }
  }

  // Deterministic HUD panels — "deploy <app>" opens a WebView window (not OS app).
  {
    const pid = panelIdFromSpeech(cleaned);
    const lastAskDeploy = (() => {
      for (let i = history.length - 1; i >= 0; i--) {
        if (history[i]?.role === "assistant") {
          return /\bdeploy which\b/i.test(String(history[i].content || ""));
        }
      }
      return false;
    })();
    const wantsPanel =
      looksLikeDeployPanel(cleaned) ||
      looksLikeClosePanel(cleaned) ||
      (Boolean(pid) && lastAskDeploy);
    if (wantsPanel) {
      const panelT0 = Date.now();
      const closing = looksLikeClosePanel(cleaned);
      if (pid) {
        const result = closing
          ? await closePanelRemote(pid)
          : await deployPanelRemote({
              id: pid,
              url: pid === "chrome" ? httpsUrlFromSpeech(cleaned) : "",
            });
        const nice =
          result.title?.replace(/^Tiny Engineer ·\s*/i, "") || pid;
        const reply = sanitizeForSpeech(
          result.ok
            ? closing
              ? `Closing ${nice}.`
              : `Deploying ${nice}.`
            : result.error ||
                `I could not ${closing ? "close" : "deploy"} that panel.`
        );
        process.stdout.write(
          `robot: ${reply}${result.ok ? " [panel]" : " [panel-fail]"}\n`
        );
        appendHistory(cleaned, reply, imagePath);
        if (turnId) {
          await emitDebugEvent({
            turnId,
            stage: "tools",
            status: result.ok ? "end" : "error",
            ms: Date.now() - panelT0,
            detail: {
              tool: closing ? "close_panel" : "deploy_panel",
              ok: !!result.ok,
              id: pid,
            },
          });
          await emitDebugEvent({
            turnId,
            stage: "brain",
            status: "end",
            ms: Date.now() - panelT0,
          });
          await emitDebugEvent({
            turnId,
            stage: "answer",
            status: "end",
            detail: { reply },
          });
        }
        if (speakReply) await speak(reply);
        return reply;
      }
      // "Deploy" with no recognized app — ask, leave mic open for the name.
      if (!closing) {
        const reply = sanitizeForSpeech(
          `Deploy which one? ${panelCatalogSpeakList()}?`
        );
        process.stdout.write(`robot: ${reply} [panel-ask]\n`);
        appendHistory(cleaned, reply, imagePath);
        if (turnId) {
          await emitDebugEvent({
            turnId,
            stage: "answer",
            status: "end",
            detail: { reply, ask: "deploy_which" },
          });
        }
        if (speakReply) await speak(reply);
        return reply;
      }
    }
  }

  // Deterministic "what's slowing my PC" — sample top CPU/RAM processes.
  if (
    looksLikeSlowPcQuestion(cleaned) &&
    !lastAssistantAskedQuestion(history) &&
    !looksLikeFollowUp(cleaned)
  ) {
    const slowT0 = Date.now();
    const top = await fetchTopProcesses({ limit: 5 });
    // speakTopProcesses is already one sentence; only light-sanitize so we
    // do not chop offender names off after the first period.
    const reply = sanitizeForSpeech(`${speakTopProcesses(top)}.`);
    process.stdout.write(
      `robot: ${reply}${top.ok ? " [top-proc]" : " [top-proc-fail]"}\n`
    );
    appendHistory(cleaned, reply);
    if (turnId) {
      await emitDebugEvent({
        turnId,
        stage: "tools",
        status: top.ok ? "end" : "error",
        ms: Date.now() - slowT0,
        detail: {
          tool: "get_top_processes",
          ok: !!top.ok,
          top_cpu: (top.top_cpu || []).slice(0, 3),
        },
      });
      await emitDebugEvent({
        turnId,
        stage: "brain",
        status: "end",
        ms: Date.now() - slowT0,
      });
      await emitDebugEvent({
        turnId,
        stage: "answer",
        status: "end",
        detail: { reply },
      });
    }
    if (speakReply) await speak(reply);
    return reply;
  }

  // Deterministic durable memory — model often only stores one fact per turn.
  if (
    looksLikeMemoryQuestion(cleaned) &&
    !lastAssistantAskedQuestion(history) &&
    !looksLikeFollowUp(cleaned)
  ) {
    const memT0 = Date.now();
    if (/\bremember\b/i.test(cleaned)) {
      const ingested = ingestSpokenMemory(cleaned);
      if (ingested.ok) {
        const labels = ingested.applied
          .map((a) => a.label || a.name || a.text)
          .filter(Boolean);
        const reply = sanitizeForSpeech(
          labels.length
            ? `Got it — I will remember ${labels.join(", and ")}.`
            : "Got it, I will remember that."
        );
        process.stdout.write(`robot: ${reply} [memory]\n`);
        appendHistory(cleaned, reply, imagePath);
        if (turnId) {
          await emitDebugEvent({
            turnId,
            stage: "tools",
            status: "end",
            ms: Date.now() - memT0,
            detail: { tool: "remember", ok: true, count: ingested.applied.length },
          });
          await emitDebugEvent({
            turnId,
            stage: "brain",
            status: "end",
            ms: Date.now() - memT0,
          });
          await emitDebugEvent({
            turnId,
            stage: "answer",
            status: "end",
            detail: { reply },
          });
        }
        if (speakReply) await speak(reply);
        return reply;
      }
    }
    if (looksLikeMemoryRecall(cleaned)) {
      const reply = sanitizeForSpeech(spokenMemorySummary(cleaned));
      process.stdout.write(`robot: ${reply} [memory]\n`);
      appendHistory(cleaned, reply, imagePath);
      if (turnId) {
        await emitDebugEvent({
          turnId,
          stage: "tools",
          status: "end",
          ms: Date.now() - memT0,
          detail: { tool: "list_memory", ok: true },
        });
        await emitDebugEvent({
          turnId,
          stage: "brain",
          status: "end",
          ms: Date.now() - memT0,
        });
        await emitDebugEvent({
          turnId,
          stage: "answer",
          status: "end",
          detail: { reply },
        });
      }
      if (speakReply) await speak(reply);
      return reply;
    }
  }

  // Deterministic YouTube — the LLM often says "Playing…" without calling the tool.
  if (
    looksLikeYouTubePlay(cleaned) &&
    !lastAssistantAskedQuestion(history) &&
    !looksLikeFollowUp(cleaned)
  ) {
    const query = youtubeQueryFromText(cleaned) || cleaned;
    const ytT0 = Date.now();
    if (turnId) {
      await emitDebugEvent({
        turnId,
        stage: "brain",
        status: "start",
        detail: { deterministic: "play_youtube" },
      });
      await emitDebugEvent({
        turnId,
        stage: "tools",
        status: "start",
        detail: { tool: "play_youtube", args: { query } },
      });
    }
    const result = await playYouTube({ query });
    const reply = sanitizeForSpeech(
      result.ok
        ? result.hint || `Playing ${query} on YouTube.`
        : result.error || "I could not open that on YouTube."
    );
    process.stdout.write(
      `robot: ${reply}${result.ok ? " [youtube]" : " [youtube-fail]"}\n`
    );
    appendHistory(cleaned, reply, imagePath);
    if (turnId) {
      await emitDebugEvent({
        turnId,
        stage: "tools",
        status: result.ok ? "end" : "error",
        ms: Date.now() - ytT0,
        detail: {
          tool: "play_youtube",
          ok: !!result.ok,
          where: result.where || null,
          videoId: result.videoId || null,
        },
      });
      await emitDebugEvent({
        turnId,
        stage: "brain",
        status: "end",
        ms: Date.now() - ytT0,
      });
      await emitDebugEvent({
        turnId,
        stage: "answer",
        status: "end",
        detail: { reply },
      });
    }
    if (speakReply) await speak(reply);
    return reply;
  }

  // Deterministic voice commands (no LLM needed).
  // Deterministic single commands — skip when this looks like a follow-up
  // to a clarifying question still in history.
  const matched = matchVoiceCommand(cleaned);
  if (matched && !lastAssistantAskedQuestion(history) && !looksLikeFollowUp(cleaned)) {
    process.stdout.write(
      `cmd: ${matched.id}${matched.app ? ` (${matched.app})` : ""}\n`
    );
    const cmdT0 = Date.now();
    if (turnId) {
      await emitDebugEvent({
        turnId,
        stage: "brain",
        status: "start",
        detail: { deterministic: matched.id },
      });
      await emitDebugEvent({
        turnId,
        stage: "tools",
        status: "start",
        detail: {
          tool: matched.id,
          args: {
            app: matched.app || null,
            cameraOn:
              matched.cameraOn === undefined ? null : !!matched.cameraOn,
          },
        },
      });
    }
    try {
      let result = null;
      if (matched.id === "dashboard_camera") {
        const cam = await setDashboardCamera(matched.cameraOn !== false);
        if (!cam.ok) {
          throw new Error(cam.error || "could not control the camera");
        }
        result = cam;
      } else {
        result = await executeVoiceCommand(matched.id, {
          app: matched.app,
        });
      }
      let reply = matched.spoken;
      if (matched.id === "open_app" && result?.label) {
        reply = `Opening ${result.label}.`;
      }
      reply = sanitizeForSpeech(reply);
      process.stdout.write(`robot: ${reply}\n`);
      appendHistory(cleaned, reply, imagePath);
      if (turnId) {
        await emitDebugEvent({
          turnId,
          stage: "tools",
          status: "end",
          ms: Date.now() - cmdT0,
          detail: { tool: matched.id, ok: true },
        });
        await emitDebugEvent({
          turnId,
          stage: "brain",
          status: "end",
          ms: Date.now() - cmdT0,
        });
        await emitDebugEvent({
          turnId,
          stage: "answer",
          status: "end",
          detail: { reply },
        });
      }
      if (speakReply) await speak(reply);
      return reply;
    } catch (e) {
      const fail = sanitizeForSpeech(
        matched.id === "open_app"
          ? `I could not open ${matched.app || "that"}.`
          : matched.id === "dashboard_camera"
            ? "I could not control the camera."
            : e?.message || "That did not work."
      );
      process.stdout.write(`robot: ${fail}\n`);
      appendHistory(cleaned, fail, imagePath);
      if (turnId) {
        await emitDebugEvent({
          turnId,
          stage: "tools",
          status: "error",
          detail: { tool: matched.id, error: fail },
        });
        await emitDebugEvent({
          turnId,
          stage: "error",
          status: "error",
          detail: { error: fail },
        });
      }
      if (speakReply) await speak(fail);
      return fail;
    }
  }

  const { reply: rawReply, acted, startedMedia } = await chatCompletion(cleaned, imagePath);
  const reply = sanitizeForSpeech(rawReply);
  process.stdout.write(
    `robot: ${reply}${acted ? " [action]" : ""}\n`
  );

  if (speakReply) {
    await speak(reply);
  } else {
    await postAnim("talking");
  }
  // Room media is now playing: return to wake/music-dance instead of holding an
  // open follow-up mic pointed at the speakers.
  if (startedMedia && !/\?\s*$/.test(reply)) {
    markSessionStopped();
  }
  return reply;
}

function parseArgs(argv) {
  const flags = new Set();
  let imagePath = null;
  let turnId = null;
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--image") {
      const next = argv[++i];
      if (!next || next.startsWith("--")) {
        throw new Error("--image requires a file path");
      }
      imagePath = next;
      continue;
    }
    if (a === "--turn") {
      const next = argv[++i];
      if (!next || next.startsWith("--")) {
        throw new Error("--turn requires an id");
      }
      turnId = next;
      continue;
    }
    if (a.startsWith("--")) {
      flags.add(a);
      continue;
    }
    positional.push(a);
  }
  return { flags, imagePath, turnId, positional };
}

function usage() {
  console.log(`Tiny Engineer ChatGPT brain

  node chat.mjs "your message"
  node chat.mjs --image snap.jpg "What am I wearing?"
  node chat.mjs --stdin
  node chat.mjs --clear              # wipe short chat history only
  node chat.mjs --clear-memory       # wipe durable profile/facts
  node chat.mjs --text-only "message"   # print reply, still poses, skip TTS

Needs OPENAI_API_KEY in env or %APPDATA%\\tiny-engineer\\env
Optional: OPENAI_MODEL (default gpt-4o-mini)
Vision: --image path (JPEG/PNG); history stores text only
Durable memory: %APPDATA%\\tiny-engineer\\profile.json`);
}

export {
  handleMessage,
  clearHistory,
  clearMemory,
  apiKey,
  loadHistory,
  sanitizeForSpeech,
  chatCompletion,
  postAnim,
  speak,
  matchVoiceCommand,
  executeVoiceCommand,
  looksLikeVisionQuestion,
  appendHistory,
  buildSystemPrompt,
  TOOLS as CHAT_TOOLS,
};

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("-h") || args.includes("--help") || args.length === 0) {
    usage();
    process.exit(args.length === 0 ? 1 : 0);
  }
  if (args.includes("--clear")) {
    clearHistory();
    console.log("brain history cleared (durable memory kept)");
    return;
  }
  if (args.includes("--clear-memory") || args.includes("--forget-all")) {
    clearMemory();
    console.log("durable memory cleared");
    return;
  }

  const { flags, imagePath, turnId, positional } = parseArgs(args);
  const textOnly = flags.has("--text-only");
  if (turnId) process.env.TINY_ENGINEER_DEBUG_TURN = turnId;

  let message = positional.join(" ").trim();
  if (flags.has("--stdin")) {
    message = fs.readFileSync(0, "utf8").trim();
  }
  if (!message) {
    usage();
    process.exit(1);
  }

  try {
    await handleMessage(message, {
      speakReply: !textOnly,
      imagePath,
    });
    if (debugTurnId()) {
      await emitDebugEvent({
        turnId: debugTurnId(),
        stage: "done",
        status: "end",
      });
    }
  } catch (err) {
    if (debugTurnId()) {
      await emitDebugEvent({
        turnId: debugTurnId(),
        stage: "error",
        status: "error",
        detail: { error: String(err?.message || err) },
      });
    }
    throw err;
  }
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main().catch((err) => {
    console.error(String(err?.message || err));
    process.exit(1);
  });
}
