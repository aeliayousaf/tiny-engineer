/**
 * Robot audio over the USB cable instead of Wi-Fi.
 *
 * Speaks the firmware's serial link (src/serial/*, same protocol as the
 * tiny-engineer CLI): COBS-framed messages, `play` / `play_end` requests and
 * credit-windowed DATA stream frames. The robot grants the next credit only
 * after it has written the previous chunk to I2S, so the stream can neither
 * overrun nor stall on a Wi-Fi hiccup.
 *
 * One port handle per process, shared by overlapping streams (Gemini Live
 * opens the next turn while the last one drains) and closed as soon as no
 * stream uses it, so the next process can open COM3.
 *
 * Env (%APPDATA%\tiny-engineer\env):
 *   TINY_ENGINEER_AUDIO_TRANSPORT  auto (default: USB when the robot is plugged in,
 *                                  else Wi-Fi) | serial | http
 *   TINY_ENGINEER_PORT             serial port (e.g. COM3); empty = autodetect (VID 303A)
 */
import fs from "node:fs";
import path from "node:path";

const ENV_FILE = path.join(process.env.APPDATA || "", "tiny-engineer", "env");
const BAUD = 115200;
const HDR = 7;
const PROTO_VER = 1;
const MSG = { Req: 1, Res: 2, Log: 3, Evt: 4, Stream: 5, Sync: 6 };
const STREAM = { Data: 1, Credit: 2, End: 3, Error: 4 };
const MAX_CHUNK = 1024;
const CREDIT_TIMEOUT_MS = 5000;
// Firmware drops a play session after 3 s without DATA (kSerialPlayIdleMs).
const KEEPALIVE_IDLE_MS = 1200;
const BUSY_WAIT_MS = 8000;

function env(name, fallback = "") {
  if (process.env[name]) return process.env[name];
  try {
    for (const line of fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && m[1] === name) return m[2].trim().replace(/^["']|["']$/g, "") || fallback;
    }
  } catch {}
  return fallback;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Thrown when the USB link cannot be used at all; callers fall back to Wi-Fi. */
export class SerialUnavailableError extends Error {}

/** Dashboard choice; when present it wins over TINY_ENGINEER_AUDIO_TRANSPORT. */
const PREF_FILE = path.join(process.env.APPDATA || "", "tiny-engineer", "audio-transport");

function normalizeTransport(value) {
  const v = String(value || "").trim().toLowerCase();
  if (v === "serial" || v === "usb") return "serial";
  if (v === "http" || v === "wifi" || v === "wi-fi") return "http";
  if (v === "auto") return "auto";
  return null;
}

/** @returns {"auto"|"serial"|"http"} */
export function audioTransport() {
  try {
    const saved = normalizeTransport(fs.readFileSync(PREF_FILE, "utf8"));
    if (saved) return saved;
  } catch {}
  return normalizeTransport(env("TINY_ENGINEER_AUDIO_TRANSPORT", "auto")) || "auto";
}

/** Save the dashboard choice ("auto" | "usb" | "wifi"). Returns the stored transport. */
export function setAudioTransport(value) {
  const next = normalizeTransport(value);
  if (!next) throw new Error('audio transport must be "auto", "usb" or "wifi"');
  fs.mkdirSync(path.dirname(PREF_FILE), { recursive: true });
  fs.writeFileSync(PREF_FILE, `${next}\n`, "utf8");
  return next;
}

export function serialAudioWanted() {
  return audioTransport() !== "http";
}

// --- framing -------------------------------------------------------------

function cobsEncode(payload) {
  const out = [0];
  let codeIndex = 0;
  let code = 1;
  for (const byte of payload) {
    if (byte === 0) {
      out[codeIndex] = code;
      codeIndex = out.length;
      out.push(0);
      code = 1;
    } else {
      out.push(byte);
      if (++code === 0xff) {
        out[codeIndex] = code;
        codeIndex = out.length;
        out.push(0);
        code = 1;
      }
    }
  }
  out[codeIndex] = code;
  out.push(0);
  return Buffer.from(out);
}

function cobsDecode(encoded) {
  const out = [];
  let i = 0;
  while (i < encoded.length) {
    const code = encoded[i++];
    if (code === 0) return null;
    for (let j = 1; j < code; j++) {
      if (i >= encoded.length) return null;
      out.push(encoded[i++]);
    }
    if (code < 0xff && i < encoded.length) out.push(0);
  }
  return Buffer.from(out);
}

function packMessage(type, id, body) {
  const b = Buffer.isBuffer(body) ? body : Buffer.from(body, "utf8");
  const out = Buffer.alloc(HDR + b.length);
  out[0] = type;
  out[1] = PROTO_VER;
  out.writeUInt16LE(id & 0xffff, 2);
  out[4] = 0;
  out.writeUInt16LE(b.length, 5);
  b.copy(out, HDR);
  return cobsEncode(out);
}

function packStream(streamId, kind, seq, data = Buffer.alloc(0)) {
  const p = Buffer.alloc(4 + data.length);
  p[0] = streamId & 0xff;
  p[1] = kind;
  p.writeUInt16LE(seq & 0xffff, 2);
  data.copy(p, 4);
  return packMessage(MSG.Stream, 0, p);
}

// --- port ----------------------------------------------------------------

let serialportMod = null;
async function loadSerialPort() {
  if (!serialportMod) {
    try {
      serialportMod = await import("serialport");
    } catch (err) {
      throw new SerialUnavailableError(`serialport module missing: ${err?.message || err}`);
    }
  }
  return serialportMod.SerialPort;
}

async function resolvePortPath(SerialPort) {
  const explicit = env("TINY_ENGINEER_PORT", "").trim();
  if (explicit) return explicit;
  const ports = await SerialPort.list();
  const robot = ports.find((p) => String(p.vendorId || "").toLowerCase() === "303a");
  if (!robot) throw new SerialUnavailableError("robot not plugged in (no VID 303A port)");
  return robot.path;
}

class Link {
  constructor(port) {
    this.port = port;
    this.buf = [];
    this.pending = new Map();
    this.creditWaiters = [];
    this.nextId = 1;
    this.dead = false;
    port.on("data", (chunk) => this.onData(chunk));
    const drop = () => this.fail(new Error("serial port closed"));
    port.on("close", drop);
    port.on("error", drop);
  }

  onData(chunk) {
    for (const byte of chunk) {
      if (byte !== 0) {
        if (this.buf.length < 4096) this.buf.push(byte);
        continue;
      }
      const frame = this.buf.length ? cobsDecode(Buffer.from(this.buf)) : null;
      this.buf = [];
      if (frame && frame.length >= HDR) this.onMessage(frame);
    }
  }

  onMessage(m) {
    const type = m[0];
    const id = m.readUInt16LE(2);
    const len = m.readUInt16LE(5);
    const payload = m.subarray(HDR, HDR + len);
    if (type === MSG.Stream && payload.length >= 4) {
      const streamId = payload[0];
      const kind = payload[1];
      const seq = payload.readUInt16LE(2);
      const idx = this.creditWaiters.findIndex((w) => w.streamId === streamId && w.seq === seq);
      if (idx < 0) return;
      const [w] = this.creditWaiters.splice(idx, 1);
      clearTimeout(w.timer);
      if (kind === STREAM.Credit && payload.length >= 6) w.resolve(payload.readUInt16LE(4));
      else if (kind === STREAM.Error) w.reject(new Error(`robot rejected audio: ${payload.subarray(4).toString("utf8") || "stream error"}`));
      return;
    }
    if (type !== MSG.Res && type !== MSG.Sync) return;
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    clearTimeout(p.timer);
    try {
      p.resolve(payload.length ? JSON.parse(payload.toString("utf8")) : {});
    } catch (err) {
      p.reject(err);
    }
  }

  write(frame) {
    return new Promise((resolve, reject) => {
      if (this.dead) return reject(new Error("serial port closed"));
      this.port.write(frame, (err) => (err ? reject(err) : resolve()));
    });
  }

  async request(op, fields = {}, timeoutMs = 3000) {
    let id = this.nextId++ & 0xffff;
    if (id === 0) {
      id = 1;
      this.nextId = 2;
    }
    const res = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`serial request timed out (op=${op})`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
    });
    await this.write(packMessage(MSG.Req, id, JSON.stringify({ op, ...fields })));
    return res;
  }

  async sendData(streamId, seq, chunk) {
    const credit = new Promise((resolve, reject) => {
      const w = { streamId, seq, resolve, reject };
      w.timer = setTimeout(() => {
        this.creditWaiters = this.creditWaiters.filter((x) => x !== w);
        reject(new Error("serial credit timed out"));
      }, CREDIT_TIMEOUT_MS);
      this.creditWaiters.push(w);
    });
    try {
      await this.write(packStream(streamId, STREAM.Data, seq, chunk));
    } catch (err) {
      credit.catch(() => {});
      throw err;
    }
    return credit;
  }

  /** Fire-and-forget stream end (barge-in): frees the robot without a reply. */
  sendEnd(streamId) {
    this.write(packStream(streamId, STREAM.End, 0)).catch(() => {});
  }

  fail(err) {
    if (this.dead) return;
    this.dead = true;
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
    for (const w of this.creditWaiters) {
      clearTimeout(w.timer);
      w.reject(err);
    }
    this.creditWaiters = [];
    if (shared?.link === this) shared = null;
  }

  close() {
    this.fail(new Error("serial port closed"));
    return new Promise((r) => {
      if (!this.port.isOpen) return r();
      // Let queued bytes (play_end / End) reach the robot before the handle goes.
      this.port.drain(() => this.port.close(() => r()));
    });
  }
}

async function openLink() {
  const SerialPort = await loadSerialPort();
  const portPath = await resolvePortPath(SerialPort);
  let lastErr = null;
  // Another process may be releasing the port right now (back-to-back speaks).
  for (let attempt = 0; attempt < 6; attempt++) {
    // HUPCL drops DTR on close and reboots the C3 on the next open.
    const port = new SerialPort({ path: portPath, baudRate: BAUD, autoOpen: false, hupcl: false });
    try {
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`serial open timed out (${portPath})`)), 3000);
        port.open((err) => {
          clearTimeout(t);
          err ? reject(err) : resolve();
        });
      });
    } catch (err) {
      lastErr = err;
      await sleep(250);
      continue;
    }
    const link = new Link(port);
    // First frame after open can be lost on a USB bus reset; retry the handshake.
    for (const [waitMs, timeoutMs] of [[0, 400], [250, 700], [600, 1000]]) {
      if (waitMs) await sleep(waitMs);
      try {
        await link.request("sync", {}, timeoutMs);
        return link;
      } catch (err) {
        lastErr = err;
      }
    }
    await link.close();
    break;
  }
  throw new SerialUnavailableError(`robot USB link unavailable on ${portPath}: ${lastErr?.message || lastErr}`);
}

let shared = null; // { link, refs, opening }

async function acquireLink() {
  if (shared?.link && !shared.link.dead) {
    shared.refs++;
    return shared.link;
  }
  if (!shared?.opening) {
    const opening = openLink();
    shared = { link: null, refs: 0, opening };
    opening.then(
      (link) => {
        if (shared?.opening === opening) shared.link = link;
      },
      () => {
        if (shared?.opening === opening) shared = null;
      }
    );
  }
  const link = await shared.opening;
  shared.refs++;
  return link;
}

async function releaseLink(link) {
  if (!shared || shared.link !== link) {
    if (!link.dead) await link.close();
    return;
  }
  shared.refs--;
  if (shared.refs <= 0) {
    shared = null;
    await link.close();
  }
}

// --- play ----------------------------------------------------------------

/**
 * One robot play session over USB. write() WAV bytes (header first) as they
 * arrive; end() waits for the robot to take everything; abort() cuts it.
 */
export class SerialPlayStream {
  /** @param {{ name?: string }} [opts] */
  static async open({ name = "talking" } = {}) {
    const link = await acquireLink();
    try {
      const deadline = Date.now() + BUSY_WAIT_MS;
      for (let attempt = 0; ; attempt++) {
        // A Wi-Fi /play blocks the robot's loop, so this reply can wait for that clip to end.
        const res = await link.request("play", { name }, 8000);
        if (res.ok !== false) {
          return new SerialPlayStream(link, Number(res.stream_id), Number(res.credits) || MAX_CHUNK);
        }
        // Busy: an earlier clip (USB or Wi-Fi) is still playing.
        if (res.code === 503 && res.error === "busy" && Date.now() < deadline) {
          await sleep(Math.min(150 + attempt * 60, 400));
          continue;
        }
        throw new Error(`robot play refused: ${res.error || res.code}`);
      }
    } catch (err) {
      await releaseLink(link);
      throw err instanceof SerialUnavailableError ? err : new SerialUnavailableError(err?.message || String(err));
    }
  }

  constructor(link, streamId, credits) {
    this.link = link;
    this.streamId = streamId;
    this.credits = credits;
    this.seq = 1;
    this.queue = [];
    this.queued = 0;
    this.sent = 0;
    this.pumping = null;
    this.ended = false;
    this.closed = false;
    this.error = null;
    this.lastSendAt = Date.now();
    this.keepalive = setInterval(() => this.idleKeepalive(), 400);
  }

  get bytesSent() {
    return this.sent;
  }

  write(buf) {
    if (this.closed || this.ended || this.error || !buf?.length) return;
    const b = Buffer.from(buf);
    this.queue.push(b);
    this.queued += b.length;
    if (!this.pumping) this.pumping = this.pump();
  }

  /** Gemini can pause mid-turn; feed a few silent samples so the robot keeps the session. */
  idleKeepalive() {
    if (this.closed || this.ended || this.error || this.pumping || this.sent === 0) return;
    if (Date.now() - this.lastSendAt < KEEPALIVE_IDLE_MS || this.sent % 2 !== 0) return;
    this.write(Buffer.alloc(64));
  }

  take(n) {
    const out = Buffer.alloc(n);
    let off = 0;
    while (off < n) {
      const head = this.queue[0];
      const k = Math.min(head.length, n - off);
      head.copy(out, off, 0, k);
      off += k;
      if (k === head.length) this.queue.shift();
      else this.queue[0] = head.subarray(k);
    }
    this.queued -= n;
    return out;
  }

  async pump() {
    try {
      while (this.queued > 0 && !this.closed) {
        const n = Math.min(this.credits, MAX_CHUNK, this.queued);
        if (n <= 0) throw new Error("serial play stalled (no credits)");
        const chunk = this.take(n);
        this.credits = 0;
        this.credits = await this.link.sendData(this.streamId, this.seq, chunk);
        this.sent += n;
        this.lastSendAt = Date.now();
        this.seq = (this.seq + 1) & 0xffff || 1;
      }
    } catch (err) {
      this.error = err;
    } finally {
      this.pumping = null;
    }
  }

  /** Finish: drain everything to the robot, then play_end. Resolves { ok, played_ms }. */
  async end() {
    if (this.closed) return { ok: false, aborted: true };
    this.ended = true;
    try {
      while (this.pumping) await this.pumping;
      if (this.error) throw this.error;
      if (this.closed) return { ok: false, aborted: true };
      const res = await this.link.request("play_end", { stream_id: this.streamId }, 15000);
      if (res.ok === false) throw new Error(`robot play_end: ${res.error || res.code}`);
      return res;
    } finally {
      this.dispose();
    }
  }

  /** Barge-in / hard stop: stop sending and free the robot right away. */
  abort() {
    if (this.closed) return;
    this.closed = true;
    this.queue = [];
    this.queued = 0;
    if (!this.link.dead) this.link.sendEnd(this.streamId);
    this.dispose();
  }

  dispose() {
    clearInterval(this.keepalive);
    if (this.disposed) return;
    this.disposed = true;
    this.closed = true;
    releaseLink(this.link).catch(() => {});
  }
}

/**
 * Play one complete WAV over USB. Resolves the robot's { ok, played_ms }.
 * onOpen fires once the robot has accepted the stream (before audio is sent).
 */
export async function playWavSerial(wav, name = "talking", { onOpen } = {}) {
  const stream = await SerialPlayStream.open({ name });
  onOpen?.();
  stream.write(wav);
  try {
    return await stream.end();
  } catch (err) {
    // Nothing reached the speaker: safe for the caller to retry over Wi-Fi.
    if (stream.bytesSent === 0) throw new SerialUnavailableError(err?.message || String(err));
    throw err;
  }
}
