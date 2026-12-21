/**
 * make_3d_model: spoken description → Sculta-Pipe script → watertight 3D model.
 *
 * A designer LLM writes the script (prompted with Sculta's own SKILL.md and
 * `sculta spec` from the installed package), Sculta builds it in strict mode,
 * and errors go back to the designer for up to MODEL3D_ATTEMPTS tries. Each
 * build lands in its own folder under Documents\Jarvis 3D (GLB, STL, 3MF,
 * 4-view preview PNG, script, model.json) and shows in the "model3d" HUD panel.
 *
 * Env (%APPDATA%\tiny-engineer\env):
 *   MODEL3D_MODEL     designer model (default gpt-6.2-astra; gemini-* uses GEMINI_API_KEY)
 *   MODEL3D_ATTEMPTS  build attempts per request (default 3)
 *   MODEL3D_DIR       output root (default <Documents>\Jarvis 3D)
 */
import fs from "node:fs";
import path from "node:path";
import { execFile, spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_DIR = path.join(__dirname, "model3d", "node_modules", "sculta-3d");
const SCULTA_BIN = path.join(PKG_DIR, "bin", "sculta.mjs");
const DATA_DIR = path.join(process.env.APPDATA || "", "tiny-engineer");
const ENV_FILE = path.join(DATA_DIR, "env");
const LAST_FILE = path.join(DATA_DIR, "model3d-last.json");
const HUB = `http://127.0.0.1:${Number(process.env.TINY_ENGINEER_DEBUG_PORT || 8766)}`;
const DEFAULT_MODEL = "gpt-6.2-astra";
const OUTPUT_FORMATS = ["glb", "stl", "3mf"];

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

let rootCache = null;
/** Output root: MODEL3D_DIR, else the real (possibly OneDrive-redirected) Documents folder. */
export function model3dRoot() {
  if (rootCache) return rootCache;
  let root = env("MODEL3D_DIR", "");
  if (!root) {
    let docs = "";
    try {
      const r = spawnSync(
        "powershell.exe",
        ["-NoProfile", "-Command", "[Environment]::GetFolderPath('MyDocuments')"],
        { encoding: "utf8", windowsHide: true, timeout: 5000 }
      );
      docs = String(r.stdout || "").trim();
    } catch {}
    if (!docs) docs = path.join(process.env.USERPROFILE || "", "Documents");
    root = path.join(docs, "Jarvis 3D");
  }
  rootCache = root;
  return root;
}

/** Folder ids are plain names directly under the root — never paths. */
export function isModelId(id) {
  return typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(id) && !id.includes("..");
}

export function readModelMeta(id) {
  if (!isModelId(id)) return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(model3dRoot(), id, "model.json"), "utf8"));
  } catch {
    return null;
  }
}

export function listModels(limit = 24) {
  const root = model3dRoot();
  let dirs = [];
  try {
    dirs = fs
      .readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && isModelId(d.name))
      .map((d) => d.name);
  } catch {
    return [];
  }
  return dirs
    .map((id) => readModelMeta(id))
    .filter(Boolean)
    .sort((a, b) => String(b.created).localeCompare(String(a.created)))
    .slice(0, limit);
}

export const MODEL3D_TOOL_DEF = {
  type: "function",
  function: {
    name: "make_3d_model",
    description:
      "Design a 3D model from a spoken description (mechanical parts, brackets, enclosures, gears, mugs, toys, desk gadgets, simple sculptures) and show it in a rotating 3D viewer panel. Saves print-ready files in millimetres (GLB, STL, 3MF for the Bambu printer) to Documents\\Jarvis 3D. action make = a new model; edit = change the last model (make it taller, add holes, round the edges, change the color); show = reopen the viewer; folder = open the files in Explorer; slicer = open the last model's 3MF in the slicer (Bambu Studio) to print it; close = hide the viewer. Building takes about 10 to 40 seconds.",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["make", "edit", "show", "folder", "slicer", "close"],
          description: "default make",
        },
        request: {
          type: "string",
          description:
            "make: the full description in plain words with any sizes the user gave (e.g. 'a phone stand 80 mm wide with a 15 degree tilt and a cable slot'). edit: only the change.",
        },
        name: { type: "string", description: "short name for the model, 1 to 4 words" },
      },
      additionalProperties: false,
    },
  },
};

let guideCache = null;
/** Designer prompt: Sculta's language reference + recipes from the installed package. */
async function designerGuide() {
  if (guideCache) return guideCache;
  let skill = "";
  try {
    const raw = fs.readFileSync(path.join(PKG_DIR, "SKILL.md"), "utf8");
    const at = raw.indexOf("## 3.");
    skill = at >= 0 ? raw.slice(at) : raw;
  } catch {}
  let spec = "";
  try {
    const { stdout } = await execFileAsync(process.execPath, [SCULTA_BIN, "spec"], {
      windowsHide: true,
      timeout: 15000,
    });
    spec = String(stdout || "").trim();
  } catch {}
  guideCache = [
    "You are the 3D modeling engine behind a voice assistant. Write one Sculta-Pipe script for the requested object.",
    "",
    "Rules:",
    '- Start with units("mm"). Z is up. The object rests on z=0 (use z0=0 or align_z0(0)). Default to sensible real-world sizes when none are given.',
    "- Name the final visible parts (e.g. body, lid, stand); prefix helpers and cutters with _ so they stay out of the export.",
    "- Give every part a mat(...) with a fitting colour so the preview looks good.",
    "- It must pass strict mode: watertight, no non-manifold edges. Make cutters taller than what they cut and overlap joined solids by about 0.5 mm.",
    "- Prefer printable geometry: flat bottoms, walls at least 1.6 mm, segs=48 to 64 on visible round parts.",
    "- Keep it under about 80 lines. Use def macros and list comprehensions for repetition.",
    "- When editing, change only what was asked and keep everything else the same.",
    "- Reply with ONLY the script: no prose, no markdown fences.",
    "",
    "=== Language spec (sculta spec) ===",
    spec,
    "",
    "=== Guide and verified recipes ===",
    skill,
  ].join("\n");
  return guideCache;
}

function stripFences(text) {
  let s = String(text || "").trim();
  const fence = s.match(/```[a-zA-Z-]*\s*\n([\s\S]*?)```/);
  if (fence) s = fence[1];
  return s.trim();
}

async function callOpenAi(model, system, messages) {
  const key = env("OPENAI_API_KEY", "");
  if (!key) throw new Error("OPENAI_API_KEY missing");
  const body = {
    model,
    messages: [{ role: "system", content: system }, ...messages],
    max_completion_tokens: 8000,
    reasoning_effort: "low",
  };
  const post = (b) =>
    fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify(b),
      signal: AbortSignal.timeout(90_000),
    });
  let res = await post(body);
  if (res.status === 400) {
    // Non-reasoning models reject reasoning_effort.
    const text = await res.text();
    if (/reasoning_effort/i.test(text)) {
      delete body.reasoning_effort;
      res = await post(body);
    } else {
      throw new Error(`OpenAI 400: ${text.slice(0, 300)}`);
    }
  }
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = await res.json();
  return String(json?.choices?.[0]?.message?.content || "");
}

async function callGemini(model, system, messages) {
  const key = env("GEMINI_API_KEY", "");
  if (!key) throw new Error("GEMINI_API_KEY missing");
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content }],
        })),
        generationConfig: { maxOutputTokens: 8000 },
      }),
      signal: AbortSignal.timeout(90_000),
    }
  );
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const json = await res.json();
  return (json?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
}

async function askDesigner(messages) {
  const model = env("MODEL3D_MODEL", DEFAULT_MODEL);
  const system = await designerGuide();
  const text = /^gemini/i.test(model)
    ? await callGemini(model, system, messages)
    : await callOpenAi(model, system, messages);
  return { script: stripFences(text), model };
}

/** Strict build. Returns Sculta's JSON report (ok false + error on failure). */
async function buildScript(scriptPath, outBase, previewPath) {
  const outs = OUTPUT_FORMATS.map((ext) => `${outBase}.${ext}`).join(",");
  const args = [
    SCULTA_BIN,
    "eval",
    "--strict",
    "--critique",
    "--json",
    "--scene",
    "-o",
    outs,
    "--render",
    previewPath,
    "--size",
    "900",
    scriptPath,
  ];
  let stdout = "";
  let stderr = "";
  try {
    const r = await execFileAsync(process.execPath, args, {
      windowsHide: true,
      timeout: 60_000,
      maxBuffer: 8 * 1024 * 1024,
    });
    stdout = r.stdout;
    stderr = r.stderr;
  } catch (err) {
    stdout = err.stdout || "";
    stderr = err.stderr || String(err.message || err);
  }
  const line = String(stdout).trim().split(/\r?\n/).reverse().find((l) => l.startsWith("{"));
  try {
    return JSON.parse(line || "");
  } catch {
    return { ok: false, error: String(stderr || stdout || "sculta failed").trim().slice(0, 1200) };
  }
}

function slugify(s) {
  return (
    String(s || "model")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "model"
  );
}

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function failureText(report) {
  const bits = [report?.error, report?.text, ...(report?.warnings || [])].filter(Boolean);
  if (report?.lint && !report.lint.clean && report.lint.text) bits.push(report.lint.text);
  return bits.join("\n").slice(0, 1500) || "build failed";
}

async function notifyHub(payload) {
  try {
    await fetch(`${HUB}/model3d/notify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(2500),
    });
  } catch {}
}

async function openViewer() {
  try {
    const res = await fetch(`${HUB}/panel/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "model3d" }),
      signal: AbortSignal.timeout(8000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function closeViewer() {
  try {
    const res = await fetch(`${HUB}/panel/close`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "model3d" }),
      signal: AbortSignal.timeout(2500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function openModelFolder(id) {
  const dir = isModelId(id) ? path.join(model3dRoot(), id) : model3dRoot();
  fs.mkdirSync(dir, { recursive: true });
  const child = spawn("explorer.exe", [dir], { detached: true, stdio: "ignore", windowsHide: false });
  child.unref();
  return dir;
}

/** Open a built file with its default app (3MF → Bambu Studio / slicer). */
export function openModelFile(id, fmt = "3mf") {
  const meta = readModelMeta(id);
  const file = meta?.files?.[fmt];
  if (!file) return { ok: false, error: `no ${fmt} file for that model` };
  const full = path.join(model3dRoot(), id, file);
  const child = spawn(process.env.ComSpec || "cmd.exe", ["/c", "start", '""', full], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
  return { ok: true, file };
}

function readLast() {
  try {
    const last = JSON.parse(fs.readFileSync(LAST_FILE, "utf8"));
    return last?.id ? readModelMeta(last.id) : null;
  } catch {
    return null;
  }
}

function fmtSize(size) {
  if (!Array.isArray(size) || size.length < 3) return null;
  return size.map((n) => Math.round(Number(n) || 0)).join(" × ") + " mm";
}

/** Merge per-part bboxes into one overall size. */
function sceneSize(parts) {
  const list = Object.values(parts || {});
  if (!list.length) return null;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of list) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], Number(p.bbox_min?.[i]) || 0);
      max[i] = Math.max(max[i], Number(p.bbox_max?.[i]) || 0);
    }
  }
  return max.map((v, i) => v - min[i]);
}

async function makeModel({ request, name, edit }) {
  if (!fs.existsSync(SCULTA_BIN)) {
    return { ok: false, error: "Sculta is not installed (run npm install in brain/model3d)" };
  }
  const base = edit ? readLast() : null;
  if (edit && !base) return { ok: false, error: "no previous model to edit — make one first" };
  const req = String(request || "").trim();
  if (!req) return { ok: false, error: "missing request: describe what to model" };

  const title = String(name || "").trim() || (edit ? base.name : req.split(/\s+/).slice(0, 4).join(" "));
  const slug = slugify(title);
  const id = `${stamp()}-${slug}`;
  const dir = path.join(model3dRoot(), id);
  fs.mkdirSync(dir, { recursive: true });

  await notifyHub({ state: "building", id, name: title, request: req });
  void openViewer();

  const messages = edit
    ? [
        {
          role: "user",
          content: `Current model "${base.name}" script:\n${base.script}\n\nChange: ${req}\nReturn the full updated script.`,
        },
      ]
    : [{ role: "user", content: `Model this: ${req}` }];

  const attempts = Math.max(1, Math.min(5, Number(env("MODEL3D_ATTEMPTS", "3")) || 3));
  const started = Date.now();
  let report = null;
  let script = "";
  let usedModel = "";
  let tries = 0;
  for (tries = 1; tries <= attempts; tries++) {
    let reply;
    try {
      reply = await askDesigner(messages);
    } catch (err) {
      report = { ok: false, error: String(err?.message || err) };
      break;
    }
    script = reply.script;
    usedModel = reply.model;
    const scriptPath = path.join(dir, `${slug}.sculta`);
    fs.writeFileSync(scriptPath, script, "utf8");
    report = await buildScript(scriptPath, path.join(dir, slug), path.join(dir, "preview.png"));
    if (report?.ok) break;
    messages.push({ role: "assistant", content: script });
    messages.push({
      role: "user",
      content: `Sculta rejected it:\n${failureText(report)}\nFix the problem and return the full corrected script.`,
    });
  }

  if (!report?.ok) {
    const error = failureText(report);
    fs.writeFileSync(
      path.join(dir, "model.json"),
      JSON.stringify({ id, name: title, request: req, ok: false, error, created: new Date().toISOString() }, null, 2)
    );
    await notifyHub({ state: "failed", id, name: title, error: error.slice(0, 300) });
    return { ok: false, error: `could not build a valid model after ${Math.min(tries, attempts)} tries: ${error.slice(0, 300)}` };
  }

  const parts = report.parts || {};
  const size = sceneSize(parts);
  const volume = Object.values(parts).reduce((sum, p) => sum + (Number(p.volume) || 0), 0);
  const files = Object.fromEntries(
    [...OUTPUT_FORMATS.map((ext) => [ext, `${slug}.${ext}`]), ["preview", "preview.png"], ["script", `${slug}.sculta`]].filter(
      ([, f]) => fs.existsSync(path.join(dir, f))
    )
  );
  const meta = {
    id,
    ok: true,
    name: title,
    request: req,
    editOf: edit ? base.id : null,
    created: new Date().toISOString(),
    designer: usedModel,
    attempts: tries,
    buildMs: Date.now() - started,
    unit: "mm",
    size,
    volumeMm3: volume,
    parts: Object.entries(parts).map(([pname, p]) => ({
      name: pname,
      size: p.size,
      watertight: Boolean(p.watertight),
      faces: p.faces,
    })),
    lint: report.lint?.clean === false ? report.lint.text : null,
    files,
    script,
  };
  fs.writeFileSync(path.join(dir, "model.json"), JSON.stringify(meta, null, 2));
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(LAST_FILE, JSON.stringify({ id }, null, 2));
  await notifyHub({ state: "ready", id, name: title });

  return {
    ok: true,
    name: title,
    edited: Boolean(edit),
    size: fmtSize(size),
    parts: meta.parts.map((p) => p.name),
    volume_cm3: Math.round(volume / 100) / 10,
    watertight: meta.parts.every((p) => p.watertight),
    attempts: tries,
    files: Object.keys(files),
    saved_in: "Documents\\Jarvis 3D (do not read the path aloud)",
    shown: "3D viewer panel",
  };
}

export async function runModel3d(args = {}) {
  const action = String(args.action || "make").toLowerCase();
  try {
    if (action === "close") {
      return (await closeViewer()) ? { ok: true, closed: true } : { ok: false, error: "viewer not open" };
    }
    if (action === "show") {
      const opened = await openViewer();
      return opened ? { ok: true, shown: true, latest: readLast()?.name || null } : { ok: false, error: "debug hub unreachable" };
    }
    if (action === "folder") {
      openModelFolder(readLast()?.id || "");
      return { ok: true, opened: "Jarvis 3D folder" };
    }
    if (action === "slicer") {
      const last = readLast();
      if (!last) return { ok: false, error: "no model yet — make one first" };
      const r = openModelFile(last.id, "3mf");
      return r.ok ? { ok: true, opened: `${last.name} in the slicer` } : r;
    }
    return await makeModel({ request: args.request, name: args.name, edit: action === "edit" });
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}
