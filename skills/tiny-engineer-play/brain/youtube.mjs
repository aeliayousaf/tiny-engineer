/**
 * Open YouTube search (or a watch URL) for a spoken title / trailer / video.
 * Uses the default browser via Start-Process.
 */
import { spawn } from "node:child_process";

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

/**
 * @param {{ query?: string }} opts
 * @returns {Promise<{ ok: boolean, query?: string, url?: string, hint?: string, error?: string }>}
 */
export async function playYouTube({ query } = {}) {
  const q = String(query || "").trim();
  if (!q) {
    const opened = await openUri("https://www.youtube.com/");
    if (!opened.ok) return { ok: false, error: opened.error || "open failed" };
    return { ok: true, query: "", url: "https://www.youtube.com/", hint: "Opened YouTube." };
  }
  // Prefer search so trailers / exact titles resolve without needing a video id.
  const url =
    "https://www.youtube.com/results?" +
    new URLSearchParams({ search_query: q }).toString();
  const opened = await openUri(url);
  if (!opened.ok) return { ok: false, error: opened.error || "open failed" };
  return {
    ok: true,
    query: q,
    url,
    hint: `Opened YouTube search for ${q}.`,
  };
}

export function looksLikeYouTubePlay(text) {
  const t = String(text || "");
  if (!t.trim()) return false;
  if (/\bon\s+youtube\b/i.test(t)) return true;
  if (/\byoutube\b/i.test(t) && /\b(play|watch|open|search|find|put on)\b/i.test(t)) {
    return true;
  }
  if (
    /\b(play|watch|open)\b.{0,60}\b(trailer|teaser|music video|official video|clip)\b/i.test(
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

export const YOUTUBE_TOOL_DEF = {
  type: "function",
  function: {
    name: "play_youtube",
    description:
      "Open YouTube in the browser and search/play a video, trailer, teaser, clip, or music video the user named. Use this (not Spotify) whenever they say YouTube, trailer, teaser, or watch a video.",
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
