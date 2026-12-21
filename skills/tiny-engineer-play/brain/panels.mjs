/**
 * Allowlisted Tiny Engineer HUD satellite panels (frameless WebView2).
 * Opened via debug-hub POST /panel/open and voice deploy_panel.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OPEN_WINDOW_PS1 = path.join(
  __dirname,
  "..",
  "scripts",
  "open-debug-window.ps1"
);
const DATA_DIR = path.join(process.env.APPDATA || "", "tiny-engineer");

/** @type {Record<string, { title: string, url: string, aliases?: string[] }>} */
export const PANEL_CATALOG = {
  instagram: {
    title: "Tiny Engineer · Instagram",
    url: "https://www.instagram.com/",
    aliases: ["insta", "ig"],
  },
  x: {
    title: "Tiny Engineer · X",
    url: "https://x.com/",
    aliases: ["twitter", "tweet"],
  },
  facebook: {
    title: "Tiny Engineer · Facebook",
    url: "https://www.facebook.com/",
    aliases: ["fb"],
  },
  youtube: {
    title: "Tiny Engineer · YouTube",
    url: "https://www.youtube.com/",
    aliases: ["yt"],
  },
  discord: {
    title: "Tiny Engineer · Discord",
    url: "https://discord.com/app",
  },
  reddit: {
    title: "Tiny Engineer · Reddit",
    url: "https://www.reddit.com/",
  },
  gmail: {
    title: "Tiny Engineer · Gmail",
    url: "https://mail.google.com/",
    aliases: ["email", "mail", "googlemail"],
  },
  github: {
    title: "Tiny Engineer · GitHub",
    url: "https://github.com/",
  },
  twitch: {
    title: "Tiny Engineer · Twitch",
    url: "https://www.twitch.tv/",
  },
  tiktok: {
    title: "Tiny Engineer · TikTok",
    url: "https://www.tiktok.com/",
  },
  linkedin: {
    title: "Tiny Engineer · LinkedIn",
    url: "https://www.linkedin.com/",
  },
  whatsapp: {
    title: "Tiny Engineer · WhatsApp",
    url: "https://web.whatsapp.com/",
  },
  netflix: {
    title: "Tiny Engineer · Netflix",
    url: "https://www.netflix.com/",
  },
  spotify: {
    title: "Tiny Engineer · Spotify",
    url: "https://open.spotify.com/",
  },
  chrome: {
    title: "Tiny Engineer · Chrome",
    url: "https://www.google.com/",
    aliases: ["browser", "google"],
  },
  printer: {
    title: "Tiny Engineer · Printer",
    // Local hub page embeds Bambu LAN camera via go2rtc MJPEG.
    url: "http://127.0.0.1:8766/bambu-camera",
    aliases: ["bambu", "x2d", "3dprinter", "3d-printer"],
  },
  model3d: {
    title: "Tiny Engineer · 3D Model",
    // Local hub page: latest Sculta build in a rotating GLB viewer.
    url: "http://127.0.0.1:8766/model3d",
    aliases: ["3d model", "3dmodel", "3d-model", "model", "modelviewer", "sculta"],
  },
};

export function panelCatalogIds() {
  return Object.keys(PANEL_CATALOG);
}

/** Short spoken list for "deploy what?" prompts. */
export function panelCatalogSpeakList() {
  return "Instagram, X, YouTube, Discord, Facebook, Reddit, Gmail, GitHub, Twitch, TikTok, LinkedIn, WhatsApp, Netflix, Spotify, Chrome, the printer feed, or the 3D model viewer";
}

const ALIAS_TO_ID = (() => {
  /** @type {Record<string, string>} */
  const map = {};
  for (const [id, meta] of Object.entries(PANEL_CATALOG)) {
    map[id] = id;
    for (const a of meta.aliases || []) map[String(a).toLowerCase()] = id;
  }
  return map;
})();

export function normalizePanelId(raw) {
  const key = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "");
  return ALIAS_TO_ID[key] || null;
}

export function resolvePanel(id, urlOverride = "") {
  const nid = normalizePanelId(id);
  if (!nid) return { ok: false, error: `unknown panel "${id}"` };
  const meta = PANEL_CATALOG[nid];
  let url =
    nid === "printer"
      ? `${panelHubBase()}/bambu-camera`
      : nid === "model3d"
        ? `${panelHubBase()}/model3d`
        : meta.url;
  const override = String(urlOverride || "").trim();
  if (override) {
    if (nid !== "chrome") {
      return {
        ok: false,
        error: "custom url only allowed for chrome/browser panel",
      };
    }
    let u;
    try {
      u = new URL(override);
    } catch {
      return { ok: false, error: "invalid url" };
    }
    if (u.protocol !== "https:") {
      return { ok: false, error: "url must be https" };
    }
    url = u.toString();
  }
  return {
    ok: true,
    id: nid,
    title: meta.title,
    url,
  };
}

export function panelCloseFlagPath(id) {
  const nid = normalizePanelId(id);
  if (!nid) return null;
  return path.join(DATA_DIR, `panel-${nid}.close`);
}

/** Best-effort: mutex name exists only while the panel process holds it. */
export function isPanelMutexHeld(id) {
  const nid = normalizePanelId(id);
  if (!nid) return false;
  // On Windows we cannot query a named mutex without trying to open it.
  // Presence of settings file after a session is not proof of running.
  // Hub tracks spawns it started this process; callers may pass that set.
  return false;
}

export function listPanelCatalog(openIds = []) {
  const open = new Set((openIds || []).map((x) => normalizePanelId(x)).filter(Boolean));
  return Object.entries(PANEL_CATALOG).map(([id, meta]) => ({
    id,
    title: meta.title,
    url: meta.url,
    aliases: meta.aliases || [],
    open: open.has(id),
  }));
}

export function spawnPanelWindow({ id, url, title }) {
  if (!fs.existsSync(OPEN_WINDOW_PS1)) {
    return {
      ok: false,
      error: `open-debug-window.ps1 missing: ${OPEN_WINDOW_PS1}`,
    };
  }
  // Direct node spawn / Start-Process of the WinForms script never boots when
  // launched from the hidden hub process. `cmd /c start "" …` creates a real
  // interactive GUI process. Do not pass -Title with spaces — derive from -Panel.
  const psexe = process.env.SystemRoot
    ? path.join(
        process.env.SystemRoot,
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe"
      )
    : "powershell.exe";
  const comspec = process.env.ComSpec || "cmd.exe";
  try {
    const child = spawn(
      comspec,
      [
        "/c",
        "start",
        '""',
        psexe,
        "-STA",
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-WindowStyle",
        "Hidden",
        "-File",
        OPEN_WINDOW_PS1,
        "-Panel",
        id,
        "-Url",
        url,
      ],
      {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      }
    );
    child.unref();
    return { ok: true, id, title, url, pid: child.pid || null };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

export function requestPanelClose(id) {
  const nid = normalizePanelId(id);
  if (!nid) return { ok: false, error: `unknown panel "${id}"` };
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const flag = panelCloseFlagPath(nid);
    fs.writeFileSync(flag, new Date().toISOString(), "utf8");
    return { ok: true, id: nid, closing: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

/** Hub URL for brain → panel API (loopback). */
export function panelHubBase() {
  const port = Number(process.env.TINY_ENGINEER_DEBUG_PORT || 8766);
  return `http://127.0.0.1:${port}`;
}

export async function deployPanelRemote({ id, url = "" } = {}) {
  const resolved = resolvePanel(id, url);
  if (!resolved.ok) return resolved;
  try {
    // Printer may kick off go2rtc in the background; keep this short so voice
    // can confirm the HUD opened. Bridge readiness lives on the panel page.
    const res = await fetch(`${panelHubBase()}/panel/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: resolved.id, url: url || undefined }),
      signal: AbortSignal.timeout(8000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body?.ok === false) {
      return {
        ok: false,
        error: body?.error || `hub HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      id: resolved.id,
      title: resolved.title,
      url: resolved.url,
      label: resolved.title,
      ...body,
    };
  } catch (err) {
    return {
      ok: false,
      error: String(err?.message || err || "debug hub unreachable"),
    };
  }
}

export async function closePanelRemote(id) {
  const nid = normalizePanelId(id);
  if (!nid) return { ok: false, error: `unknown panel "${id}"` };
  try {
    const res = await fetch(`${panelHubBase()}/panel/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: nid }),
      signal: AbortSignal.timeout(2500),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body?.ok === false) {
      return {
        ok: false,
        error: body?.error || `hub HTTP ${res.status}`,
      };
    }
    return { ok: true, id: nid, label: `closed ${nid}`, ...body };
  } catch (err) {
    return {
      ok: false,
      error: String(err?.message || err || "debug hub unreachable"),
    };
  }
}

/** STT often says "three d" / "3-d" instead of "3d". */
function normalizePanelSpeech(text) {
  return String(text || "")
    .replace(/\b(?:three[\s-]*d(?:imensional)?|3[\s-]*d)\b/gi, "3d")
    .replace(/\byou\s*tubes?\b/gi, "youtube")
    .replace(/\bwhats\s*apps?\b/gi, "whatsapp")
    .replace(/\bgit\s*hubs?\b/gi, "github")
    .replace(/\blinked\s*ins?\b/gi, "linkedin")
    .replace(/\btik\s*toks?\b/gi, "tiktok")
    .replace(/\binsta\s*grams?\b/gi, "instagram")
    .replace(/\bface\s*books?\b/gi, "facebook")
    .replace(/\bnet\s*flix\b/gi, "netflix")
    .replace(/\bspot\s*ify\b/gi, "spotify");
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** All catalog ids + aliases, longest first (so "instagram" wins over "ig"). */
function panelSpeechKeys() {
  /** @type {{ id: string, key: string }[]} */
  const keys = [];
  for (const [id, meta] of Object.entries(PANEL_CATALOG)) {
    keys.push({ id, key: id });
    for (const a of meta.aliases || []) {
      keys.push({ id, key: String(a).toLowerCase() });
    }
  }
  keys.sort((a, b) => b.key.length - a.key.length || a.key.localeCompare(b.key));
  return keys;
}

export function looksLikeDeployPanel(text) {
  const t = normalizePanelSpeech(text);
  // "Deploy" always means HUD panel (not native open_app).
  if (/\bdeploy\b/i.test(t)) return true;
  if (
    /\b(open|launch|show)\s+(the\s+|my\s+)?((3d\s+)?printer(\s+(feed|feet|camera|cam|liveview|live\s*view))?|bambu|x2d)(\s+(panel|window|hud))?\b/i.test(
      t
    )
  ) {
    return true;
  }
  // "open/launch Instagram panel" (and other catalog apps) → HUD, not OS app.
  for (const { key } of panelSpeechKeys()) {
    if (key === "google") continue; // "open google" is ambiguous; require deploy
    const re = new RegExp(
      `\\b(open|launch|show)\\s+(the\\s+|my\\s+)?${escapeRegExp(key)}(\\s+(panel|window|hud))?\\b`,
      "i"
    );
    if (re.test(t)) return true;
  }
  return false;
}

export function looksLikeClosePanel(text) {
  const t = normalizePanelSpeech(text);
  if (
    /\b(close|dismiss)\s+(the\s+|my\s+)?((3d\s+)?printer(\s+(feed|feet|camera|cam|panel|window))?|bambu|x2d)\b/i.test(
      t
    )
  ) {
    return true;
  }
  for (const { key } of panelSpeechKeys()) {
    const re = new RegExp(
      `\\b(close|dismiss)\\s+(the\\s+|my\\s+)?${escapeRegExp(key)}(\\s+(panel|window|hud))?\\b`,
      "i"
    );
    if (re.test(t)) return true;
  }
  return false;
}

export function panelIdFromSpeech(text) {
  const t = normalizePanelSpeech(text);
  if (/\b(bambu|x2d|(3d\s+)?printer)\b/i.test(t)) {
    return "printer";
  }
  for (const { id, key } of panelSpeechKeys()) {
    const re = new RegExp(`\\b${escapeRegExp(key)}\\b`, "i");
    if (re.test(t)) return id;
  }
  return null;
}

export function httpsUrlFromSpeech(text) {
  const m = String(text || "").match(/https:\/\/[^\s"'<>]+/i);
  if (!m) return "";
  try {
    const u = new URL(m[0].replace(/[.,;]+$/, ""));
    if (u.protocol !== "https:") return "";
    return u.toString();
  } catch {
    return "";
  }
}

export const PANEL_TOOL_DEFS = [
  {
    type: "function",
    function: {
      name: "deploy_panel",
      description:
        "Open a Tiny Engineer frameless HUD panel window for a web app (Instagram, X, YouTube, Discord, etc.) or the Bambu printer camera. Use whenever the user says deploy <app>, or open/launch <app> panel.",
      parameters: {
        type: "object",
        properties: {
          id: {
            type: "string",
            enum: panelCatalogIds(),
            description:
              "Panel id (twitter→x, browser/google→chrome, bambu/x2d/3d printer→printer, yt→youtube, ig→instagram)",
          },
          url: {
            type: "string",
            description:
              "Optional https URL for chrome/browser panel only",
          },
        },
        required: ["id"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "close_panel",
      description: "Close a Tiny Engineer HUD panel window by id.",
      parameters: {
        type: "object",
        properties: {
          id: {
            type: "string",
            enum: panelCatalogIds(),
          },
        },
        required: ["id"],
        additionalProperties: false,
      },
    },
  },
];

export async function runPanelTool(name, args = {}) {
  if (name === "deploy_panel") {
    return deployPanelRemote({
      id: args.id,
      url: args.url || "",
    });
  }
  if (name === "close_panel") {
    return closePanelRemote(args.id);
  }
  return { ok: false, error: `unknown panel tool ${name}` };
}
