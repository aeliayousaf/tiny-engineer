/**
 * Voice / text robot commands for Tiny Engineer ChatGPT brain.
 * Uses POST /anim, /test/servo, /oled, and local WAV playback (fart/burp).
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLAY_WAV = path.join(__dirname, "..", "scripts", "play-wav.ps1");
const OPEN_APP = path.join(__dirname, "..", "scripts", "open-app.ps1");
const SOUNDS = path.join(__dirname, "..", "sounds");
const ENV_FILE = path.join(process.env.APPDATA || "", "tiny-engineer", "env");

const IDX = { HEAD: 0, NECK: 1, HAND_L: 2, HAND_R: 3, BODY: 4 };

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
  return readEnvFile()[name] || fallback;
}

function robotUrl() {
  return (env("TINY_ENGINEER_URL", "http://tiny-engineer.local") || "").replace(
    /\/$/,
    ""
  );
}

function robotHeaders() {
  const headers = { "Content-Type": "application/json" };
  const token = env("TINY_ENGINEER_TOKEN", "");
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function robotJson(method, pathName, body) {
  const res = await fetch(`${robotUrl()}${pathName}`, {
    method,
    headers: robotHeaders(),
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || res.statusText || `HTTP ${res.status}`);
  }
  return json;
}

async function postAnim(name) {
  try {
    return await robotJson(
      "POST",
      `/anim?name=${encodeURIComponent(name)}`,
      {}
    );
  } catch {
    return null;
  }
}

async function getAnimName() {
  try {
    const j = await robotJson("GET", "/anim");
    return j.animation || null;
  } catch {
    return null;
  }
}

let cachedRanges = null;
async function servoRanges() {
  if (cachedRanges) return cachedRanges;
  try {
    const j = await robotJson("GET", "/settings");
    const mins = j.servo_mins || [80, 80, 80, 80, 80];
    const maxs = j.servo_maxs || [100, 100, 100, 100, 100];
    cachedRanges = { mins, maxs };
  } catch {
    cachedRanges = {
      mins: [80, 80, 80, 80, 80],
      maxs: [100, 100, 100, 100, 100],
    };
  }
  return cachedRanges;
}

/** norm −1..1 → degrees within saved min/max */
async function angleFor(index, norm) {
  const { mins, maxs } = await servoRanges();
  const t = Math.max(-1, Math.min(1, norm));
  const u = (t + 1) / 2;
  return mins[index] + (maxs[index] - mins[index]) * u;
}

async function moveServo(index, norm) {
  const angle = Math.round(await angleFor(index, norm));
  await robotJson("POST", "/test/servo", { index, angle });
}

async function moveMany(moves) {
  await postAnim("none");
  await sleep(200);
  for (const [index, norm] of moves) {
    await moveServo(index, norm);
  }
}

async function holdThenCenter(moves, holdMs = 2200) {
  await moveMany(moves);
  await sleep(holdMs);
  await moveMany(moves.map(([i]) => [i, 0]));
}

async function postOled(body) {
  try {
    await robotJson("POST", "/oled", body);
  } catch {
    /* OLED optional */
  }
}

function playWav(fileName) {
  const wav = path.join(SOUNDS, fileName);
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(wav)) {
      reject(new Error(`missing sound ${fileName}`));
      return;
    }
    const ps = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        PLAY_WAV,
        wav,
        "none",
      ],
      { stdio: "ignore", windowsHide: true }
    );
    ps.on("error", reject);
    ps.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`play-wav exited ${code}`));
    });
  });
}

async function runRingBell() {
  const start = Date.now();
  let saw = false;
  while (Date.now() - start < 6000) {
    await postAnim("ring");
    await sleep(180);
    if ((await getAnimName()) === "ring") {
      saw = true;
      break;
    }
  }
  if (saw) {
    while (Date.now() - start < 12000) {
      if ((await getAnimName()) !== "ring") break;
      await sleep(120);
    }
    await sleep(250);
    return;
  }
  await robotJson("POST", "/test/audio/bell", {});
  await sleep(500);
}

/** @type {Record<string, { spoken: string, run: () => Promise<void> }>} */
export const COMMANDS = {
  ring_bell: {
    spoken: "Ding!",
    run: runRingBell,
  },
  raise_left_hand: {
    spoken: "Left hand up.",
    // Left: min = up
    run: () => holdThenCenter([[IDX.HAND_L, -1]]),
  },
  raise_right_hand: {
    spoken: "Right hand up.",
    // Right: max = up
    run: () => holdThenCenter([[IDX.HAND_R, 1]]),
  },
  wave: {
    spoken: "Hey!",
    // Right-hand wave (max = up), with a little neck lean toward the user.
    run: async () => {
      await postAnim("none");
      await sleep(150);
      await moveMany([
        [IDX.HAND_R, 1],
        [IDX.NECK, 0.25],
        [IDX.HEAD, 0.35],
      ]);
      for (let i = 0; i < 3; i++) {
        await moveServo(IDX.HAND_R, 0.45);
        await sleep(220);
        await moveServo(IDX.HAND_R, 1);
        await sleep(220);
      }
      await moveMany([
        [IDX.HAND_R, 0],
        [IDX.NECK, 0],
        [IDX.HEAD, 0],
      ]);
    },
  },
  raise_both_arms: {
    spoken: "Both arms up.",
    run: () => holdThenCenter([
      [IDX.HAND_L, -1],
      [IDX.HAND_R, 1],
    ]),
  },
  look_up: {
    spoken: "Looking up.",
    run: () => holdThenCenter([[IDX.HEAD, 1]]),
  },
  look_down: {
    spoken: "Looking down.",
    run: () => holdThenCenter([[IDX.HEAD, -1]]),
  },
  look_left: {
    spoken: "Looking left.",
    run: () => holdThenCenter([[IDX.NECK, 1]]),
  },
  look_right: {
    spoken: "Looking right.",
    run: () => holdThenCenter([[IDX.NECK, -1]]),
  },
  look_left_right: {
    spoken: "Looking side to side.",
    run: async () => {
      await moveMany([[IDX.NECK, 1]]);
      await sleep(700);
      await moveMany([[IDX.NECK, -1]]);
      await sleep(700);
      await moveMany([[IDX.NECK, 0]]);
    },
  },
  twist_left: {
    spoken: "Twisting left.",
    run: () => holdThenCenter([[IDX.BODY, 1]]),
  },
  twist_right: {
    spoken: "Twisting right.",
    run: () => holdThenCenter([[IDX.BODY, -1]]),
  },
  twist_left_right: {
    spoken: "Twisting side to side.",
    run: async () => {
      await moveMany([[IDX.BODY, 1]]);
      await sleep(700);
      await moveMany([[IDX.BODY, -1]]);
      await sleep(700);
      await moveMany([[IDX.BODY, 0]]);
    },
  },
  close_eyes: {
    spoken: "Closing my eyes.",
    run: async () => {
      await postOled({ mode: "text", line1: "  -   -", line2: "", ms: 2800 });
      await sleep(2800);
    },
  },
  blink: {
    spoken: "Blink.",
    run: async () => {
      await postOled({ mode: "text", line1: "  -   -", line2: "", ms: 180 });
      await sleep(220);
      await postOled({ mode: "eyes" });
    },
  },
  fart: {
    spoken: "Oops.",
    run: async () => {
      await postAnim("none");
      const which = Math.random() < 0.5 ? "fart.wav" : "fart2.wav";
      await playWav(which);
    },
  },
  burp: {
    spoken: "Pardon me.",
    run: async () => {
      await postAnim("none");
      await playWav("burp.wav");
    },
  },
  dance: {
    spoken: "Ta-da!",
    run: async () => {
      // Firmware dance: 16 beats at 120 BPM after a 0.6 s count-in.
      if (await postAnim("dance")) {
        await sleep(8600);
        await postAnim("none");
        return;
      }
      // Firmware without the dance animation answers 400: step through poses instead.
      await postAnim("none");
      await sleep(150);
      const steps = [
        [[IDX.BODY, 1], [IDX.HAND_L, -0.6], [IDX.HAND_R, 0.6]],
        [[IDX.BODY, -1], [IDX.HAND_L, 0.4], [IDX.HAND_R, -0.2], [IDX.HEAD, 0.5]],
        [[IDX.BODY, 0.8], [IDX.NECK, 0.8], [IDX.HAND_L, -1], [IDX.HAND_R, 1]],
        [[IDX.BODY, -0.8], [IDX.NECK, -0.8], [IDX.HEAD, -0.3]],
        [[IDX.BODY, 0], [IDX.NECK, 0], [IDX.HEAD, 0], [IDX.HAND_L, 0], [IDX.HAND_R, 0]],
      ];
      for (const step of steps) {
        await moveMany(step);
        await sleep(450);
      }
    },
  },
};

/**
 * Launch a Windows app by name (Start Menu / PATH / common nicknames).
 * @param {string} name
 * @returns {Promise<{ ok: boolean, label?: string, error?: string }>}
 */
export function openAppByName(name) {
  const app = String(name || "").trim();
  return new Promise((resolve) => {
    if (!app || app.length > 120) {
      resolve({ ok: false, error: "invalid app name" });
      return;
    }
    if (/[;&|<>`$(){}\[\]\n\r]/.test(app)) {
      resolve({ ok: false, error: "invalid app name" });
      return;
    }
    if (!fs.existsSync(OPEN_APP)) {
      resolve({ ok: false, error: "open-app.ps1 missing" });
      return;
    }
    const ps = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        OPEN_APP,
        app,
      ],
      { windowsHide: true }
    );
    let out = "";
    let err = "";
    ps.stdout.on("data", (d) => {
      out += String(d);
    });
    ps.stderr.on("data", (d) => {
      err += String(d);
    });
    ps.on("error", (e) => {
      resolve({ ok: false, error: e.message || "spawn failed" });
    });
    ps.on("close", (code) => {
      const line = out.trim().split(/\r?\n/).filter(Boolean).pop() || "";
      if (code === 0 && line.startsWith("opened:")) {
        resolve({ ok: true, label: line.slice("opened:".length).trim() || app });
        return;
      }
      resolve({
        ok: false,
        error: (err || line || `exit ${code}`).trim() || "app not found",
      });
    });
  });
}

/**
 * Several asks in one utterance ("open Spotify and play X", "remind me and
 * what's the weather"). Deterministic single-command match must not steal these.
 */
export function isCompoundVoiceRequest(text) {
  const t = String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{Nd}\s']/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return false;
  if (!/\b(and|then|also|plus)\b/.test(t) && !/,/.test(String(text || ""))) {
    return false;
  }
  const verbs = (
    t.match(
      /\b(open|launch|start|run|play|put on|queue|remind|set|cancel|tell|check|get|list|schedule|book|ring|wave|blink|dance)\b/g
    ) || []
  ).length;
  return verbs >= 2;
}

/**
 * Match turn/open/start camera → dashboard live preview (not a vision snap / not open_app).
 * @returns {{ on: boolean, spoken: string } | null}
 */
export function matchCameraRequest(text) {
  if (isCompoundVoiceRequest(text)) return null;
  const t = String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{Nd}\s']/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return null;
  // "web cam" / "web-cam" from STT
  const n = t.replace(/\bweb\s*cams?\b/g, "webcam");
  if (
    /\b(turn|switch|put)\s+(?:the\s+|my\s+)?(?:camera|webcam)\s+on\b/.test(n) ||
    /\b(turn|switch|put)\s+on\b.{0,24}\b(camera|webcam)\b/.test(n) ||
    /\b(camera|webcam)\s+on\b/.test(n) ||
    /\benable\b.{0,12}\b(camera|webcam)\b/.test(n) ||
    // "open/start/show my webcam" (common phrasing — was wrongly hitting open_app)
    /\b(open|start|show|launch|enable)\s+(?:up\s+)?(?:the\s+|my\s+|our\s+)?(?:camera|webcam)\b/.test(
      n
    ) ||
    /\b(open|start|show|launch)\s+(?:up\s+)?(?:the\s+|my\s+)?(?:live\s+)?(?:camera|webcam)\s*(?:preview|feed|stream)?\b/.test(
      n
    )
  ) {
    return { on: true, spoken: "Turning on the camera." };
  }
  if (
    /\b(turn|switch|put)\s+(?:the\s+|my\s+)?(?:camera|webcam)\s+off\b/.test(n) ||
    /\b(turn|switch|put)\s+off\b.{0,24}\b(camera|webcam)\b/.test(n) ||
    /\b(camera|webcam)\s+off\b/.test(n) ||
    /\bdisable\b.{0,12}\b(camera|webcam)\b/.test(n) ||
    /\b(close|stop|hide|kill)\s+(?:the\s+|my\s+|our\s+)?(?:camera|webcam)\b/.test(
      n
    )
  ) {
    return { on: false, spoken: "Turning off the camera." };
  }
  return null;
}

/**
 * Match "open/launch/start &lt;app&gt;" (any installed program by name).
 * Skips eye phrases ("open your eyes").
 * @returns {{ app: string, spoken: string } | null}
 */
export function matchOpenAppRequest(text) {
  if (isCompoundVoiceRequest(text)) return null;
  const t = String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{Nd}\s']/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return null;
  if (/\b(open|close)\b.{0,12}\beyes\b/.test(t)) return null;
  // Dashboard live preview — never treat as an installed program.
  if (/\b(cameras?|webcams?|web\s*cams?)\b/.test(t)) return null;

  const m = t.match(
    /^(?:hey(?:\s+boss)?[, ]+)?(?:please\s+)?(?:can you\s+|could you\s+)?(?:open|launch|start|run)\s+(?:up\s+)?(?:the\s+|my\s+|an?\s+)?(.+?)(?:\s+please|\s+for me)?$/
  );
  if (!m) return null;
  let app = String(m[1] || "")
    .replace(/\b(app|application|program|browser|please)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!app || app.length < 2) return null;
  // Avoid stealing pure robot motion lines or "open Spotify and play …".
  if (
    /^(left|right|both)\b/.test(app) ||
    /^(your|my)\b/.test(app) ||
    app === "eyes" ||
    /^(cameras?|webcams?|web\s*cams?)$/.test(app) ||
    /\b(and|play|remind|weather|news|calendar)\b/.test(app)
  ) {
    return null;
  }
  const pretty = app.replace(/\b\w/g, (c) => c.toUpperCase());
  return { app, spoken: `Opening ${pretty}.` };
}

/**
 * Match a spoken/typed line to a command id.
 * @returns {{ id: string, spoken: string, app?: string } | null}
 */
export function matchVoiceCommand(text) {
  // Multi-ask lines go to the LLM so every tool can run.
  if (isCompoundVoiceRequest(text)) return null;

  const camReq = matchCameraRequest(text);
  if (camReq) {
    return {
      id: "dashboard_camera",
      spoken: camReq.spoken,
      cameraOn: camReq.on,
    };
  }

  const openReq = matchOpenAppRequest(text);
  if (openReq) {
    return { id: "open_app", spoken: openReq.spoken, app: openReq.app };
  }

  const t = String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{Nd}\s']/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return null;

  const rules = [
    [/\bring(\s+the)?\s+bell\b|\bding\b.*\bbell\b|\bbell\b.*\bring\b/, "ring_bell"],
    [
      /^(hi|hello|hey|howdy|yo|sup|greetings)\b|\b(hi|hello|hey|howdy)\s+(there|boss|friend|buddy)\b|\bgood\s+(morning|afternoon|evening)\b|\bwhat'?s\s+up\b|\bwave\b/,
      "wave",
    ],
    [/\b(fart|toot|pass gas|cut the cheese)\b/, "fart"],
    [/\b(burp|belch)\b/, "burp"],
    [/\bdance\b|\bboogie\b|\bshake (it|your body)\b/, "dance"],
    [/\bblink\b/, "blink"],
    [/\bclose (your |my )?eyes\b|\bshut (your |my )?eyes\b/, "close_eyes"],
    [
      /\b(lift|raise)\b.*\b(both|two)\b.*\b(arm|hand)/,
      "raise_both_arms",
    ],
    [/\b(both|two)\b.*\b(arm|hand).*\b(up|lift|raise)/, "raise_both_arms"],
    [/\b(lift|raise)\b.*\bleft\b.*\b(hand|arm)/, "raise_left_hand"],
    [/\bleft\b.*\b(hand|arm).*\b(up|lift|raise)/, "raise_left_hand"],
    [/\b(lift|raise)\b.*\bright\b.*\b(hand|arm)/, "raise_right_hand"],
    [/\bright\b.*\b(hand|arm).*\b(up|lift|raise)/, "raise_right_hand"],
    [/\blook\b.*\bleft\b.*\bright\b|\blook\b.*\bside to side\b/, "look_left_right"],
    [/\blook\b.*\bup\b|\blook\b.*\bat the (ceiling|sky)\b/, "look_up"],
    [/\blook\b.*\bdown\b|\blook\b.*\bat the (floor|desk|ground)\b/, "look_down"],
    [/\blook\b.*\bleft\b/, "look_left"],
    [/\blook\b.*\bright\b/, "look_right"],
    [
      /\b(twist|turn)\b.*\b(body|torso)\b.*\bleft\b.*\bright\b|\btwist\b.*\bside to side\b/,
      "twist_left_right",
    ],
    [/\b(twist|turn)\b.*\b(body|torso)?\s*left\b/, "twist_left"],
    [/\b(twist|turn)\b.*\b(body|torso)?\s*right\b/, "twist_right"],
  ];

  for (const [re, id] of rules) {
    if (re.test(t) && COMMANDS[id]) {
      return { id, spoken: COMMANDS[id].spoken };
    }
  }
  return null;
}

export async function executeVoiceCommand(id, opts = {}) {
  if (id === "open_app") {
    const app = opts.app || opts.name || "";
    const result = await openAppByName(app);
    if (!result.ok) {
      throw new Error(result.error || "could not open app");
    }
    return result;
  }
  const cmd = COMMANDS[id];
  if (!cmd) throw new Error(`unknown command ${id}`);
  await cmd.run();
  return { ok: true };
}

export const COMMAND_IDS = Object.keys(COMMANDS);
