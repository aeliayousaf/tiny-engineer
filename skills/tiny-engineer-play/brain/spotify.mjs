/**
 * Open Spotify and play/search a track by spoken name.
 * With SPOTIFY_CLIENT_ID + SPOTIFY_CLIENT_SECRET: resolve first search hit
 * and open spotify:track:… (usually starts playback in the desktop app).
 * Without those keys: open spotify:search:… so the user can tap Play.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openAppByName } from "./commands.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE = path.join(process.env.APPDATA || "", "tiny-engineer", "env");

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

function env(name, fallback = "") {
  if (process.env[name]) return process.env[name];
  return readEnvFile()[name] || fallback;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function openUri(uri) {
  return new Promise((resolve) => {
    // Protocol URIs (spotify:…) need Start-Process without -FilePath/-LiteralPath.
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

let cachedToken = { value: "", exp: 0 };

async function spotifyAppToken() {
  const id = env("SPOTIFY_CLIENT_ID", "").trim();
  const secret = env("SPOTIFY_CLIENT_SECRET", "").trim();
  if (!id || !secret) return null;
  if (cachedToken.value && Date.now() < cachedToken.exp - 15000) {
    return cachedToken.value;
  }
  const basic = Buffer.from(`${id}:${secret}`).toString("base64");
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
    signal: AbortSignal.timeout(10000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    throw new Error(
      body?.error_description || body?.error || `Spotify auth HTTP ${res.status}`
    );
  }
  cachedToken = {
    value: body.access_token,
    exp: Date.now() + Number(body.expires_in || 3600) * 1000,
  };
  return cachedToken.value;
}

async function searchTrack(query) {
  const token = await spotifyAppToken();
  if (!token) return null;
  const url =
    "https://api.spotify.com/v1/search?" +
    new URLSearchParams({
      q: query,
      type: "track",
      limit: "1",
      market: env("SPOTIFY_MARKET", "US"),
    }).toString();
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(body?.error?.message || `Spotify search HTTP ${res.status}`);
  }
  const track = body?.tracks?.items?.[0];
  if (!track?.id) return null;
  const artists = (track.artists || []).map((a) => a.name).filter(Boolean);
  return {
    id: track.id,
    name: track.name,
    artists,
    uri: track.uri || `spotify:track:${track.id}`,
    label: artists.length
      ? `${track.name} by ${artists.join(", ")}`
      : track.name,
  };
}

/**
 * @param {{ query: string }} args
 * @returns {Promise<{ ok: boolean, mode?: string, label?: string, query?: string, error?: string }>}
 */
export async function playSpotify({ query } = {}) {
  const q = String(query || "").trim().slice(0, 200);
  if (!q) return { ok: false, error: "missing song or search query" };

  // Launch desktop Spotify first so the track/search URI lands in-app.
  const opened = await openAppByName("spotify");
  if (!opened.ok) {
    // Still try the URI — protocol handler may start Spotify.
  } else {
    await sleep(900);
  }

  try {
    const hit = await searchTrack(q);
    if (hit?.uri) {
      const launched = await openUri(hit.uri);
      if (!launched.ok) {
        return { ok: false, error: launched.error || "could not open track" };
      }
      return {
        ok: true,
        mode: "track",
        label: hit.label,
        query: q,
        uri: hit.uri,
      };
    }
  } catch (err) {
    // Fall through to search URI; surface auth/search issues in mode=search.
    const searchUri = `spotify:search:${encodeURIComponent(q).replace(/%20/g, " ")}`;
    const launched = await openUri(searchUri);
    if (!launched.ok) {
      return {
        ok: false,
        error: String(err?.message || err),
      };
    }
    return {
      ok: true,
      mode: "search",
      query: q,
      label: q,
      note: String(err?.message || err),
      hint: "Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET for auto play of the top result.",
    };
  }

  const searchUri = `spotify:search:${q}`;
  const launched = await openUri(searchUri);
  if (!launched.ok) {
    return { ok: false, error: launched.error || "could not open Spotify search" };
  }
  const hasApi = Boolean(
    env("SPOTIFY_CLIENT_ID", "").trim() &&
      env("SPOTIFY_CLIENT_SECRET", "").trim()
  );
  return {
    ok: true,
    mode: "search",
    query: q,
    label: q,
    hint: hasApi
      ? "No matching track found; opened Spotify search."
      : "Opened Spotify search. Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET for auto play.",
  };
}

export const SPOTIFY_TOOL_DEF = {
  type: "function",
  function: {
    name: "play_spotify",
    description:
      "Open Spotify on the PC and play or search for a song/artist/album the user named.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            'Song and optional artist, e.g. "Bohemian Rhapsody Queen" or "lofi beats"',
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
};
