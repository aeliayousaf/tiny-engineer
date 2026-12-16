/**
 * Bambu Lab LAN camera → local go2rtc → browser/WebView MJPEG.
 * Config: BAMBU_PRINTER_IP + BAMBU_ACCESS_CODE in %APPDATA%\tiny-engineer\env
 *      or %APPDATA%\tiny-engineer\bambu.json { "ip", "accessCode" }
 * Printer: enable LAN Only Liveview / Local RTSP Stream.
 */
import fs from "node:fs";
import path from "node:path";
import https from "node:https";
import http from "node:http";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";

const execFileAsync = promisify(execFile);

const DATA_DIR = path.join(process.env.APPDATA || "", "tiny-engineer");
const ENV_FILE = path.join(DATA_DIR, "env");
const BAMBU_JSON = path.join(DATA_DIR, "bambu.json");
const BIN_DIR = path.join(DATA_DIR, "bin");
const GO2RTC_EXE = path.join(BIN_DIR, "go2rtc.exe");
const GO2RTC_YAML = path.join(DATA_DIR, "go2rtc-bambu.yaml");
const GO2RTC_PORT = Number(process.env.BAMBU_GO2RTC_PORT || 1984);
const GO2RTC_API = `http://127.0.0.1:${GO2RTC_PORT}`;
const STREAM_NAME = "bambu";
const GO2RTC_ZIP_URL =
  process.env.BAMBU_GO2RTC_URL ||
  "https://github.com/AlexxIT/go2rtc/releases/download/v1.10.0/go2rtc_win64.zip";

/** @type {import('node:child_process').ChildProcess | null} */
let go2rtcChild = null;
let downloadPromise = null;
/** @type {string | null} */
let go2rtcConfigFp = null;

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

/** @returns {{ ok: true, ip: string, accessCode: string } | { ok: false, error: string, hint?: string }} */
export function loadBambuConfig() {
  const envMap = readEnvFile();
  let ip =
    process.env.BAMBU_PRINTER_IP ||
    envMap.BAMBU_PRINTER_IP ||
    "";
  let accessCode =
    process.env.BAMBU_ACCESS_CODE ||
    envMap.BAMBU_ACCESS_CODE ||
    "";
  if (fs.existsSync(BAMBU_JSON)) {
    try {
      const j = JSON.parse(fs.readFileSync(BAMBU_JSON, "utf8"));
      if (!ip && j.ip) ip = String(j.ip).trim();
      if (!accessCode && (j.accessCode || j.access_code || j.code)) {
        accessCode = String(j.accessCode || j.access_code || j.code).trim();
      }
    } catch {
      /* ignore bad json */
    }
  }
  ip = String(ip || "").trim();
  accessCode = String(accessCode || "").trim();
  if (!ip || !accessCode) {
    return {
      ok: false,
      error: "Bambu printer not configured.",
      hint:
        "Add BAMBU_PRINTER_IP and BAMBU_ACCESS_CODE to %APPDATA%\\tiny-engineer\\env (or bambu.json with ip + accessCode). On the printer, enable LAN Only Liveview.",
    };
  }
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip) && !/^[a-z0-9.-]+$/i.test(ip)) {
    return { ok: false, error: "BAMBU_PRINTER_IP looks invalid." };
  }
  if (!/^[A-Za-z0-9]{4,16}$/.test(accessCode)) {
    return {
      ok: false,
      error: "BAMBU_ACCESS_CODE looks invalid (use the LAN access code from the printer).",
    };
  }
  return { ok: true, ip, accessCode };
}

function streamUrl(ip, accessCode) {
  // rtspx = RTSPS without cert verify. Bambu uses a device cert; rtsps://
  // often yields an empty MJPEG (0 bytes) in go2rtc.
  // Never log this URL — embeds the access code.
  return `rtspx://bblp:${encodeURIComponent(accessCode)}@${ip}:322/streaming/live/1`;
}

function configFingerprint(ip, accessCode) {
  return `${ip}\n${accessCode}\nrtspx`;
}

function writeGo2rtcConfig(ip, accessCode) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  // Minimal YAML — keep listen loopback-only.
  const yaml = [
    `api:`,
    `  listen: "127.0.0.1:${GO2RTC_PORT}"`,
    `rtsp:`,
    `  listen: ""`,
    `webrtc:`,
    `  listen: ""`,
    `streams:`,
    `  ${STREAM_NAME}: ${streamUrl(ip, accessCode)}`,
    "",
  ].join("\n");
  fs.writeFileSync(GO2RTC_YAML, yaml, "utf8");
  return configFingerprint(ip, accessCode);
}

function httpGetOk(url, timeoutMs = 800) {
  return new Promise((resolve) => {
    const lib = url.startsWith("https") ? https : http;
    const req = lib.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode != null && res.statusCode < 500);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

export async function isGo2rtcUp() {
  return httpGetOk(`${GO2RTC_API}/api`);
}

function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    const file = createWriteStream(dest);
    const lib = url.startsWith("https") ? https : http;
    const req = lib.get(
      url,
      {
        headers: { "User-Agent": "tiny-engineer-bambu-camera" },
        timeout: 120_000,
      },
      (res) => {
        if (
          res.statusCode >= 300 &&
          res.statusCode < 400 &&
          res.headers.location
        ) {
          file.close();
          fs.unlinkSync(dest);
          downloadFile(res.headers.location, dest).then(resolve, reject);
          return;
        }
        if (res.statusCode !== 200) {
          file.close();
          reject(new Error(`download HTTP ${res.statusCode}`));
          return;
        }
        pipeline(res, file).then(resolve, reject);
      }
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("download timeout"));
    });
  });
}

function findGo2rtcCandidate(dir) {
  // Release zip names the binary go2rtc_windows_amd64.exe (not go2rtc.exe).
  const entries = fs.readdirSync(dir, { recursive: true }).map((f) =>
    path.join(dir, String(f))
  );
  const exact = entries.find((f) => /(?:^|[/\\])go2rtc\.exe$/i.test(f));
  if (exact) return exact;
  return entries.find((f) => /go2rtc.*\.exe$/i.test(f) && fs.statSync(f).isFile());
}

async function ensureGo2rtcBinary() {
  if (fs.existsSync(GO2RTC_EXE)) return { ok: true, path: GO2RTC_EXE };
  // Already extracted under the release name (prior failed rename / PS unzip).
  const existing = findGo2rtcCandidate(BIN_DIR);
  if (existing && existing !== GO2RTC_EXE) {
    fs.copyFileSync(existing, GO2RTC_EXE);
    return { ok: true, path: GO2RTC_EXE };
  }
  if (downloadPromise) return downloadPromise;
  downloadPromise = (async () => {
    fs.mkdirSync(BIN_DIR, { recursive: true });
    const zipPath = path.join(BIN_DIR, "go2rtc_win64.zip");
    if (!fs.existsSync(zipPath) || fs.statSync(zipPath).size < 1_000_000) {
      await downloadFile(GO2RTC_ZIP_URL, zipPath);
    }
    // Prefer tar — Windows PowerShell 7 Archive module can fail Expand-Archive
    // with ExtractToDirectory overload errors on this host.
    try {
      await execFileAsync(
        "tar",
        ["-xf", zipPath, "-C", BIN_DIR],
        { windowsHide: true, timeout: 60000 }
      );
    } catch (tarErr) {
      const psexe = path.join(
        process.env.SystemRoot || "C:\\Windows",
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe"
      );
      await execFileAsync(
        psexe,
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `$ErrorActionPreference='Stop'; Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${BIN_DIR.replace(/'/g, "''")}' -Force`,
        ],
        {
          windowsHide: true,
          timeout: 60000,
          env: {
            ...process.env,
            PSModulePath: [
              path.join(
                process.env.SystemRoot || "C:\\Windows",
                "System32",
                "WindowsPowerShell",
                "v1.0",
                "Modules"
              ),
            ].join(";"),
          },
        }
      ).catch((psErr) => {
        throw new Error(
          `unzip failed (tar: ${tarErr?.message || tarErr}; ps: ${psErr?.message || psErr})`
        );
      });
    }
    if (!fs.existsSync(GO2RTC_EXE)) {
      const found = findGo2rtcCandidate(BIN_DIR);
      if (found && found !== GO2RTC_EXE) {
        fs.copyFileSync(found, GO2RTC_EXE);
      }
    }
    try {
      fs.unlinkSync(zipPath);
    } catch {
      /* ignore */
    }
    if (!fs.existsSync(GO2RTC_EXE)) {
      return { ok: false, error: "go2rtc.exe missing after download" };
    }
    return { ok: true, path: GO2RTC_EXE };
  })()
    .catch((err) => ({
      ok: false,
      error: String(err?.message || err || "go2rtc download failed"),
    }))
    .finally(() => {
      downloadPromise = null;
    });
  return downloadPromise;
}

async function stopGo2rtcProcess() {
  if (go2rtcChild && !go2rtcChild.killed) {
    try {
      go2rtcChild.kill();
    } catch {
      /* ignore */
    }
    go2rtcChild = null;
  }
  // Prior hub/session may have left a detached go2rtc holding :1984 + old yaml.
  try {
    await execFileAsync("taskkill", ["/F", "/IM", "go2rtc.exe"], {
      windowsHide: true,
      timeout: 5000,
    });
  } catch {
    /* none running */
  }
  go2rtcConfigFp = null;
  await new Promise((r) => setTimeout(r, 400));
}

function startGo2rtcProcess() {
  const child = spawn(GO2RTC_EXE, ["-config", GO2RTC_YAML], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    cwd: BIN_DIR,
  });
  child.unref();
  go2rtcChild = child;
  return child.pid || null;
}

async function waitForGo2rtc(ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await isGo2rtcUp()) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

/**
 * Ensure config + go2rtc + stream API are ready.
 * Safe to call on every panel open / status poll.
 */
export async function ensureBambuCamera() {
  const cfg = loadBambuConfig();
  if (!cfg.ok) return cfg;

  const bin = await ensureGo2rtcBinary();
  if (!bin.ok) {
    return {
      ok: false,
      error: bin.error || "Could not install go2rtc",
      hint: "Check network access to GitHub releases, or place go2rtc.exe in %APPDATA%\\tiny-engineer\\bin\\",
    };
  }

  const fp = writeGo2rtcConfig(cfg.ip, cfg.accessCode);
  let up = await isGo2rtcUp();
  const needRestart = !up || go2rtcConfigFp !== fp;
  if (needRestart) {
    await stopGo2rtcProcess();
    startGo2rtcProcess();
    go2rtcConfigFp = fp;
    up = await waitForGo2rtc(10000);
  }
  if (!up) {
    return {
      ok: false,
      error: "go2rtc did not start.",
      hint: "Try closing other go2rtc instances, or set BAMBU_GO2RTC_PORT.",
    };
  }

  const out = {
    ok: true,
    ip: cfg.ip,
    api: GO2RTC_API,
    stream: STREAM_NAME,
    viewerUrl: `${GO2RTC_API}/stream.html?src=${STREAM_NAME}`,
    mjpegUrl: `${GO2RTC_API}/api/stream.mjpeg?src=${STREAM_NAME}`,
    // Hub page embeds go2rtc stream.html (H264 via MSE; MJPEG needs ffmpeg).
    panelUrl: `http://127.0.0.1:${Number(process.env.TINY_ENGINEER_DEBUG_PORT || 8766)}/bambu-camera`,
  };
  return out;
}

export function bambuSetupHint() {
  return (
    "Set BAMBU_PRINTER_IP and BAMBU_ACCESS_CODE in %APPDATA%\\tiny-engineer\\env, " +
    "and enable LAN Only Liveview on the X2D."
  );
}
