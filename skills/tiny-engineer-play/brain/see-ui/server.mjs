#!/usr/bin/env node
/**
 * Tiny Engineer see-ui — local browser chat with webcam eyes + mic PTT.
 * Opens http://127.0.0.1:8765
 */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  handleMessage,
  clearHistory,
  apiKey,
  loadHistory,
  looksLikeVisionQuestion,
} from "../chat.mjs";
import { transcribeFileDetailed } from "../transcribe.mjs";
import { emitDebugEvent, debugTurnId } from "../debug-emit.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, "public");
const PORT = Number(process.env.TINY_ENGINEER_SEE_UI_PORT || 8765);
const HOST = "127.0.0.1";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
  });
  if (Buffer.isBuffer(body)) {
    res.end(body);
    return;
  }
  if (typeof body === "string") {
    res.end(body);
    return;
  }
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function writeTemp(prefix, ext, buffer) {
  const p = path.join(
    os.tmpdir(),
    `${prefix}-${process.pid}-${Date.now()}${ext}`
  );
  fs.writeFileSync(p, buffer);
  return p;
}

function extForMime(mime) {
  if (!mime) return ".webm";
  if (mime.includes("wav")) return ".wav";
  if (mime.includes("mpeg") || mime.includes("mp3")) return ".mp3";
  if (mime.includes("mp4") || mime.includes("m4a")) return ".m4a";
  if (mime.includes("ogg")) return ".ogg";
  return ".webm";
}

async function handleTurn(payload) {
  const {
    text = "",
    audioBase64 = "",
    audioMime = "audio/webm",
    imageBase64 = "",
    imageMime = "image/jpeg",
    useEyes = true,
    speakReply = true,
  } = payload;

  let audioPath = null;
  let imagePath = null;
  try {
    let transcript = String(text || "").trim();

    if (audioBase64) {
      const audioBuf = Buffer.from(audioBase64, "base64");
      audioPath = writeTemp("te-ui-audio", extForMime(audioMime), audioBuf);
      const stt = await transcribeFileDetailed(audioPath);
      transcript = stt.text;
      if (stt.deepgram_stt) {
        const turnId =
          debugTurnId() || `jarvis-see-${Date.now().toString(36)}`;
        emitDebugEvent({
          turnId,
          source: "jarvis",
          stage: "stt",
          status: "end",
          detail: {
            transcript,
            deepgram_stt: stt.deepgram_stt,
          },
        }).catch(() => {});
      }
    }

    if (!transcript) {
      throw new Error("No speech or text — hold Talk and speak, or type a message.");
    }

    if (useEyes && imageBase64 && looksLikeVisionQuestion(transcript)) {
      const imgBuf = Buffer.from(imageBase64, "base64");
      const ext = imageMime.includes("png") ? ".png" : ".jpg";
      imagePath = writeTemp("te-ui-eye", ext, imgBuf);
    }

    const reply = await handleMessage(transcript, {
      speakReply: speakReply !== false,
      imagePath,
    });

    return { ok: true, transcript, reply, eyes: Boolean(imagePath) };
  } finally {
    for (const p of [audioPath, imagePath]) {
      if (p) {
        try {
          fs.unlinkSync(p);
        } catch {
          /* ignore */
        }
      }
    }
  }
}

function serveStatic(req, res) {
  let urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
  if (urlPath === "/") urlPath = "/index.html";
  const safe = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(PUBLIC, safe);
  if (!filePath.startsWith(PUBLIC)) {
    send(res, 403, { error: "forbidden" });
    return;
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    send(res, 404, { error: "not found" });
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  send(res, 200, fs.readFileSync(filePath), MIME[ext] || "application/octet-stream");
}

const server = http.createServer(async (req, res) => {
  try {
    const url = (req.url || "/").split("?")[0];

    if (req.method === "GET" && url === "/api/health") {
      send(res, 200, {
        ok: true,
        hasKey: Boolean(apiKey()),
        history: loadHistory().length,
      });
      return;
    }

    if (req.method === "POST" && url === "/api/clear") {
      clearHistory();
      send(res, 200, { ok: true });
      return;
    }

    if (req.method === "POST" && url === "/api/shutdown") {
      send(res, 200, { ok: true, shuttingDown: true });
      setTimeout(() => {
        try {
          server.close(() => process.exit(0));
        } catch {
          process.exit(0);
        }
        setTimeout(() => process.exit(0), 500);
      }, 100);
      return;
    }

    if (req.method === "POST" && url === "/api/turn") {
      const raw = await readBody(req);
      let payload;
      try {
        payload = JSON.parse(raw.toString("utf8") || "{}");
      } catch {
        send(res, 400, { error: "invalid JSON" });
        return;
      }
      try {
        const result = await handleTurn(payload);
        send(res, 200, result);
      } catch (err) {
        send(res, 500, { error: String(err?.message || err) });
      }
      return;
    }

    if (req.method === "GET") {
      serveStatic(req, res);
      return;
    }

    send(res, 405, { error: "method not allowed" });
  } catch (err) {
    send(res, 500, { error: String(err?.message || err) });
  }
});

server.listen(PORT, HOST, () => {
  const url = `http://${HOST}:${PORT}/`;
  console.log(`Tiny Engineer see-ui → ${url}`);
  if (!apiKey()) {
    console.warn("OPENAI_API_KEY missing — set it in %APPDATA%\\tiny-engineer\\env");
  }
});
