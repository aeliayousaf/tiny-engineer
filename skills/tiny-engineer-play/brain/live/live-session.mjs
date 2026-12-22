#!/usr/bin/env node
/**
 * Gemini Live voice session for Jarvis (speech-to-speech on the robot speaker).
 *
 * Usage:
 *   node live-session.mjs [--wav <wake-utterance.wav>] [--idle-ms 45000]
 *
 * - Mic: scripts/live-mic.py (16 kHz mono PCM on stdout) -> realtimeInput.
 * - Speaker: model audio (24 kHz PCM) is resampled to 22050 Hz and streamed into
 *   one chunked POST /play/talking per model turn. With a TTS live speaker
 *   (ElevenLabs / Fish / OpenAI) Gemini's audio is dropped and its transcript is
 *   voiced sentence by sentence into the same stream.
 * - Tools: the ChatGPT brain's tools plus screen overlay, PC actions, end_session.
 * - Ends on a hard-stop phrase ("stand down"…), ~45 s idle, or
 *   %TEMP%\te-live-stop (global-ptt writes it on F8).
 *
 * Exit codes: 0 normal end, 3 could not connect (caller may fall back to classic).
 *
 * Env (%APPDATA%\tiny-engineer\env): GEMINI_API_KEY, GEMINI_LIVE_MODEL,
 * GEMINI_LIVE_VOICE, LIVE_BARGE_RMS (0..1, default 0.10), LIVE_SILENCE_MS (700).
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { appendHistory, buildSystemPrompt } from "../chat.mjs";
import { postPlayChunked, writePlayRef, endPlayRef, synthesizeRobotWav } from "../speak.mjs";
import { SerialPlayStream, audioTransport, serialAudioWanted } from "../serial/robot-serial.mjs";
import {
  looksLikeHardStop,
  endSession,
  markSessionStopped,
} from "../conversation-session.mjs";
import { emitDebugEvent, emitVoiceLink } from "../debug-emit.mjs";
import { getLiveSpeaker, getLiveVoice } from "../voice-mode.mjs";
import { liveFunctionDeclarations, runLiveTool } from "./live-tools.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = path.join(__dirname, "..", "..", "scripts");
const LIVE_MIC_PY = path.join(SCRIPTS, "live-mic.py");
const ENV_FILE = path.join(process.env.APPDATA || "", "tiny-engineer", "env");
const STOP_FLAG = path.join(os.tmpdir(), "te-live-stop");
const HUB = (process.env.TINY_ENGINEER_DEBUG_URL || "http://127.0.0.1:8766").replace(/\/$/, "");
const WS_BASE =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
const DEFAULT_MODEL = "gemini-2.5-flash-native-audio-preview-09-2025";
const IN_RATE = 16000;
const MODEL_RATE = 24000;
const PLAY_RATE = 22050;
const CONNECT_TIMEOUT_MS = 12000;

const LIVE_ADDENDUM = `
You are in live voice mode: you hear the user directly and your voice plays on the robot's speaker.
Keep every spoken reply short — one sentence, two at most. Never read out URLs, code or long lists.
Use the tools exactly like in text mode. For anything on the user's screen, call look_at_screen first, then point_at / draw / click using pixel coordinates in that screenshot. The user has several monitors; their main one is the 5120x1440 ultrawide (Windows primary) and it is the default. When they name another ("left monitor", "screen 3", "the top one"), pass it as monitor; for "this screen" / "where my mouse is" pass "mouse"; otherwise leave it empty to get the main ultrawide. Say in a few words which monitor you looked at. point_at and draw only mark things already on screen; to explain something with a diagram (how code works, a process, a decision), call show_diagram instead — no screenshot or coordinates needed.
To 3D model or design a printable object, say "On it." and call make_3d_model (action edit to change the last model). It takes up to half a minute; then say its name and size in one sentence.
If a tool result has "say", tell the user that. If a result has needs_confirmation, ask exactly the "ask" question and wait for their answer; only after they say yes, call the same tool again with confirmed=true.
When the user says stand down, goodbye, that's all, stop listening or go to sleep, say "Okay." and call end_session.`;

function readEnvFile() {
  const map = {};
  try {
    for (const line of fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) map[m[1]] = m[2].trim().replace(/^["']|["']$/g, "");
    }
  } catch {
    /* ignore */
  }
  return map;
}
const FILE_ENV = readEnvFile();
function env(name, fallback = "") {
  return process.env[name] || FILE_ENV[name] || fallback;
}

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function log(msg) {
  process.stderr.write(`${new Date().toISOString().slice(11, 23)} live: ${msg}\n`);
}

async function setLiveStatus(state, detail = {}) {
  try {
    await fetch(`${HUB}/live-status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ state, ...detail }),
      signal: AbortSignal.timeout(600),
    });
  } catch {
    /* hub down is fine */
  }
}

function findPython() {
  if (process.env.TE_PYTHON && fs.existsSync(process.env.TE_PYTHON)) return process.env.TE_PYTHON;
  for (const p of (process.env.PATH || "").split(path.delimiter)) {
    const exe = path.join(p, "python.exe");
    if (p && fs.existsSync(exe) && !/WindowsApps/i.test(p)) return exe;
  }
  return "python";
}

function pcmRms(buf) {
  const n = Math.floor(buf.length / 2);
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const s = buf.readInt16LE(i * 2) / 32768;
    sum += s * s;
  }
  return Math.sqrt(sum / n);
}

/** Parse a 16-bit PCM WAV buffer; returns {pcm: Buffer, rate}. */
function wavPcm(b) {
  let off = 12;
  let rate = IN_RATE;
  let channels = 1;
  while (off + 8 <= b.length) {
    const id = b.toString("ascii", off, off + 4);
    const size = b.readUInt32LE(off + 4);
    if (id === "fmt ") {
      channels = b.readUInt16LE(off + 10) || 1;
      rate = b.readUInt32LE(off + 12) || rate;
    } else if (id === "data") {
      let pcm = b.subarray(off + 8, Math.min(b.length, off + 8 + size));
      if (channels > 1) {
        const mono = Buffer.alloc(Math.floor(pcm.length / (2 * channels)) * 2);
        for (let i = 0; i < mono.length / 2; i++) {
          mono.writeInt16LE(pcm.readInt16LE(i * 2 * channels), i * 2);
        }
        pcm = mono;
      }
      return { pcm, rate };
    }
    off += 8 + size + (size % 2);
  }
  return { pcm: Buffer.alloc(0), rate };
}

/** Streaming linear resampler for 16-bit mono PCM. */
class Resampler {
  constructor(inRate, outRate) {
    this.step = inRate / outRate;
    this.pos = 0;
    this.prev = 0;
  }
  process(buf) {
    const n = Math.floor(buf.length / 2);
    if (!n) return Buffer.alloc(0);
    const src = (j) => (j === 0 ? this.prev : buf.readInt16LE((j - 1) * 2));
    const out = [];
    let pos = this.pos;
    while (pos < n) {
      const i = Math.floor(pos);
      const f = pos - i;
      const a = src(i);
      const b = src(i + 1);
      out.push(a + (b - a) * f);
      pos += this.step;
    }
    this.pos = pos - n;
    this.prev = buf.readInt16LE((n - 1) * 2);
    const o = Buffer.alloc(out.length * 2);
    for (let k = 0; k < out.length; k++) {
      o.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(out[k]))), k * 2);
    }
    return o;
  }
}

/**
 * Speaker shaping like speak.mjs: 2-pole high-pass (the micro speaker rattles
 * on bass) and a soft peak limit.
 */
class SpeakerFilter {
  constructor(rate) {
    let hz = Number(env("SPEAK_HPF_HZ", "280"));
    if (!Number.isFinite(hz) || hz < 0) hz = 280;
    let limit = Number(env("SPEAK_PEAK_LIMIT", "0.5"));
    if (!Number.isFinite(limit) || limit <= 0 || limit > 1) limit = 0.5;
    this.limit = limit;
    this.on = hz > 0;
    const w0 = (2 * Math.PI * hz) / rate;
    const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
    const cos = Math.cos(w0);
    const a0 = 1 + alpha;
    this.b0 = (1 + cos) / 2 / a0;
    this.b1 = -(1 + cos) / a0;
    this.b2 = (1 + cos) / 2 / a0;
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
  }
  process(buf) {
    const n = Math.floor(buf.length / 2);
    const o = Buffer.alloc(n * 2);
    for (let i = 0; i < n; i++) {
      let x = buf.readInt16LE(i * 2) / 32768;
      if (this.on) {
        const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
        this.x2 = this.x1;
        this.x1 = x;
        this.y2 = this.y1;
        this.y1 = y;
        x = y;
      }
      if (this.limit < 1) x = this.limit * Math.tanh(x / this.limit);
      o.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x * 32767))), i * 2);
    }
    return o;
  }
}

function wavHeader(rate, dataBytes) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0, "ascii");
  h.writeUInt32LE(dataBytes === 0xffffffff ? 0xffffffff : 36 + dataBytes, 4);
  h.write("WAVE", 8, "ascii");
  h.write("fmt ", 12, "ascii");
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36, "ascii");
  h.writeUInt32LE(dataBytes === 0xffffffff ? 0xffffffff - 36 : dataBytes, 40);
  return h;
}

/** Tools that look like research: robot plays the reading pose while they run. */
const READING_TOOLS = new Set([
  "look_at_screen",
  "get_news",
  "get_weather",
  "list_calendar",
  "list_reminders",
  "get_dashboard_stats",
  "get_pc_stats",
  "get_top_processes",
  "list_memory",
  "deploy_panel",
  "show_diagram",
]);
/**
 * Firmware holds any animation at least MIN_ANIMATION_HOLD_MS = 1000ms
 * (controller.cpp). Clearing earlier queues `none` as pending, and /play/talking
 * wipes that pending clear while saving previous_ = typing/reading
 * (play_handlers.cpp:132) — which made typing resume after speech. Waiting
 * past 1000ms lets `none` apply immediately as soon as the tool finishes.
 */
const WORK_POSE_MIN_MS = 1080;

async function postRobotAnim(name) {
  const base = env("TINY_ENGINEER_URL", "http://tiny-engineer.local").replace(/\/$/, "");
  const headers = { "Content-Type": "application/json" };
  const token = env("TINY_ENGINEER_TOKEN", "");
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const res = await fetch(`${base}/anim?name=${encodeURIComponent(name)}`, {
      method: "POST",
      headers,
      body: "{}",
      signal: AbortSignal.timeout(4000),
    });
    const body = await res.json().catch(() => ({}));
    return { ok: res.ok, animation: body?.animation || null };
  } catch {
    return { ok: false, animation: null };
  }
}

function robotPlay() {
  const base = env("TINY_ENGINEER_URL", "http://tiny-engineer.local").replace(/\/$/, "");
  const headers = { "Content-Type": "audio/wav" };
  const token = env("TINY_ENGINEER_TOKEN", "");
  if (token) headers.Authorization = `Bearer ${token}`;
  return { url: `${base}/play/talking`, headers };
}

/**
 * One model turn of audio -> one streamed /play request. If the robot rejects
 * the open-ended stream, the rest of the session posts one clip per turn.
 */
class RobotStream {
  static clipMode = env("LIVE_PLAY_MODE", "stream").toLowerCase() === "clip";

  /**
   * @param {(how: string, ms: number) => void} onDone
   * @param {{inRate?: number, shaped?: boolean}} [opts] shaped=false for PCM
   *   that speak.mjs already filtered (TTS clips).
   */
  constructor(onDone, { inRate = MODEL_RATE, shaped = true } = {}) {
    this.onDone = onDone;
    this.id = `live-${Date.now().toString(36)}-${process.pid}`;
    this.resampler = inRate === PLAY_RATE ? null : new Resampler(inRate, PLAY_RATE);
    this.filter = shaped ? new SpeakerFilter(PLAY_RATE) : null;
    this.pcm = [];
    this.req = null;
    this.failed = false;
    this.closed = false;
    // USB cable first (no Wi-Fi jitter); Wi-Fi stream when the port is unavailable.
    this.useSerial = serialAudioWanted();
    this.serial = null;
    this.serialOpening = null;
    this.serialPending = [];
    this.t0 = Date.now();
    this.done = new Promise((r) => (this.resolveDone = r));
    writePlayRef({
      id: this.id,
      wav: null,
      sendAt: Date.now(),
      leadInMs: 0,
      durationMs: 10 * 60 * 1000,
      text: "",
      pid: process.pid,
      source: "jarvis-live",
      playing: true,
    });
  }

  open(reason = "Wi-Fi only is selected") {
    emitVoiceLink("wifi", { reason, source: "live" });
    const { url, headers } = robotPlay();
    const u = new URL(url);
    const lib = u.protocol === "https:" ? https : http;
    this.req = lib.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (u.protocol === "https:" ? 443 : 80),
      path: u.pathname,
      method: "POST",
      headers: { ...headers, "Transfer-Encoding": "chunked" },
      timeout: 120000,
    });
    this.req.on("response", (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => {
        const ok = res.statusCode >= 200 && res.statusCode < 300;
        if (!ok && !this.closed) {
          log(`robot rejected stream (${res.statusCode} ${body.slice(0, 80)}); using clip mode`);
          this.streamFailed();
          return;
        }
        this.settle(ok ? "played" : "error");
      });
    });
    this.req.on("error", (err) => {
      if (this.closed) return this.settle("aborted");
      log(`robot stream error: ${err?.message || err}; using clip mode`);
      this.streamFailed();
    });
    this.req.on("timeout", () => this.req?.destroy());
    this.req.write(wavHeader(PLAY_RATE, 0xffffffff));
  }

  push(pcm) {
    if (this.closed || this.ending || this.usbOnlyFailed) return;
    let out = pcm;
    if (this.resampler) out = this.resampler.process(out);
    if (this.filter) out = this.filter.process(out);
    this.pcm.push(out);
    if (this.useSerial) {
      this.serialPush(out);
      return;
    }
    if (!this.req && !this.failed && !RobotStream.clipMode) this.open();
    if (this.req && !this.failed) this.req.write(out);
  }

  serialPush(out) {
    if (this.serial) {
      this.serial.write(out);
      return;
    }
    this.serialPending.push(out);
    if (this.serialOpening) return;
    this.serialOpening = SerialPlayStream.open({ name: "talking" }).then(
      (s) => {
        if (this.closed) {
          s.abort();
          return;
        }
        this.serial = s;
        emitVoiceLink("usb", { source: "live" });
        s.write(wavHeader(PLAY_RATE, 0xffffffff));
        for (const b of this.serialPending) s.write(b);
        this.serialPending = [];
      },
      (err) => {
        if (audioTransport() === "serial") {
          log(`USB audio unavailable (${err?.message || err}); USB only is selected, so not using Wi-Fi`);
          this.usbOnlyFailed = true;
          this.serialPending = [];
          return;
        }
        log(`USB audio unavailable (${err?.message || err}); using Wi-Fi`);
        this.useSerial = false;
        const pending = this.serialPending;
        this.serialPending = [];
        if (this.closed || RobotStream.clipMode) return;
        this.open(String(err?.message || err));
        for (const b of pending) this.req?.write(b);
      }
    );
  }

  streamFailed() {
    if (this.failed) return;
    RobotStream.clipMode = true;
    this.failed = true;
    this.req = null;
    if (this.ending) this.postClip();
  }

  /** Model turn finished: let the robot drain, then resolve. */
  async finish() {
    if (this.closed || this.ending) return this.done;
    this.ending = true;
    if (this.serialOpening) await this.serialOpening;
    if (this.usbOnlyFailed) {
      this.settle("error");
      return this.done;
    }
    if (this.serial) {
      this.serial.end().then(
        () => this.settle("played"),
        (err) => {
          log(`USB audio error: ${err?.message || err}`);
          this.settle("error");
        }
      );
      return this.done;
    }
    if (this.req && !this.failed) {
      this.req.end();
    } else {
      await this.postClip();
    }
    return this.done;
  }

  /** Clip fallback: one complete WAV per model turn (retries while the robot is busy). */
  async postClip() {
    const data = Buffer.concat(this.pcm);
    if (data.length) {
      const { url, headers } = robotPlay();
      const clip = Buffer.concat([wavHeader(PLAY_RATE, data.length), data]);
      try {
        for (let attempt = 0; attempt < 12 && !this.closed; attempt++) {
          const r = await postPlayChunked(url, headers, clip);
          if (r.status >= 200 && r.status < 300) break;
          if (r.status !== 503) {
            log(`robot /play HTTP ${r.status}`);
            break;
          }
          await new Promise((res) => setTimeout(res, 200 + attempt * 120));
        }
      } catch (err) {
        log(`robot clip error: ${err?.message || err}`);
      }
    }
    this.settle("played");
    return this.done;
  }

  /** Barge-in / hard stop: drop the connection so the speaker stops now. */
  abort() {
    if (this.closed) return;
    this.closed = true;
    this.serial?.abort();
    try {
      this.req?.destroy();
    } catch {
      /* ignore */
    }
    this.settle("aborted");
  }

  settle(how) {
    if (this.settled) return;
    this.settled = true;
    this.closed = true;
    endPlayRef(this.id, how === "aborted");
    const ms = Date.now() - this.t0;
    this.onDone?.(how, ms);
    this.resolveDone(how);
  }
}

/**
 * One model turn voiced by a classic TTS provider: Gemini's transcript is cut
 * into sentences, each synthesized as soon as it is complete (in parallel) and
 * pushed into one RobotStream in order.
 */
class TtsTurn {
  constructor(session, onDone) {
    this.session = session;
    this.provider = session.speaker;
    this.stream = new RobotStream(onDone, { inRate: PLAY_RATE, shaped: false });
    this.text = "";
    this.chain = Promise.resolve();
    this.cancelled = false;
    this.finishing = null;
  }

  get done() {
    return this.stream.done;
  }

  /** Gemini audio is not played in TTS mode. */
  push() {}

  addText(t) {
    if (this.cancelled || this.finishing) return;
    this.text += t;
    for (;;) {
      // Cut after sentence punctuation + space; merge very short sentences.
      const re = /[.!?…]+["')\]]?\s+/g;
      let cut = -1;
      let m;
      while ((m = re.exec(this.text))) {
        if (m.index + m[0].length >= 20) {
          cut = m.index + m[0].length;
          break;
        }
      }
      if (cut < 0) return;
      this.say(this.text.slice(0, cut));
      this.text = this.text.slice(cut);
    }
  }

  say(raw) {
    const sentence = raw.trim();
    if (!sentence || this.cancelled) return;
    const pcm = this.session.synth(sentence, this.provider);
    this.chain = this.chain.then(async () => {
      const buf = await pcm;
      if (buf && !this.cancelled) this.stream.push(buf);
    });
  }

  /** Speak whatever text is left (Gemini finished generating). */
  flush() {
    if (this.cancelled || this.finishing) return;
    this.say(this.text);
    this.text = "";
  }

  finish() {
    if (!this.finishing) {
      this.say(this.text);
      this.text = "";
      this.finishing = this.chain.then(() => (this.cancelled ? this.done : this.stream.finish()));
    }
    return this.finishing;
  }

  abort() {
    this.cancelled = true;
    this.stream.abort();
  }
}

class LiveSession {
  constructor({ wav, idleMs }) {
    this.wav = wav;
    this.idleMs = idleMs;
    this.sessionTs = Date.now();
    this.turnN = 0;
    this.turnId = `live-${this.sessionTs}-0`;
    this.userTurnText = "";
    this.modelTurnText = "";
    this.userLog = [];
    this.lastActivity = Date.now();
    this.play = null;
    // Turns Gemini finished generating that the robot is still speaking.
    this.draining = new Set();
    this.playEndedAt = 0;
    this.toolsRunning = 0;
    this.ended = false;
    this.ready = false;
    this.usage = { prompt: 0, response: 0, total: 0 };
    this.bargeRms = Number(env("LIVE_BARGE_RMS", "0.10")) || 0.1;
    this.model = env("GEMINI_LIVE_MODEL", DEFAULT_MODEL).replace(/^models\//, "");
    this.voice = getLiveVoice();
    this.speaker = getLiveSpeaker();
    this.eventChain = Promise.resolve();
    this.exitCode = 0;
  }

  /** Label for logs / hub: "Charon" or "elevenlabs". */
  get voiceLabel() {
    return this.speaker === "gemini" ? this.voice : this.speaker;
  }

  get speaking() {
    return Boolean(this.play) || this.draining.size > 0;
  }

  /** Stop every reply the robot is playing (barge-in / hard stop). */
  abortPlayback() {
    this.play?.abort();
    this.play = null;
    for (const p of [...this.draining]) p.abort();
  }

  /** TTS one sentence -> robot-ready 22050 Hz PCM (null on failure). */
  async synth(text, provider) {
    const turnId = this.turnId;
    const t0 = Date.now();
    this.emitFor(turnId, "tts", "start", { detail: { text: text.slice(0, 120), provider, live: true } });
    try {
      const { wav, detail } = await synthesizeRobotWav(text, provider);
      this.emitFor(turnId, "tts", "end", { ms: Date.now() - t0, detail: { ...detail, live: true } });
      return wavPcm(wav).pcm;
    } catch (err) {
      log(`tts (${provider}) failed: ${err?.message || err}`);
      this.emitFor(turnId, "tts", "error", {
        detail: { error: String(err?.message || err), provider, live: true },
      });
      return null;
    }
  }

  /** Serialize debug events so turn N's play/done always lands before turn N+1's listening. */
  emitFor(turnId, stage, status, extra = {}) {
    this.eventChain = this.eventChain
      .then(() => emitDebugEvent({ turnId, source: "jarvis", stage, status, ...extra }))
      .catch(() => {});
    return this.eventChain;
  }

  emit(stage, status, extra = {}) {
    return this.emitFor(this.turnId, stage, status, extra);
  }

  nextTurn() {
    this.turnN += 1;
    this.turnId = `live-${this.sessionTs}-${this.turnN}`;
    this.turnT0 = Date.now();
    this.listeningOpen = false;
    this.listenPending = true;
    this.maybeOpenListening();
  }

  /**
   * Light the dashboard's "listening" stage once the robot has stopped talking
   * (the previous reply may still be draining when the next turn begins).
   */
  maybeOpenListening() {
    if (!this.listenPending || this.ended || this.speaking) return;
    this.listenPending = false;
    this.listeningOpen = true;
    this.turnT0 = Date.now();
    this.emit("listening", "start", { detail: { live: true } });
  }

  /** User turn is over (model replying, or session end), like classic's recording stop. */
  closeListening() {
    this.listenPending = false;
    if (!this.listeningOpen) return;
    this.listeningOpen = false;
    this.emit("listening", "end", { ms: Date.now() - (this.turnT0 || Date.now()), detail: { live: true } });
  }

  send(obj) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(obj));
  }

  async start() {
    const key = env("GEMINI_API_KEY", "");
    if (!key) {
      log("GEMINI_API_KEY is not set (run scripts/set-gemini-key.ps1)");
      await this.emit("live_connect", "error", { detail: { error: "GEMINI_API_KEY missing" } });
      return 3;
    }
    try {
      fs.unlinkSync(STOP_FLAG);
    } catch {
      /* ignore */
    }
    await setLiveStatus("connecting", { model: this.model, voice: this.voiceLabel });
    this.emit("live_connect", "start", { detail: { model: this.model, voice: this.voiceLabel } });
    const connectT0 = Date.now();

    const ws = new WebSocket(`${WS_BASE}?key=${encodeURIComponent(key)}`);
    ws.binaryType = "arraybuffer";
    this.ws = ws;
    const finished = new Promise((r) => (this.resolveEnd = r));

    const connectTimer = setTimeout(() => {
      if (!this.ready) {
        log("connect timeout");
        this.fail("connect timeout");
      }
    }, CONNECT_TIMEOUT_MS);

    ws.addEventListener("open", () => {
      this.send({
        setup: {
          model: `models/${this.model}`,
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: this.voice } } },
          },
          systemInstruction: { parts: [{ text: `${buildSystemPrompt()}\n${LIVE_ADDENDUM}` }] },
          tools: [{ functionDeclarations: liveFunctionDeclarations() }],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          realtimeInputConfig: {
            automaticActivityDetection: {
              silenceDurationMs: Number(env("LIVE_SILENCE_MS", "700")) || 700,
            },
          },
        },
      });
    });
    ws.addEventListener("message", (ev) => {
      let msg;
      try {
        const text = typeof ev.data === "string" ? ev.data : new TextDecoder().decode(ev.data);
        msg = JSON.parse(text);
      } catch {
        return;
      }
      this.onMessage(msg, connectT0).catch((err) => log(`message error: ${err?.message || err}`));
    });
    ws.addEventListener("close", (ev) => {
      clearTimeout(connectTimer);
      if (!this.ended) {
        const why = `socket closed ${ev.code} ${String(ev.reason || "").slice(0, 160)}`;
        log(why);
        if (!this.ready) this.fail(why);
        else this.end("closed");
      }
    });
    ws.addEventListener("error", () => {
      if (!this.ready) this.fail("socket error");
    });

    this.timer = setInterval(() => this.tick(), 200);
    await finished;
    clearTimeout(connectTimer);
    return this.exitCode;
  }

  fail(why) {
    if (this.ended) return;
    this.emit("live_connect", "error", { detail: { error: why } });
    this.exitCode = 3;
    this.end("connect-failed");
  }

  async onMessage(msg, connectT0) {
    if (env("LIVE_DEBUG", "") === "1") {
      const sc = msg.serverContent;
      const keys = sc ? `serverContent{${Object.keys(sc).join(",")}}` : Object.keys(msg).join(",");
      const text = sc?.inputTranscription?.text || sc?.outputTranscription?.text || "";
      log(`msg ${keys}${text ? ` "${text}"` : ""}`);
    }
    if (msg.setupComplete) {
      this.ready = true;
      log(`connected (${this.model}, voice ${this.voiceLabel})`);
      this.emit("live_connect", "end", { ms: Date.now() - connectT0 });
      await setLiveStatus("listening", { model: this.model, voice: this.voiceLabel });
      this.nextTurn();
      this.lastActivity = Date.now();
      if (this.wav) await this.sendWav(this.wav);
      this.startMic();
      return;
    }
    if (msg.usageMetadata) {
      const u = msg.usageMetadata;
      this.usage.prompt += Number(u.promptTokenCount || 0);
      this.usage.response += Number(u.responseTokenCount || u.candidatesTokenCount || 0);
      this.usage.total += Number(u.totalTokenCount || 0);
    }
    if (msg.toolCall?.functionCalls?.length) {
      this.markReply();
      this.closeListening();
      await this.onToolCall(msg.toolCall.functionCalls);
      return;
    }
    if (msg.goAway) {
      log("server goAway");
      this.end("goaway");
      return;
    }
    const sc = msg.serverContent;
    if (!sc) return;

    if (sc.inputTranscription?.text) {
      if (!this.replyAt) this.lastHeardAt = Date.now();
      this.userTurnText += sc.inputTranscription.text;
      this.userLog.push({ t: Date.now(), text: sc.inputTranscription.text });
      this.lastActivity = Date.now();
      if (this.draining.size) {
        log("user spoke over the robot — stopping playback");
        for (const p of [...this.draining]) p.abort();
      }
      if (looksLikeHardStop(this.userTurnText)) {
        const heard = this.userTurnText.trim();
        log(`hard stop: "${heard}"`);
        this.emit("stt", "end", { detail: { text: heard, live: true } });
        this.end("stand-down");
        return;
      }
    }
    if (sc.interrupted) {
      if (this.speaking) {
        log("interrupted — stopping robot audio");
        this.abortPlayback();
      }
      this.modelTurnText = "";
      await setLiveStatus("listening");
      if (!this.ended && !this.listeningOpen) {
        this.listenPending = true;
        this.maybeOpenListening();
      }
    }
    const parts = sc.modelTurn?.parts || [];
    if (parts.length || sc.outputTranscription?.text) {
      this.markReply();
      this.closeListening();
    }
    for (const part of parts) {
      const data = part.inlineData?.data;
      if (!data || !/^audio\//i.test(part.inlineData.mimeType || "audio/pcm")) continue;
      if (this.speaker !== "gemini") continue;
      if (!this.play) this.beginPlay();
      this.play.push(Buffer.from(data, "base64"));
      this.lastActivity = Date.now();
    }
    if (sc.outputTranscription?.text) {
      this.modelTurnText += sc.outputTranscription.text;
      if (this.speaker !== "gemini") {
        if (!this.play) this.beginPlay();
        this.play.addText(sc.outputTranscription.text);
        this.lastActivity = Date.now();
      }
    }
    if (sc.generationComplete) this.play?.flush?.();
    if (sc.turnComplete) await this.onTurnComplete();
  }

  beginPlay() {
    this.emit("play", "start", { detail: { live: true, speaker: this.speaker } });
    setLiveStatus("speaking");
    const turnId = this.turnId;
    const onDone = (how, ms) => {
      this.playEndedAt = Date.now();
      this.lastActivity = Date.now();
      // Firmware restores `previous_` when /play ends; clear if a work pose ran.
      if ((this.poseDirty || this.hadWorkPose) && !this.pose) {
        this.hadWorkPose = false;
        postRobotAnim("none").then((r) => {
          if (r.ok && (!r.animation || r.animation === "none")) this.poseDirty = false;
        });
      }
      this.emitFor(turnId, "play", how === "error" ? "error" : "end", {
        ms,
        detail: { live: true, how },
      });
    };
    this.play = this.speaker === "gemini" ? new RobotStream(onDone) : new TtsTurn(this, onDone);
  }

  /** First sign of the model answering this turn (audio, transcript or tool call). */
  markReply() {
    if (!this.replyAt) this.replyAt = Date.now();
  }

  async onTurnComplete() {
    const user = this.userTurnText.trim();
    const reply = this.modelTurnText.trim();
    const turnId = this.turnId;
    // Response latency: last word heard -> model starts answering.
    const latencyMs =
      this.replyAt && this.lastHeardAt
        ? Math.max(0, this.replyAt - this.lastHeardAt)
        : this.replyAt
          ? Math.max(0, this.replyAt - (this.turnT0 || this.replyAt))
          : null;
    this.replyAt = 0;
    this.lastHeardAt = 0;
    const usage = { ...this.usage };
    this.usage = { prompt: 0, response: 0, total: 0 };
    log(`turn: heard "${user.slice(0, 80)}" → "${reply.slice(0, 80)}"`);
    if (reply || user) {
      // Rates are USD per 1M audio tokens.
      const inRate = Number(env("GEMINI_LIVE_USD_PER_1M_IN", "3")) || 0;
      const outRate = Number(env("GEMINI_LIVE_USD_PER_1M_OUT", "12")) || 0;
      const spend = {
        model: this.model,
        prompt_tokens: usage.prompt,
        completion_tokens: usage.response,
        total_tokens: usage.total,
        usd: Math.round(((usage.prompt * inRate + usage.response * outRate) / 1e6) * 1e6) / 1e6,
      };
      this.emitFor(turnId, "brain", "end", {
        ms: latencyMs ?? undefined,
        detail: { gemini: spend },
      });
      if (user) {
        this.emitFor(turnId, "stt", "end", { detail: { text: user, live: true } });
      }
      if (reply) {
        this.emitFor(turnId, "answer", "end", { detail: { reply } });
      }
      try {
        if (user && reply) appendHistory(user, reply, null);
      } catch {
        /* ignore */
      }
    }
    this.userTurnText = "";
    this.modelTurnText = "";
    const play = this.play;
    this.play = null;
    if (play) {
      this.draining.add(play);
      if (!this.ended) this.nextTurn();
      play.finish().then(() => {
        this.draining.delete(play);
        if (!this.ended && !this.speaking) setLiveStatus("listening");
        // Emit this turn's "done" BEFORE opening the next turn's "listening" so
        // the dashboard jumps to the new listening turn and stays on it.
        this.emitFor(turnId, "done", "end");
        this.maybeOpenListening();
      });
    } else {
      this.emitFor(turnId, "done", "end");
      if (!this.ended) this.nextTurn();
    }
  }

  /**
   * Robot work pose for a tool (typing / reading), like Cursor mode. Lets the
   * robot finish what it was saying first so the pose doesn't cut the speech.
   */
  async workPose(name) {
    if (this.ended || this.pose === name) return;
    const play = this.play;
    if (play) {
      this.play = null;
      this.draining.add(play);
      play.finish();
      await Promise.race([play.done, new Promise((r) => setTimeout(r, 8000))]);
      this.draining.delete(play);
    }
    if (this.ended) return;
    const r = await postRobotAnim(name);
    if (r.ok) {
      this.pose = name;
      this.posedAt = Date.now();
      this.poseDirty = true;
      this.hadWorkPose = true;
      log(`robot pose: ${name}`);
    }
  }

  /** Stop the work pose right when the tool finishes (before reply speech opens /play). */
  async releasePose() {
    if (!this.pose && !this.poseDirty) return;
    const hold = this.posedAt ? WORK_POSE_MIN_MS - (Date.now() - this.posedAt) : 0;
    if (hold > 0 && !this.ended) await new Promise((r) => setTimeout(r, hold));
    this.pose = null;
    this.posedAt = 0;
    let r = await postRobotAnim("none");
    if (!r.ok || (r.animation && r.animation !== "none")) {
      await new Promise((res) => setTimeout(res, 350));
      r = await postRobotAnim("none");
    }
    if (r.ok && (!r.animation || r.animation === "none")) this.poseDirty = false;
    log("robot pose: none");
  }

  async onToolCall(calls) {
    this.toolsRunning += 1;
    this.lastActivity = Date.now();
    await setLiveStatus("thinking");
    const names = calls.map((c) => c.name);
    const responses = [];
    for (const call of calls) {
      const t0 = Date.now();
      this.emit("tools", "start", { detail: { tool: call.name, args: call.args || {} } });
      if (READING_TOOLS.has(call.name)) await this.workPose("reading");
      else if (call.name === "make_3d_model") await this.workPose("typing");
      const result = await runLiveTool(call.name, call.args || {}, {
        workPose: (pose) => this.workPose(pose),
        userText: this.userTurnText,
        siblingTools: names,
        sendImage: async (b64, mimeType) => this.send({ realtimeInput: { video: { data: b64, mimeType } } }),
        userRepliesSince: (ts) =>
          this.userLog
            .filter((e) => e.t >= ts)
            .map((e) => e.text)
            .join(" "),
        endSession: () => setTimeout(() => this.end("end_session"), 1500),
      });
      this.emit("tools", result?.ok === false ? "error" : "end", {
        ms: Date.now() - t0,
        detail: {
          tool: call.name,
          ok: result?.ok !== false,
          summary: result?.label || result?.error || result?.did || null,
        },
      });
      responses.push({ id: call.id, name: call.name, response: { output: result } });
    }
    await this.releasePose();
    this.toolsRunning -= 1;
    this.lastActivity = Date.now();
    if (this.ended) return;
    this.send({ toolResponse: { functionResponses: responses } });
  }

  async sendWav(file) {
    try {
      const { pcm, rate } = wavPcm(fs.readFileSync(file));
      const data = rate === IN_RATE ? pcm : new Resampler(rate, IN_RATE).process(pcm);
      const chunk = 3200; // 100 ms
      for (let i = 0; i < data.length && !this.ended; i += chunk) {
        this.sendAudio(data.subarray(i, i + chunk));
        await new Promise((r) => setTimeout(r, 25));
      }
      log(`sent wake utterance (${Math.round((data.length / 2 / IN_RATE) * 1000)} ms)`);
    } catch (err) {
      log(`wake wav failed: ${err?.message || err}`);
    }
  }

  sendAudio(buf) {
    this.send({
      realtimeInput: { audio: { data: buf.toString("base64"), mimeType: `audio/pcm;rate=${IN_RATE}` } },
    });
  }

  startMic() {
    const py = findPython();
    const pref = env("TINY_ENGINEER_AUDIO_DEVICE", "Logi");
    this.mic = spawn(py, ["-u", LIVE_MIC_PY, pref], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    this.mic.stderr.on("data", (d) => log(`mic: ${String(d).trim()}`));
    this.mic.on("exit", (code) => {
      if (!this.ended) {
        log(`mic exited (${code})`);
        this.end("mic-exit");
      }
    });
    this.mic.stdout.on("data", (buf) => {
      if (this.ended) return;
      // No echo canceller: while the robot talks (and a short tail), only pass
      // loud speech so Gemini does not hear its own voice as a barge-in.
      const speaking = this.speaking || Date.now() - this.playEndedAt < 400;
      if (speaking && pcmRms(buf) < this.bargeRms) {
        this.sendAudio(Buffer.alloc(buf.length));
      } else {
        this.sendAudio(buf);
      }
    });
  }

  tick() {
    if (this.ended) return;
    if (fs.existsSync(STOP_FLAG)) {
      // F8 writes "stop"; Ctrl+Space writes "stand-down" (same as saying it).
      let flag = "";
      try {
        flag = fs.readFileSync(STOP_FLAG, "utf8").trim();
      } catch {
        /* ignore */
      }
      try {
        fs.unlinkSync(STOP_FLAG);
      } catch {
        /* ignore */
      }
      this.end(flag === "stand-down" ? "stand-down" : "hotkey");
      return;
    }
    if (!this.ready) return;
    const busy = this.speaking || this.toolsRunning > 0;
    if (!busy && Date.now() - this.lastActivity > this.idleMs) this.end("idle");
  }

  end(reason) {
    if (this.ended) return;
    this.ended = true;
    log(`session end: ${reason}`);
    clearInterval(this.timer);
    try {
      this.mic?.kill();
    } catch {
      /* ignore */
    }
    if (reason === "stand-down" || reason === "hotkey" || reason === "connect-failed") {
      this.abortPlayback();
    } else if (this.play) {
      this.draining.add(this.play);
      this.play.finish();
      this.play = null;
    }
    if (reason === "stand-down" || reason === "end_session") {
      markSessionStopped();
    }
    endSession();
    try {
      this.ws?.close(1000, "session end");
    } catch {
      /* ignore */
    }
    this.closeListening();
    this.emit("done", "end", { detail: { live: true, reason } });
    setLiveStatus("off", { reason });
    const pending = Promise.all([...this.draining].map((p) => p.done))
      .then(() => {
        if (this.pose || this.poseDirty || this.hadWorkPose) return postRobotAnim("none");
      })
      .then(() => this.eventChain);
    Promise.race([pending, new Promise((r) => setTimeout(r, 15000))]).then(() => this.resolveEnd?.());
  }
}

async function main() {
  const wav = argValue("--wav");
  const idleMs = Number(argValue("--idle-ms") || env("LIVE_IDLE_MS", "45000")) || 45000;
  const session = new LiveSession({ wav: wav && fs.existsSync(wav) ? wav : null, idleMs });
  const stop = () => session.end("signal");
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const code = await session.start();
  setTimeout(() => process.exit(code), 300);
}

export { RobotStream, TtsTurn, LiveSession };

const isDirect =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirect) main();
