/**
 * Play YouTube in the debug dashboard camera panel (embed).
 * Falls back to the default browser if the hub is down or no video id resolves.
 */
import { spawn } from "node:child_process";

const HUB_BASE = (
  process.env.TINY_ENGINEER_DEBUG_URL || "http://127.0.0.1:8766"
).replace(/\/$/, "");
const HUB_YT = HUB_BASE + "/youtube/play";

function openUri(uri) {
  return new Promise((resolve) => {
    const ps = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        `Start-Process ${JSON.stringify(uri)}`,
      ],
      { windowsHide: true }
    );
    ps.on("error", (e) =>
      resolve({ ok: false, error: e.message || "could not open URI" })
    );
    ps.on("close", (code) => {
      if (code === 0) resolve({ ok: true });
      else resolve({ ok: false, error: `open URI exit ${code}` });
    });
  });
}

/** @param {string} text */
export function extractYouTubeVideoId(text) {
  const t = String(text || "").trim();
  if (!t) return null;
  const patterns = [
    /(?:youtube\.com\/watch\?(?:[^#]*&)?v=|youtube\.com\/embed\/|youtu\.be\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{11})/i,
    /^([a-zA-Z0-9_-]{11})$/,
  ];
  for (const re of patterns) {
    const m = t.match(re);
    if (m?.[1]) return m[1];
  }
  return null;
}

/**
 * Resolve the first watchable video id for a search query (no API key).
 * @param {string} query
 * @returns {Promise<{ videoId: string|null, title: string|null }>}
 */
export async function resolveYouTubeVideo(query) {
  const q = String(query || "").trim();
  if (!q) return { videoId: null, title: null };
  const direct = extractYouTubeVideoId(q);
  if (direct) return { videoId: direct, title: null };

  const url =
    "https://www.youtube.com/results?" +
    new URLSearchParams({ search_query: q }).toString();
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { videoId: null, title: null };
    const html = await res.text();
    // Prefer renderer blocks that carry both videoId and title.
    const blockRe =
      /"videoRenderer":\{"videoId":"([a-zA-Z0-9_-]{11})"[^]{0,800}?"title":\{"runs":\[\{"text":"((?:\\.|[^"\\])*)"/g;
    let m = blockRe.exec(html);
    if (m) {
      return {
        videoId: m[1],
        title: m[2].replace(/\\u0026/g, "&").replace(/\\"/g, '"'),
      };
    }
    const ids = [...html.matchAll(/"videoId":"([a-zA-Z0-9_-]{11})"/g)].map(
      (x) => x[1]
    );
    const videoId = ids.find(Boolean) || null;
    return { videoId, title: null };
  } catch {
    return { videoId: null, title: null };
  }
}

async function playInDashboard({ videoId, query, title }) {
  try {
    const res = await fetch(HUB_YT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        videoId,
        query: query || "",
        title: title || "",
      }),
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return { ok: false, error: `hub ${res.status}` };
    const body = await res.json().catch(() => ({}));
    if (!body?.ok) return { ok: false, error: body?.error || "hub rejected" };
    return {
      ok: true,
      where: "dashboard",
      videoId: body.videoId || videoId,
      title: body.title || title || null,
      query: query || "",
      url: body.embedUrl || `https://www.youtube.com/embed/${videoId}`,
      hint: `Playing in the dashboard camera panel.`,
    };
  } catch (e) {
    return { ok: false, error: e?.message || "hub unreachable" };
  }
}

/**
 * @param {{ query?: string }} opts
 * @returns {Promise<{ ok: boolean, query?: string, url?: string, hint?: string, error?: string, videoId?: string, where?: string, title?: string|null }>}
 */
export async function playYouTube({ query } = {}) {
  const q = String(query || "").trim();
  if (!q) {
    const opened = await openUri("https://www.youtube.com/");
    if (!opened.ok) return { ok: false, error: opened.error || "open failed" };
    return {
      ok: true,
      query: "",
      url: "https://www.youtube.com/",
      where: "browser",
      hint: "Opened YouTube.",
    };
  }

  const resolved = await resolveYouTubeVideo(q);
  if (resolved.videoId) {
    const dash = await playInDashboard({
      videoId: resolved.videoId,
      query: q,
      title: resolved.title,
    });
    if (dash.ok) return dash;
  }

  // Fallback: browser search (or watch URL if we already have an id).
  const url = resolved.videoId
    ? `https://www.youtube.com/watch?v=${resolved.videoId}`
    : "https://www.youtube.com/results?" +
      new URLSearchParams({ search_query: q }).toString();
  const opened = await openUri(url);
  if (!opened.ok) return { ok: false, error: opened.error || "open failed" };
  return {
    ok: true,
    query: q,
    url,
    videoId: resolved.videoId || undefined,
    where: "browser",
    hint: resolved.videoId
      ? `Opened YouTube in the browser (dashboard unavailable).`
      : `Opened YouTube search for ${q}.`,
  };
}

export function looksLikeYouTubePlay(text) {
  const t = String(text || "");
  if (!t.trim()) return false;
  if (/\bon\s+youtube\b/i.test(t)) return true;
  if (/\byoutube\b/i.test(t) && /\b(play|watch|open|search|find|put on|show)\b/i.test(t)) {
    return true;
  }
  if (
    /\b(play|watch|open|show)\b.{0,60}\b(trailer|teaser|music video|official video|clip)\b/i.test(
      t
    )
  ) {
    return true;
  }
  if (/\b(trailer|teaser)\b/i.test(t) && /\b(play|watch|show|open|find)\b/i.test(t)) {
    return true;
  }
  return false;
}

/** Strip wake fluff / verbs into a YouTube search query. */
export function youtubeQueryFromText(text) {
  let q = String(text || "").trim();
  q = q.replace(
    /^(hey[\s,.\-!?]+)?(?:jarvis|jarviis|jarves|jarvey)[\s,.\-!]*/i,
    ""
  );
  q = q.replace(/\b(on\s+)?youtube\b/gi, " ");
  q = q.replace(/\b(please|now|for me)\b/gi, " ");
  q = q.replace(/^\s*(can you|could you|would you)\s+/i, "");
  q = q.replace(/^\s*(play|watch|open|put on|find|search|show)\s+/i, "");
  q = q.replace(/\s+/g, " ").trim();
  return q;
}

export const YOUTUBE_TOOL_DEF = {
  type: "function",
  function: {
    name: "play_youtube",
    description:
      "Play a YouTube video, trailer, teaser, clip, or music video in the Tiny Engineer debug dashboard camera panel (embedded player, overlays the webcam). Always call this for a new play request — it replaces any current video. Use this (not Spotify) whenever they say YouTube, trailer, teaser, or watch a video. Falls back to the browser if the dashboard is unavailable.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            'Video / trailer search text, e.g. "Doomsday trailer" or "Never Gonna Give You Up"',
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
};
