/**
 * Desk-world tools: weather, reminders, news, calendar.
 * Data lives under %APPDATA%\tiny-engineer\ (no cloud calendar OAuth required).
 */
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { PROFILE_TOOL_DEFS, runProfileTool } from "./profile.mjs";

const ENV_FILE = path.join(process.env.APPDATA || "", "tiny-engineer", "env");
const DATA_DIR = path.join(process.env.APPDATA || "", "tiny-engineer");
const REMINDERS_FILE = path.join(DATA_DIR, "reminders.json");
const CALENDAR_FILE = path.join(DATA_DIR, "calendar.json");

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

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function readJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  ensureDataDir();
  fs.writeFileSync(file, JSON.stringify(value, null, 2), "utf8");
}

function newId() {
  return randomBytes(6).toString("hex");
}

function parseWhen(when) {
  const raw = String(when || "").trim();
  if (!raw) return null;
  const rel = raw.match(
    /^in\s+(\d+)\s*(minutes?|mins?|hours?|hrs?|days?)$/i
  );
  if (rel) {
    const n = Number(rel[1]);
    const unit = rel[2].toLowerCase();
    const ms =
      unit.startsWith("day")
        ? n * 86400000
        : unit.startsWith("h")
          ? n * 3600000
          : n * 60000;
    return new Date(Date.now() + ms);
  }
  const at = raw.match(
    /^(tomorrow)?\s*(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i
  );
  if (at) {
    const d = new Date();
    if (at[1]) d.setDate(d.getDate() + 1);
    let h = Number(at[2]);
    const m = Number(at[3] || "0");
    const ap = (at[4] || "").toLowerCase();
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
    d.setHours(h, m, 0, 0);
    if (!at[1] && d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
    return d;
  }
  const t = Date.parse(raw);
  if (!Number.isNaN(t)) return new Date(t);
  return null;
}

function niceWhen(iso) {
  try {
    return new Date(iso).toLocaleString(undefined, {
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

/* ---------------- weather ---------------- */

function weatherCodeLabel(code) {
  const n = Number(code);
  if (!Number.isFinite(n)) return "unknown conditions";
  if (n === 0) return "clear";
  if (n === 1 || n === 2) return "partly cloudy";
  if (n === 3) return "overcast";
  if (n === 45 || n === 48) return "foggy";
  if (n >= 51 && n <= 57) return "drizzle";
  if (n >= 61 && n <= 67) return "rain";
  if (n >= 71 && n <= 77) return "snow";
  if (n >= 80 && n <= 82) return "rain showers";
  if (n >= 85 && n <= 86) return "snow showers";
  if (n >= 95) return "thunderstorms";
  return "mixed conditions";
}

async function resolveWeatherLocation(city) {
  const named = String(city || "").trim();
  if (named) {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
      named
    )}&count=1&language=en&format=json`;
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const body = await res.json().catch(() => ({}));
    const hit = body?.results?.[0];
    if (!hit) return { ok: false, error: `could not find city ${named}` };
    return {
      ok: true,
      lat: hit.latitude,
      lon: hit.longitude,
      label: [hit.name, hit.admin1, hit.country_code].filter(Boolean).join(", "),
    };
  }
  // Number("") is 0 — do not treat missing LAT/LON as Null Island (0,0).
  const latRaw = env("TINY_ENGINEER_LAT", "").trim();
  const lonRaw = env("TINY_ENGINEER_LON", "").trim();
  if (latRaw && lonRaw) {
    const lat = Number(latRaw);
    const lon = Number(lonRaw);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      return {
        ok: true,
        lat,
        lon,
        label: env("TINY_ENGINEER_WEATHER_CITY", "your area") || "your area",
      };
    }
  }
  const defaultCity = env("TINY_ENGINEER_WEATHER_CITY", "").trim();
  if (defaultCity) return resolveWeatherLocation(defaultCity);
  return {
    ok: false,
    error:
      "no weather location configured — set TINY_ENGINEER_WEATHER_CITY or TINY_ENGINEER_LAT/LON",
  };
}

export async function fetchWeather({ city } = {}) {
  const loc = await resolveWeatherLocation(city);
  if (!loc.ok) return loc;
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${loc.lat}&longitude=${loc.lon}` +
    `&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m,relative_humidity_2m` +
    `&temperature_unit=celsius&wind_speed_unit=kmh`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body?.current) {
    return { ok: false, error: "weather service unavailable" };
  }
  const c = body.current;
  const temperature_c = c.temperature_2m;
  const feels_like_c = c.apparent_temperature;
  const speakC = (n) => {
    const v = Number(n);
    if (!Number.isFinite(v)) return "unknown";
    const abs = Math.abs(v);
    const num = Number.isInteger(abs)
      ? String(abs)
      : String(Math.round(abs * 10) / 10);
    if (v < 0) return `minus ${num} degrees Celsius`;
    if (v === 0) return `zero degrees Celsius`;
    return `${num} degrees Celsius`;
  };
  return {
    ok: true,
    place: loc.label,
    temperature_c,
    feels_like_c,
    // Speakable forms so tool/model/TTS never drop a leading minus.
    temperature_spoken: speakC(temperature_c),
    feels_like_spoken: speakC(feels_like_c),
    conditions: weatherCodeLabel(c.weather_code),
    wind_kmh: c.wind_speed_10m,
    humidity_pct: c.relative_humidity_2m,
    as_of: c.time,
  };
}

/* ---------------- reminders ---------------- */

function loadReminders() {
  const data = readJson(REMINDERS_FILE, { reminders: [] });
  return Array.isArray(data.reminders) ? data.reminders : [];
}

function saveReminders(reminders) {
  writeJson(REMINDERS_FILE, { reminders, updated: new Date().toISOString() });
}

export function listReminders({ includeDone = false } = {}) {
  const now = Date.now();
  const items = loadReminders()
    .filter((r) => includeDone || !r.done)
    .map((r) => ({
      id: r.id,
      text: r.text,
      at: r.at,
      when: niceWhen(r.at),
      due: new Date(r.at).getTime() <= now,
      notified: Boolean(r.notified),
      done: Boolean(r.done),
    }))
    .sort((a, b) => new Date(a.at) - new Date(b.at));
  return { ok: true, count: items.length, reminders: items.slice(0, 12) };
}

export function setReminder({ text, when }) {
  const body = String(text || "").trim();
  if (!body) return { ok: false, error: "missing reminder text" };
  const at = parseWhen(when);
  if (!at) {
    return {
      ok: false,
      error:
        'could not parse when — try "in 10 minutes", "tomorrow at 3pm", or an ISO datetime',
    };
  }
  const reminders = loadReminders();
  const item = {
    id: newId(),
    text: body.slice(0, 200),
    at: at.toISOString(),
    done: false,
    notified: false,
    created: new Date().toISOString(),
  };
  reminders.push(item);
  saveReminders(reminders);
  return {
    ok: true,
    id: item.id,
    text: item.text,
    at: item.at,
    when: niceWhen(item.at),
  };
}

export function cancelReminder({ id, text } = {}) {
  const reminders = loadReminders();
  const needle = String(id || "").trim();
  const textNeedle = String(text || "").trim().toLowerCase();
  let hit = null;
  if (needle) hit = reminders.find((r) => r.id === needle && !r.done);
  if (!hit && textNeedle) {
    hit = reminders.find(
      (r) => !r.done && String(r.text).toLowerCase().includes(textNeedle)
    );
  }
  if (!hit) return { ok: false, error: "reminder not found" };
  hit.done = true;
  hit.cancelled = true;
  saveReminders(reminders);
  return { ok: true, id: hit.id, text: hit.text };
}

/** Due reminders not yet spoken; marks them notified. */
export function claimDueReminders() {
  const now = Date.now();
  const reminders = loadReminders();
  const due = [];
  for (const r of reminders) {
    if (r.done || r.notified) continue;
    if (new Date(r.at).getTime() <= now) {
      r.notified = true;
      r.done = true;
      due.push({ id: r.id, text: r.text, at: r.at, when: niceWhen(r.at) });
    }
  }
  if (due.length) saveReminders(reminders);
  return due;
}

export function upcomingRemindersBlock() {
  const now = Date.now();
  const soon = loadReminders()
    .filter((r) => !r.done)
    .filter((r) => {
      const t = new Date(r.at).getTime();
      return t >= now - 60000 && t <= now + 36 * 3600000;
    })
    .sort((a, b) => new Date(a.at) - new Date(b.at))
    .slice(0, 5);
  if (!soon.length) return "No upcoming reminders in the next 36 hours.";
  return (
    "Upcoming reminders: " +
    soon.map((r) => `"${r.text}" at ${niceWhen(r.at)}`).join("; ") +
    "."
  );
}

/* ---------------- news ---------------- */

function decodeXml(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export async function fetchNews({ query = "", limit = 5 } = {}) {
  const q = String(query || "").trim();
  const n = Math.min(8, Math.max(1, Number(limit) || 5));
  const url = q
    ? `https://news.google.com/rss/search?q=${encodeURIComponent(
        q
      )}&hl=en-CA&gl=CA&ceid=CA:en`
    : "https://news.google.com/rss?hl=en-CA&gl=CA&ceid=CA:en";
  const res = await fetch(url, {
    signal: AbortSignal.timeout(10000),
    headers: { "User-Agent": "TinyEngineerBrain/1.0" },
  });
  const xml = await res.text();
  if (!res.ok) return { ok: false, error: `news HTTP ${res.status}` };
  const items = [];
  const re = /<item>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = re.exec(xml)) && items.length < n) {
    const block = m[1];
    const title = decodeXml((block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1]);
    const link = decodeXml(
      (block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1]
    );
    if (title) items.push({ title, link: link || null });
  }
  if (!items.length) return { ok: false, error: "no headlines found" };
  return {
    ok: true,
    query: q || "top stories",
    headlines: items,
    spoken_hint: items.map((i, idx) => `${idx + 1}. ${i.title}`).join(" "),
  };
}

/* ---------------- calendar ---------------- */

function loadCalendar() {
  const data = readJson(CALENDAR_FILE, { events: [] });
  return Array.isArray(data.events) ? data.events : [];
}

function saveCalendar(events) {
  writeJson(CALENDAR_FILE, { events, updated: new Date().toISOString() });
}

function parseIcsTime(raw) {
  const s = String(raw || "").trim();
  // 20261208T153000Z or 20261208T153000
  const m = s.match(
    /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/
  );
  if (m) {
    const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${
      m[7] ? "Z" : ""
    }`;
    const t = Date.parse(iso);
    if (!Number.isNaN(t)) return new Date(t);
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t);
}

async function fetchIcsEvents() {
  const icsUrl = env("TINY_ENGINEER_CALENDAR_ICS", "").trim();
  if (!icsUrl) return [];
  try {
    const res = await fetch(icsUrl, {
      signal: AbortSignal.timeout(10000),
      headers: { "User-Agent": "TinyEngineerBrain/1.0" },
    });
    if (!res.ok) return [];
    const text = await res.text();
    const events = [];
    const blocks = text.split("BEGIN:VEVENT");
    for (let i = 1; i < blocks.length; i++) {
      const block = blocks[i].split("END:VEVENT")[0] || "";
      const summary = (
        block.match(/SUMMARY(?:;[^:]*)?:([^\r\n]+)/i) || []
      )[1];
      const dtstart = (
        block.match(/DTSTART(?:;[^:]*)?:([^\r\n]+)/i) || []
      )[1];
      const dtend = (block.match(/DTEND(?:;[^:]*)?:([^\r\n]+)/i) || [])[1];
      const start = parseIcsTime(dtstart);
      if (!summary || !start) continue;
      events.push({
        id: `ics-${start.getTime()}-${summary.slice(0, 12)}`,
        title: summary.trim(),
        start: start.toISOString(),
        end: parseIcsTime(dtend)?.toISOString() || null,
        source: "ics",
      });
    }
    return events;
  } catch {
    return [];
  }
}

export async function listCalendar({ days = 7 } = {}) {
  const horizon = Math.min(30, Math.max(1, Number(days) || 7));
  const now = Date.now();
  const until = now + horizon * 86400000;
  const local = loadCalendar().filter((e) => !e.cancelled);
  const ics = await fetchIcsEvents();
  const all = [...local, ...ics]
    .filter((e) => {
      const t = new Date(e.start).getTime();
      return t >= now - 3600000 && t <= until;
    })
    .sort((a, b) => new Date(a.start) - new Date(b.start))
    .slice(0, 12)
    .map((e) => ({
      id: e.id,
      title: e.title,
      start: e.start,
      when: niceWhen(e.start),
      end: e.end || null,
      source: e.source || "local",
    }));
  return { ok: true, days: horizon, count: all.length, events: all };
}

export function addCalendarEvent({ title, when, duration_minutes = 60 } = {}) {
  const name = String(title || "").trim();
  if (!name) return { ok: false, error: "missing event title" };
  const start = parseWhen(when);
  if (!start) {
    return {
      ok: false,
      error:
        'could not parse when — try "tomorrow at 3pm", "in 2 hours", or ISO datetime',
    };
  }
  const mins = Math.min(24 * 60, Math.max(15, Number(duration_minutes) || 60));
  const end = new Date(start.getTime() + mins * 60000);
  const events = loadCalendar();
  const item = {
    id: newId(),
    title: name.slice(0, 200),
    start: start.toISOString(),
    end: end.toISOString(),
    source: "local",
    created: new Date().toISOString(),
  };
  events.push(item);
  saveCalendar(events);
  return {
    ok: true,
    id: item.id,
    title: item.title,
    start: item.start,
    when: niceWhen(item.start),
    end: item.end,
  };
}

export function cancelCalendarEvent({ id, title } = {}) {
  const events = loadCalendar();
  const needle = String(id || "").trim();
  const titleNeedle = String(title || "").trim().toLowerCase();
  let hit = null;
  if (needle) hit = events.find((e) => e.id === needle && !e.cancelled);
  if (!hit && titleNeedle) {
    hit = events.find(
      (e) =>
        !e.cancelled && String(e.title).toLowerCase().includes(titleNeedle)
    );
  }
  if (!hit) return { ok: false, error: "event not found in local calendar" };
  hit.cancelled = true;
  saveCalendar(events);
  return { ok: true, id: hit.id, title: hit.title };
}

export function upcomingCalendarBlock() {
  const now = Date.now();
  const local = loadCalendar()
    .filter((e) => !e.cancelled)
    .filter((e) => {
      const t = new Date(e.start).getTime();
      return t >= now - 60000 && t <= now + 36 * 3600000;
    })
    .sort((a, b) => new Date(a.start) - new Date(b.start))
    .slice(0, 5);
  if (!local.length) {
    return "No local calendar events in the next 36 hours (ICS feed checked when listing).";
  }
  return (
    "Upcoming local calendar: " +
    local.map((e) => `"${e.title}" at ${niceWhen(e.start)}`).join("; ") +
    "."
  );
}

export const WORLD_TOOL_DEFS = [
  ...PROFILE_TOOL_DEFS,
  {
    type: "function",
    function: {
      name: "get_weather",
      description:
        "Fetch live outdoor weather. Optional city; defaults to TINY_ENGINEER_WEATHER_CITY or lat/lon.",
      parameters: {
        type: "object",
        properties: {
          city: { type: "string", description: "City name if spoken" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "set_reminder",
      description:
        'Set a local reminder. when examples: "in 10 minutes", "tomorrow at 3pm", ISO datetime.',
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "What to remind about" },
          when: { type: "string", description: "When it is due" },
        },
        required: ["text", "when"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_reminders",
      description: "List upcoming local reminders.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  {
    type: "function",
    function: {
      name: "cancel_reminder",
      description: "Cancel a reminder by id or matching text.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string" },
          text: { type: "string" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_news",
      description:
        "Fetch latest news headlines (Google News RSS). Optional topic/query.",
      parameters: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Topic e.g. technology, Canada, AI",
          },
          limit: { type: "integer", description: "1-5 headlines" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_calendar",
      description:
        "List upcoming calendar events from local store and optional ICS URL (TINY_ENGINEER_CALENDAR_ICS).",
      parameters: {
        type: "object",
        properties: {
          days: { type: "integer", description: "Horizon in days (default 7)" },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "add_calendar_event",
      description: "Add a local calendar event.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          when: { type: "string", description: 'e.g. "tomorrow at 2pm"' },
          duration_minutes: { type: "integer" },
        },
        required: ["title", "when"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "cancel_calendar_event",
      description: "Cancel a local calendar event by id or title text.",
      parameters: {
        type: "object",
        properties: {
          id: { type: "string" },
          title: { type: "string" },
        },
        additionalProperties: false,
      },
    },
  },
];

export async function runWorldTool(name, args = {}) {
  switch (name) {
    case "remember":
    case "forget":
    case "list_memory":
      return runProfileTool(name, args);
    case "get_weather":
      return fetchWeather(args);
    case "set_reminder":
      return setReminder(args);
    case "list_reminders":
      return listReminders();
    case "cancel_reminder":
      return cancelReminder(args);
    case "get_news":
      return fetchNews(args);
    case "list_calendar":
      return listCalendar(args);
    case "add_calendar_event":
      return addCalendarEvent(args);
    case "cancel_calendar_event":
      return cancelCalendarEvent(args);
    default:
      return { ok: false, error: `unknown world tool ${name}` };
  }
}
