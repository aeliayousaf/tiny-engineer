/**
 * open_path: open a file or folder on the PC by path, folder nickname, or by
 * searching for it by name ("my latest screenshot", "the budget spreadsheet").
 *
 * Safety: never launches programs or scripts (exe, bat, ps1, lnk ... are
 * refused), never touches network paths, and only opens things that exist.
 * Reading, moving or deleting files is out of scope on purpose.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HOME = os.homedir();
const ENV_FILE = path.join(process.env.APPDATA || "", "tiny-engineer", "env");

/** Extensions that run code when opened. Refused. */
const BLOCKED_EXT = new Set([
  ".exe", ".com", ".bat", ".cmd", ".ps1", ".psm1", ".vbs", ".vbe", ".js", ".jse", ".wsf", ".wsh",
  ".msi", ".msp", ".scr", ".pif", ".lnk", ".url", ".hta", ".jar", ".reg", ".cpl", ".dll", ".sys",
  ".appref-ms", ".application", ".gadget", ".msc", ".sh",
]);

/** Folders never worth descending into when searching. */
const SKIP_DIRS = new Set([
  "node_modules", ".git", ".svn", ".hg", "appdata", "$recycle.bin", "system volume information",
  "windows", "program files", "program files (x86)", "programdata", ".cache", ".npm", ".cursor",
  "__pycache__", ".venv", "venv", "dist", "build", ".next", "target", "library",
]);

const TYPE_WORDS = {
  pdf: [".pdf"],
  spreadsheet: [".xlsx", ".xls", ".csv", ".ods"],
  excel: [".xlsx", ".xls", ".csv"],
  word: [".docx", ".doc", ".rtf", ".odt"],
  document: [".docx", ".doc", ".pdf", ".txt", ".rtf", ".odt"],
  powerpoint: [".pptx", ".ppt"],
  presentation: [".pptx", ".ppt", ".key"],
  slides: [".pptx", ".ppt"],
  image: [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".heic"],
  picture: [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".heic"],
  photo: [".jpg", ".jpeg", ".png", ".heic", ".webp"],
  screenshot: [".png", ".jpg", ".jpeg"],
  video: [".mp4", ".mov", ".mkv", ".avi", ".webm"],
  movie: [".mp4", ".mov", ".mkv", ".avi"],
  song: [".mp3", ".wav", ".flac", ".m4a", ".ogg"],
  music: [".mp3", ".wav", ".flac", ".m4a", ".ogg"],
  audio: [".mp3", ".wav", ".flac", ".m4a", ".ogg"],
  text: [".txt", ".md", ".log"],
  zip: [".zip", ".7z", ".rar"],
  model: [".3mf", ".stl", ".step", ".stp", ".obj", ".f3d"],
};
/** Type words that also appear in file names (screenshot, music...) match either way. */
const NAME_ALSO = new Set(["screenshot", "model", "music", "song", "video", "photo", "image", "picture"]);
const STOP = new Set([
  "the", "a", "an", "my", "me", "of", "in", "on", "from", "to", "for", "and", "file", "files", "folder",
  "directory", "please", "open", "show", "find", "that", "this", "one", "named", "called", "latest",
  "newest", "recent", "last", "new", "most", "recently", "downloaded", "saved", "made", "created",
]);
const NEWEST_WORDS = /\b(latest|newest|recent|recently|last|most recent|just)\b/i;

function knownFolders() {
  const oneDrive = process.env.OneDrive || path.join(HOME, "OneDrive");
  const f = {
    home: HOME,
    desktop: path.join(HOME, "Desktop"),
    documents: path.join(HOME, "Documents"),
    downloads: path.join(HOME, "Downloads"),
    pictures: path.join(HOME, "Pictures"),
    screenshots: path.join(HOME, "Pictures", "Screenshots"),
    videos: path.join(HOME, "Videos"),
    music: path.join(HOME, "Music"),
    onedrive: oneDrive,
    temp: os.tmpdir(),
  };
  return Object.fromEntries(Object.entries(f).filter(([, p]) => fs.existsSync(p)));
}

const ALIASES = {
  desktop: "desktop",
  documents: "documents",
  "my documents": "documents",
  docs: "documents",
  downloads: "downloads",
  download: "downloads",
  "downloads folder": "downloads",
  pictures: "pictures",
  photos: "pictures",
  images: "pictures",
  screenshots: "screenshots",
  "screenshot folder": "screenshots",
  videos: "videos",
  movies: "videos",
  music: "music",
  home: "home",
  "user folder": "home",
  onedrive: "onedrive",
  temp: "temp",
};

function aliasFolder(text) {
  const key = String(text || "")
    .toLowerCase()
    .replace(/\b(the|my|folder|directory)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const id = ALIASES[key] || ALIASES[String(text || "").toLowerCase().trim()];
  return id ? knownFolders()[id] || null : null;
}

function extraRoots() {
  let raw = process.env.OPEN_PATH_ROOTS || "";
  if (!raw && fs.existsSync(ENV_FILE)) {
    for (const line of fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*OPEN_PATH_ROOTS\s*=\s*(.*)\s*$/);
      if (m) raw = m[1].trim().replace(/^"|"$/g, "");
    }
  }
  return raw
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s && fs.existsSync(s));
}

function defaultRoots() {
  const k = knownFolders();
  const roots = [k.desktop, k.documents, k.downloads, k.pictures, k.videos, k.music, k.onedrive, ...extraRoots()];
  return [...new Set(roots.filter(Boolean))];
}

function isUnc(p) {
  return /^\\\\/.test(p) || /^\/\//.test(p);
}

function parseQuery(q) {
  const raw = String(q || "").toLowerCase();
  const tokens = [];
  const exts = new Set();
  for (const w of raw.split(/[^a-z0-9.+#_-]+/).filter(Boolean)) {
    if (STOP.has(w)) continue;
    const t = w.replace(/\.$/, "");
    if (/^\.[a-z0-9]{1,6}$/.test(t)) {
      exts.add(t);
      continue;
    }
    const singular = t.endsWith("s") && t.length > 3 ? t.slice(0, -1) : t;
    if (TYPE_WORDS[singular]) {
      for (const e of TYPE_WORDS[singular]) exts.add(e);
      if (NAME_ALSO.has(singular)) tokens.push({ word: singular, orExt: TYPE_WORDS[singular] });
      continue;
    }
    tokens.push({ word: t });
  }
  return { tokens, exts, newest: NEWEST_WORDS.test(raw) };
}

function matchScore(entry, query) {
  const name = entry.name.toLowerCase();
  const ext = path.extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  let score = 0;
  for (const t of query.tokens) {
    if (name.includes(t.word)) {
      score += stem === t.word ? 3 : 2;
    } else if (t.orExt && t.orExt.includes(ext)) {
      score += 1;
    } else {
      return 0;
    }
  }
  if (query.exts.size) {
    if (!query.exts.has(ext)) return 0;
    score += 1;
  }
  return query.tokens.length || query.exts.size ? score + 1 : 1;
}

function search(roots, query, kind, { maxDepth = 5, maxEntries = 120000, budgetMs = 4500 } = {}) {
  const t0 = Date.now();
  const hits = [];
  let seen = 0;
  const queue = roots.map((r) => ({ dir: r, depth: 0 }));
  while (queue.length) {
    const { dir, depth } = queue.shift();
    if (Date.now() - t0 > budgetMs || seen > maxEntries) break;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      seen += 1;
      const full = path.join(dir, e.name);
      const isDir = e.isDirectory();
      if (isDir) {
        if (depth < maxDepth && !SKIP_DIRS.has(e.name.toLowerCase()) && !e.name.startsWith(".")) {
          queue.push({ dir: full, depth: depth + 1 });
        }
        if (kind === "file") continue;
      } else {
        if (kind === "folder") continue;
        if (BLOCKED_EXT.has(path.extname(e.name).toLowerCase())) continue;
      }
      const score = matchScore(e, query);
      if (!score) continue;
      let mtime = 0;
      try {
        mtime = fs.statSync(full).mtimeMs;
      } catch {
        /* ignore */
      }
      hits.push({ full, name: e.name, isDir, score, mtime, depth });
    }
  }
  hits.sort((a, b) =>
    query.newest ? b.mtime - a.mtime || b.score - a.score : b.score - a.score || a.depth - b.depth || b.mtime - a.mtime
  );
  return { hits, seen, ms: Date.now() - t0 };
}

function newestIn(dir, kind) {
  let best = null;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory() ? kind === "file" : kind === "folder") continue;
      if (!e.isDirectory() && BLOCKED_EXT.has(path.extname(e.name).toLowerCase())) continue;
      const full = path.join(dir, e.name);
      const mtime = fs.statSync(full).mtimeMs;
      if (!best || mtime > best.mtime) best = { full, name: e.name, isDir: e.isDirectory(), mtime, score: 1, depth: 0 };
    }
  } catch {
    /* ignore */
  }
  return best;
}

function launch(target, reveal) {
  return new Promise((resolve) => {
    try {
      const args = reveal ? [`/select,${target}`] : [target];
      const child = spawn("explorer.exe", args, { detached: true, stdio: "ignore", windowsHide: false });
      child.on("error", () => resolve(false));
      child.unref();
      setTimeout(() => resolve(true), 300);
    } catch {
      resolve(false);
    }
  });
}

function describe(hit) {
  return {
    name: hit.name,
    type: hit.isDir ? "folder" : path.extname(hit.name).replace(".", "") || "file",
    in: path.basename(path.dirname(hit.full)),
    modified: hit.mtime ? new Date(hit.mtime).toISOString().slice(0, 16).replace("T", " ") : undefined,
  };
}

export async function runOpenPath(args = {}) {
  const kind = ["file", "folder"].includes(args.kind) ? args.kind : "any";
  const reveal = args.reveal === true;
  let pathArg = String(args.path || "").trim().replace(/^"|"$/g, "");
  let queryText = String(args.query || "").trim();

  if (pathArg && isUnc(pathArg)) return { ok: false, error: "network paths are not allowed" };

  // 1) Exact target: folder nickname or an existing absolute path.
  let target = null;
  if (pathArg) {
    target = aliasFolder(pathArg);
    if (!target && path.isAbsolute(pathArg) && fs.existsSync(pathArg)) target = path.resolve(pathArg);
    if (!target && !queryText) queryText = pathArg; // not a real path: treat it as words to search for
  }

  let hit = null;
  let others = [];
  let searched = null;
  if (!target) {
    if (!queryText) return { ok: false, error: "give a path, a folder name like downloads, or words to search for" };
    const q = parseQuery(queryText);
    const whereArg = String(args.where || "").trim();
    let roots = defaultRoots();
    if (whereArg) {
      const w = aliasFolder(whereArg) || (path.isAbsolute(whereArg) && fs.existsSync(whereArg) ? whereArg : null);
      if (w && !isUnc(w)) roots = [w];
    }
    if (!q.tokens.length && !q.exts.size && roots.length === 1 && (q.newest || NEWEST_WORDS.test(queryText))) {
      const n = newestIn(roots[0], kind);
      hit = n;
    } else {
      const r = search(roots, q, kind);
      searched = { scanned: r.seen, ms: r.ms };
      if (r.hits.length) {
        hit = r.hits[0];
        others = r.hits.slice(1, 4);
      }
    }
    if (!hit) {
      return {
        ok: false,
        error: `nothing found for "${queryText}"`,
        searched: roots.map((r) => path.basename(r) || r),
        hint: "Ask for a more specific name, or say which folder to look in.",
      };
    }
    target = hit.full;
  }

  let isDir = false;
  try {
    isDir = fs.statSync(target).isDirectory();
  } catch {
    return { ok: false, error: "that path does not exist" };
  }
  if (!isDir && BLOCKED_EXT.has(path.extname(target).toLowerCase())) {
    return {
      ok: false,
      error: `I don't open ${path.extname(target)} files because they can run programs. I can show it in its folder instead.`,
      can_reveal: true,
    };
  }

  // dryRun is for tests only (not in the tool schema): resolve but do not open.
  const opened = args.dryRun === true ? true : await launch(target, reveal && !isDir);
  if (!opened) return { ok: false, error: "could not open it" };
  const shown = hit || { full: target, name: path.basename(target) || target, isDir, mtime: 0 };
  return {
    ok: true,
    dry_run_path: args.dryRun === true ? target : undefined,
    opened: shown.name,
    type: isDir ? "folder" : path.extname(shown.name).replace(".", "") || "file",
    in: path.basename(path.dirname(target)) || undefined,
    revealed: reveal && !isDir ? true : undefined,
    other_matches: others.length ? others.map(describe) : undefined,
    searched,
    note: "Say the file or folder name briefly. Never read out the full path.",
  };
}

export const OPEN_PATH_TOOL_DEF = {
  type: "function",
  function: {
    name: "open_path",
    description:
      'Open a file or folder on the user\'s PC in its default app (File Explorer for folders). Use for "open my Downloads folder", "open the latest screenshot", "open the budget spreadsheet", "open my resume pdf". Give path for an exact location or folder nickname (downloads, documents, desktop, pictures, screenshots, videos, music, home), or query with words from the name (it searches common folders; "latest/newest" picks the most recently changed match). It never runs programs or scripts. For apps use open_app instead.',
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Exact absolute path, or a folder nickname like downloads / documents / desktop / pictures / screenshots.",
        },
        query: {
          type: "string",
          description: 'Words to search for in file or folder names, e.g. "latest screenshot", "budget spreadsheet", "resume pdf".',
        },
        where: {
          type: "string",
          description: "Optional folder nickname or absolute path to limit the search, e.g. downloads.",
        },
        kind: { type: "string", enum: ["file", "folder", "any"], description: "Limit matches to files or folders." },
        reveal: {
          type: "boolean",
          description: "True to show the file selected in its folder instead of opening it.",
        },
      },
      additionalProperties: false,
    },
  },
};
