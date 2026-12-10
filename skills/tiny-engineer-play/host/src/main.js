"use strict";

const { app, BrowserWindow, Tray, Menu, nativeImage, shell, ipcMain } = require("electron");
const { spawn, spawnSync, execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const http = require("http");
const {
  bundledNodeExe,
  bundledFfmpegExe,
  bundledNodeDir,
  bundledFfmpegDir,
  debugHubServer,
  startGlobalPtt,
  speakScript,
  openDebugWindow,
  scriptsDir,
  payloadRoot,
  pathWithRuntime,
  setupDoneMarker,
} = require("./paths");
const { ensureDataDir, readEnv, writeEnv, hasMinimumSetup } = require("./env");

const DEBUG_URL = "http://127.0.0.1:8766";
const STARTUP_LNK = "TinyEngineer-Host.lnk";

let tray = null;
let setupWin = null;
let hubProc = null;
let jarvisRunning = false;

function childEnv() {
  const fileMap = readEnv();
  const env = { ...process.env, ...fileMap };
  env.PATH = pathWithRuntime();
  return env;
}

function powershell(args, opts = {}) {
  return spawn(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", ...args],
    {
      env: childEnv(),
      windowsHide: true,
      stdio: opts.stdio || "ignore",
      detached: Boolean(opts.detached),
      ...opts,
    }
  );
}

function checkDeps() {
  const nodeOk =
    fs.existsSync(bundledNodeExe()) ||
    Boolean(spawnSync("where.exe", ["node.exe"], { encoding: "utf8" }).stdout?.trim());
  const ffmpegOk =
    fs.existsSync(bundledFfmpegExe()) ||
    Boolean(spawnSync("where.exe", ["ffmpeg.exe"], { encoding: "utf8" }).stdout?.trim());
  const hub = debugHubServer();
  const debugHub = fs.existsSync(hub) && fs.existsSync(path.join(path.dirname(hub), "public", "index.html"));

  let pythonWake = false;
  try {
    const r = spawnSync(
      "python",
      ["-c", "import openwakeword, sounddevice, numpy; print('ok')"],
      { encoding: "utf8", timeout: 8000, windowsHide: true }
    );
    pythonWake = r.status === 0 && /ok/.test(r.stdout || "");
  } catch {
    pythonWake = false;
  }

  return { node: nodeOk, ffmpeg: ffmpegOk, debugHub, pythonWake };
}

function httpOk(url, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 400);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function ensureDebugHub() {
  if (await httpOk(DEBUG_URL + "/")) return true;
  const server = debugHubServer();
  if (!fs.existsSync(server)) return false;

  // Kill stale hubs on 8766
  try {
    powershell(
      [
        "-Command",
        `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'debug-hub[\\\\/]server\\.mjs' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`,
      ],
      { stdio: "ignore" }
    );
  } catch {
    /* ignore */
  }

  const node = bundledNodeExe();
  hubProc = spawn(node, [server], {
    env: childEnv(),
    windowsHide: true,
    stdio: "ignore",
    detached: false,
  });
  hubProc.on("exit", () => {
    hubProc = null;
  });

  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (await httpOk(DEBUG_URL + "/")) return true;
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

function getGlobalPttProcs() {
  try {
    const out = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -and ($_.CommandLine -match '(?i)[\\\\/ ]global-ptt\\.ps1(\\s|$|")') -and ($_.CommandLine -notmatch '(?i)start-global-ptt|watch-robot-ptt') } | Select-Object -ExpandProperty ProcessId`,
      ],
      { encoding: "utf8", windowsHide: true, timeout: 10000, env: childEnv() }
    );
    return String(out || "")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
      .map(Number)
      .filter((n) => n > 0);
  } catch {
    return [];
  }
}

function refreshJarvisState() {
  jarvisRunning = getGlobalPttProcs().length > 0;
  return jarvisRunning;
}

async function startJarvis() {
  await ensureDebugHub();
  const deps = checkDeps();
  const script = startGlobalPtt();
  if (!fs.existsSync(script)) throw new Error("start-global-ptt.ps1 missing from payload");

  const args = ["-File", script, "-Restart"];
  if (!deps.pythonWake) args.push("-NoWakeWord");

  await new Promise((resolve, reject) => {
    const p = powershell(args, { stdio: "ignore" });
    p.on("error", reject);
    p.on("exit", (code) => {
      if (code && code !== 0) reject(new Error(`start-global-ptt exited ${code}`));
      else resolve();
    });
  });
  await new Promise((r) => setTimeout(r, 1200));
  refreshJarvisState();
  rebuildTrayMenu();
}

function stopJarvis() {
  for (const pid of getGlobalPttProcs()) {
    try {
      process.kill(pid);
    } catch {
      /* ignore */
    }
  }
  jarvisRunning = false;
  rebuildTrayMenu();
}

async function openDashboard() {
  await ensureDebugHub();
  const openWin = openDebugWindow();
  if (fs.existsSync(openWin)) {
    powershell(["-STA", "-File", openWin, "-Url", DEBUG_URL], { detached: true }).unref();
  } else {
    await shell.openExternal(DEBUG_URL);
  }
}

function startupShortcutPath() {
  const startup = path.join(
    process.env.APPDATA || "",
    "Microsoft",
    "Windows",
    "Start Menu",
    "Programs",
    "Startup"
  );
  return path.join(startup, STARTUP_LNK);
}

function isAutostartEnabled() {
  return fs.existsSync(startupShortcutPath());
}

function setAutostart(enabled) {
  const lnk = startupShortcutPath();
  if (!enabled) {
    try {
      if (fs.existsSync(lnk)) fs.unlinkSync(lnk);
    } catch {
      /* ignore */
    }
    return;
  }
  const target = process.execPath;
  const workDir = path.dirname(target);
  const args = app.isPackaged ? "" : `"${path.join(__dirname, "..")}"`;
  const ps = `
$ws = New-Object -ComObject WScript.Shell
$s = $ws.CreateShortcut(${JSON.stringify(lnk)})
$s.TargetPath = ${JSON.stringify(target)}
$s.WorkingDirectory = ${JSON.stringify(workDir)}
$s.Arguments = ${JSON.stringify(args)}
$s.WindowStyle = 7
$s.Description = "Tiny Engineer Host"
$s.Save()
`;
  spawnSync("powershell.exe", ["-NoProfile", "-Command", ps], {
    windowsHide: true,
    encoding: "utf8",
  });
}

function setupComplete() {
  return fs.existsSync(setupDoneMarker()) && hasMinimumSetup();
}

function markSetupDone() {
  ensureDataDir();
  fs.writeFileSync(setupDoneMarker(), new Date().toISOString() + "\n", "utf8");
}

function installCursorSkill() {
  const script = path.join(scriptsDir(), "install-cursor-skill.ps1");
  const source = payloadRoot();
  if (!fs.existsSync(script)) {
    return { ok: false, error: "install-cursor-skill.ps1 missing" };
  }
  const r = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      script,
      "-SkillSource",
      source,
    ],
    { encoding: "utf8", windowsHide: true, env: childEnv(), timeout: 120000 }
  );
  if (r.status !== 0) {
    return {
      ok: false,
      error: (r.stderr || r.stdout || `exit ${r.status}`).trim().slice(0, 400),
    };
  }
  return { ok: true, detail: (r.stdout || "").trim() };
}

function openSetupWindow() {
  if (setupWin && !setupWin.isDestroyed()) {
    setupWin.focus();
    return;
  }
  setupWin = new BrowserWindow({
    width: 480,
    height: 720,
    resizable: true,
    title: "Tiny Engineer Host Setup",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  setupWin.setMenuBarVisibility(false);
  setupWin.loadFile(path.join(__dirname, "first-run.html"));
  setupWin.on("closed", () => {
    setupWin = null;
    if (setupComplete()) {
      startJarvis().catch((e) => console.error(e));
    }
  });
}

function trayIcon() {
  // 16x16 green dot PNG as data URL → buffer
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAOklEQVQ4T2NkYGD4z0ABYBzVMKoBBgYGBkYGBgaG/wz/GRnoABgZGBj+MzAw/B+N0WgYjGoAAQMA6nQFAaz2l5IAAAAASUVORK5CYII=",
    "base64"
  );
  return nativeImage.createFromBuffer(png);
}

function rebuildTrayMenu() {
  if (!tray) return;
  refreshJarvisState();
  const auto = isAutostartEnabled();
  const menu = Menu.buildFromTemplate([
    {
      label: jarvisRunning ? "Jarvis: running" : "Jarvis: stopped",
      enabled: false,
    },
    { type: "separator" },
    {
      label: jarvisRunning ? "Stop Jarvis" : "Start Jarvis",
      click: () => {
        if (jarvisRunning) stopJarvis();
        else startJarvis().catch((e) => console.error(e));
      },
    },
    {
      label: "Open debug dashboard",
      click: () => openDashboard().catch((e) => console.error(e)),
    },
    {
      label: "Settings…",
      click: () => openSetupWindow(),
    },
    {
      label: "Install Cursor skill…",
      click: () => {
        const r = installCursorSkill();
        console.log(r.ok ? r.detail || "Cursor skill installed" : r.error);
      },
    },
    {
      label: auto ? "Autostart: on" : "Autostart: off",
      type: "checkbox",
      checked: auto,
      click: (item) => setAutostart(item.checked),
    },
    { type: "separator" },
    {
      label: "Quit",
      click: () => {
        stopJarvis();
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip(jarvisRunning ? "Tiny Engineer Host — Jarvis on" : "Tiny Engineer Host");
}

function createTray() {
  tray = new Tray(trayIcon());
  rebuildTrayMenu();
  tray.on("double-click", () => openDashboard().catch(() => {}));
}

function registerIpc() {
  ipcMain.handle("setup:get", () => ({
    env: readEnv(),
    autostart: isAutostartEnabled(),
    setupComplete: setupComplete(),
  }));

  ipcMain.handle("setup:checkDeps", () => checkDeps());

  ipcMain.handle("setup:save", (_e, data) => {
    try {
      if (!String(data?.TINY_ENGINEER_URL || "").trim()) {
        return { ok: false, error: "Robot URL is required" };
      }
      if (!String(data?.OPENAI_API_KEY || "").trim()) {
        return { ok: false, error: "OpenAI API key is required" };
      }
      writeEnv({
        TINY_ENGINEER_URL: data.TINY_ENGINEER_URL,
        TINY_ENGINEER_TOKEN: data.TINY_ENGINEER_TOKEN || "",
        OPENAI_API_KEY: data.OPENAI_API_KEY,
        ELEVENLABS_API_KEY: data.ELEVENLABS_API_KEY || "",
        ELEVENLABS_VOICE_ID: data.ELEVENLABS_VOICE_ID || "",
        TTS_PROVIDER:
          data.ELEVENLABS_API_KEY && data.ELEVENLABS_VOICE_ID ? "auto" : "openai",
      });
      if (typeof data.autostart === "boolean") setAutostart(data.autostart);
      if (data.installCursorSkill) {
        const cur = installCursorSkill();
        if (!cur.ok) return cur;
      }
      if (data.markDone) markSetupDone();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  });

  ipcMain.handle("setup:testSpeak", async (_e, text) => {
    const script = speakScript();
    if (!fs.existsSync(script)) {
      return { ok: false, error: "speak.ps1 missing from payload" };
    }
    const line = String(text || "Tiny Engineer Host is ready.").slice(0, 120);
    return await new Promise((resolve) => {
      const p = powershell(["-File", script, line, "talking"], { stdio: "pipe" });
      let err = "";
      p.stderr?.on("data", (d) => {
        err += d.toString();
      });
      p.on("exit", (code) => {
        if (code === 0) resolve({ ok: true });
        else resolve({ ok: false, error: err.trim() || `speak exited ${code}` });
      });
      p.on("error", (e) => resolve({ ok: false, error: String(e.message || e) }));
    });
  });

  ipcMain.handle("setup:close", () => {
    if (setupWin && !setupWin.isDestroyed()) setupWin.close();
    return { ok: true };
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (setupWin && !setupWin.isDestroyed()) setupWin.focus();
    else openDashboard().catch(() => {});
  });

  app.whenReady().then(async () => {
    ensureDataDir();
    registerIpc();
    createTray();
    await ensureDebugHub();

    if (!setupComplete()) {
      openSetupWindow();
    } else {
      try {
        await startJarvis();
      } catch (e) {
        console.error("startJarvis", e);
      }
    }

    setInterval(() => rebuildTrayMenu(), 15000);
  });

  app.on("window-all-closed", () => {
    // Stay in tray on Windows (do not app.quit()).
  });

  app.on("before-quit", () => {
    // Leave Jarvis running if user only quits... actually plan says tray quit stops Jarvis.
    // stopJarvis already called from Quit menu. If forced quit, leave PTT alone? Stop hub child only.
    if (hubProc && !hubProc.killed) {
      try {
        hubProc.kill();
      } catch {
        /* ignore */
      }
    }
  });
}
