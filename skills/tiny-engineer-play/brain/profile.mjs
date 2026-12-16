/**
 * Durable user profile / facts for Tiny Engineer brain.
 * Survives chat history TTL and /clear. File: %APPDATA%\tiny-engineer\profile.json
 */
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";

const DATA_DIR = path.join(process.env.APPDATA || "", "tiny-engineer");
const PROFILE_FILE = path.join(DATA_DIR, "profile.json");
const MAX_FACTS = 40;
const MAX_FACT_LEN = 240;
const MAX_NAME_LEN = 48;

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function newId() {
  return randomBytes(6).toString("hex");
}

function emptyProfile() {
  return {
    name: null,
    prefs: {},
    facts: [],
    updated: null,
  };
}

export function loadProfile() {
  try {
    if (!fs.existsSync(PROFILE_FILE)) return emptyProfile();
    const raw = JSON.parse(fs.readFileSync(PROFILE_FILE, "utf8"));
    const facts = Array.isArray(raw.facts)
      ? raw.facts
          .filter((f) => f && typeof f === "object" && String(f.text || "").trim())
          .map((f) => ({
            id: String(f.id || newId()),
            text: String(f.text).trim().slice(0, MAX_FACT_LEN),
            t: f.t || null,
          }))
      : [];
    const nameRaw = raw.name != null ? String(raw.name).trim() : "";
    return {
      name: nameRaw ? nameRaw.slice(0, MAX_NAME_LEN) : null,
      prefs:
        raw.prefs && typeof raw.prefs === "object" && !Array.isArray(raw.prefs)
          ? { ...raw.prefs }
          : {},
      facts: facts.slice(0, MAX_FACTS),
      updated: raw.updated || null,
    };
  } catch {
    return emptyProfile();
  }
}

function saveProfile(profile) {
  ensureDataDir();
  const out = {
    name: profile.name || null,
    prefs: profile.prefs && typeof profile.prefs === "object" ? profile.prefs : {},
    facts: Array.isArray(profile.facts) ? profile.facts.slice(0, MAX_FACTS) : [],
    updated: new Date().toISOString(),
  };
  fs.writeFileSync(PROFILE_FILE, JSON.stringify(out, null, 2), "utf8");
  return out;
}

function cleanName(raw) {
  let n = String(raw || "").trim();
  n = n.replace(/^(?:my\s+name\s+is|call\s+me|i(?:'| a)?m)\s+/i, "");
  n = n.split(/\s+and\b/i)[0].trim();
  n = n.replace(/[.,;!\s]+$/g, "").trim();
  // Prefer a short personal name (1–3 tokens), not a whole sentence.
  const tokens = n.split(/\s+/).filter(Boolean);
  if (tokens.length > 3) n = tokens.slice(0, 2).join(" ");
  return n.slice(0, MAX_NAME_LEN);
}

export function setName(name) {
  const cleaned = cleanName(name);
  if (!cleaned) return { ok: false, error: "missing name" };
  const profile = loadProfile();
  profile.name = cleaned;
  saveProfile(profile);
  return { ok: true, name: cleaned };
}

function storeFactText(body) {
  const profile = loadProfile();
  const lower = body.toLowerCase();
  const existing = profile.facts.find(
    (f) => String(f.text).toLowerCase() === lower
  );
  if (existing) {
    return {
      ok: true,
      kind: "fact",
      id: existing.id,
      text: existing.text,
      duplicate: true,
      label: existing.text,
    };
  }
  const item = {
    id: newId(),
    text: body,
    t: new Date().toISOString(),
  };
  profile.facts.push(item);
  while (profile.facts.length > MAX_FACTS) profile.facts.shift();
  saveProfile(profile);
  return {
    ok: true,
    kind: "fact",
    id: item.id,
    text: item.text,
    label: item.text,
  };
}

export function rememberFact({ text, kind } = {}) {
  const body = String(text || "").trim().slice(0, MAX_FACT_LEN);
  if (!body) return { ok: false, error: "missing fact text" };

  // Explicit name kind: text may still be "my name is Aelia".
  if (kind === "name") {
    const r = setName(body);
    if (!r.ok) return r;
    return { ok: true, kind: "name", name: r.name, label: `name=${r.name}` };
  }

  // "my name is X" / "call me X" — stop at and/,/; so trailing facts survive.
  const nameMatch = body.match(
    /^(?:my\s+name\s+is|call\s+me)\s+([A-Za-z][\w .'-]{0,40}?)(?:\s*(?:,|;|\.|!|\band\b)\s*(.*))?$/i
  );
  if (nameMatch) {
    const n = String(nameMatch[1] || "").trim().replace(/[.\s]+$/, "");
    const rest = String(nameMatch[2] || "")
      .trim()
      .replace(/^(?:that\s+|also\s+)/i, "");
    const r = setName(n);
    if (!r.ok) return r;
    let fact = null;
    if (rest) fact = storeFactText(rest.slice(0, MAX_FACT_LEN));
    return {
      ok: true,
      kind: "name",
      name: r.name,
      fact: fact?.ok ? fact.text : null,
      label: fact?.ok ? `name=${r.name}; ${fact.text}` : `name=${r.name}`,
    };
  }

  return storeFactText(body);
}

export function forgetFact({ id, text } = {}) {
  const profile = loadProfile();
  const needle = String(id || "").trim();
  const textNeedle = String(text || "").trim().toLowerCase();

  if (
    textNeedle &&
    (textNeedle === "name" ||
      textNeedle === "my name" ||
      (profile.name && textNeedle.includes(String(profile.name).toLowerCase())))
  ) {
    const prev = profile.name;
    profile.name = null;
    saveProfile(profile);
    return { ok: true, kind: "name", cleared: prev || null };
  }

  let idx = -1;
  if (needle) idx = profile.facts.findIndex((f) => f.id === needle);
  if (idx < 0 && textNeedle) {
    idx = profile.facts.findIndex((f) =>
      String(f.text).toLowerCase().includes(textNeedle)
    );
  }
  if (idx < 0) return { ok: false, error: "memory not found" };
  const [removed] = profile.facts.splice(idx, 1);
  saveProfile(profile);
  return { ok: true, kind: "fact", id: removed.id, text: removed.text };
}

export function listMemory() {
  const profile = loadProfile();
  return {
    ok: true,
    name: profile.name,
    prefs: profile.prefs,
    count: profile.facts.length,
    facts: profile.facts.slice(0, MAX_FACTS),
  };
}

export function clearMemory() {
  saveProfile(emptyProfile());
  return { ok: true, cleared: true };
}

/**
 * Deterministic parse for "remember…" utterances so multi-fact lines
 * do not depend on the model issuing several tool calls.
 */
export function ingestSpokenMemory(text) {
  const t = String(text || "").trim();
  if (!/\bremember\b/i.test(t)) return { ok: false, applied: [] };
  const applied = [];

  const nameM = t.match(/\bmy\s+name\s+is\s+([A-Za-z][\w'-]{0,30})/i);
  if (nameM) {
    applied.push(rememberFact({ text: nameM[1], kind: "name" }));
  }

  let storedFavorite = false;
  const fav = t.match(/\bfavorite\s+(\w+)\s+is\s+([^.;!?]+)/i);
  if (fav) {
    applied.push(
      rememberFact({
        text: `favorite ${fav[1]} is ${String(fav[2]).trim()}`,
      })
    );
    storedFavorite = true;
  }

  const thatRe = /\bremember\s+that\s+(?!my\s+name\s+is)([^.;!?]+)/gi;
  let m;
  while ((m = thatRe.exec(t))) {
    const body = String(m[1] || "").trim();
    if (!body) continue;
    if (storedFavorite && /\bfavorite\b/i.test(body)) continue;
    applied.push(rememberFact({ text: body }));
  }

  const myProp = t.match(/\bremember\s+my\s+(?!name\b)([^.;!?]+)/i);
  if (myProp) {
    const body = String(myProp[1] || "").trim();
    if (body && !(storedFavorite && /\bfavorite\b/i.test(body))) {
      applied.push(rememberFact({ text: `my ${body}` }));
    }
  }

  const okOnes = applied.filter((a) => a && a.ok);
  return { ok: okOnes.length > 0, applied: okOnes };
}

/** Short spoken summary for "what's my name" / "what do you know about me". */
export function spokenMemorySummary(text = "") {
  const profile = loadProfile();
  const ask = String(text || "");
  const wantName = /\bname\b/i.test(ask) || /\bwho am i\b/i.test(ask);
  const wantDrink = /\b(drink|coffee|tea)\b/i.test(ask);
  const wantAll =
    /\bwhat do you know about me\b/i.test(ask) ||
    (!wantName && !wantDrink && /\b(know|remember|memory)\b/i.test(ask));

  if (!profile.name && !(profile.facts || []).length) {
    return "I do not have anything stored about you yet.";
  }

  if (wantName && !wantDrink && !wantAll) {
    return profile.name
      ? `Your name is ${profile.name}.`
      : "I do not have your name stored yet.";
  }

  const bits = [];
  if (profile.name) bits.push(`your name is ${profile.name}`);
  const facts = (profile.facts || []).map((f) => f.text).filter(Boolean);
  if (wantDrink) {
    const drink = facts.find((f) => /drink|coffee|tea/i.test(f));
    if (drink) bits.push(drink.replace(/^my\s+/i, "your "));
    else if (!wantAll) bits.push("I do not have your favorite drink stored");
  } else if (wantAll || (!wantName && facts.length)) {
    for (const f of facts.slice(0, 6)) {
      bits.push(f.replace(/^my\s+/i, "your "));
    }
  } else if (facts.length && wantName) {
    for (const f of facts.slice(0, 4)) {
      bits.push(f.replace(/^my\s+/i, "your "));
    }
  }

  if (!bits.length) return "I do not have anything stored about you yet.";
  if (bits.length === 1) return bits[0].replace(/^./, (c) => c.toUpperCase()) + ".";
  return (
    bits[0].replace(/^./, (c) => c.toUpperCase()) +
    ", and " +
    bits.slice(1).join(", and ") +
    "."
  );
}

export function looksLikeMemoryRecall(text) {
  return /\b(what do you know about me|what.?s my name|what is my name|who am i|what is my favorite|what.?s my favorite)\b/i.test(
    String(text || "")
  );
}

/** Compact block injected into the system prompt every turn. */
export function formatProfileBlock() {
  const profile = loadProfile();
  const bits = [];
  if (profile.name) bits.push(`name=${profile.name}`);
  const prefKeys = Object.keys(profile.prefs || {});
  for (const k of prefKeys.slice(0, 12)) {
    const v = profile.prefs[k];
    if (v == null || v === "") continue;
    bits.push(`${k}=${String(v).slice(0, 80)}`);
  }
  const factParts = (profile.facts || [])
    .slice(-20)
    .map((f) => f.text)
    .filter(Boolean);
  if (!bits.length && !factParts.length) {
    return "Known about the user: (nothing stored yet — use remember when they ask you to remember).";
  }
  let out = "Known about the user: ";
  if (bits.length) out += bits.join("; ");
  if (factParts.length) {
    if (bits.length) out += ". Facts: ";
    else out += "facts: ";
    out += factParts.join("; ");
  }
  if (!out.endsWith(".")) out += ".";
  out +=
    " Use this durable memory across days. Prefer their remembered name over Boss when greeting. Do not invent facts that are not listed.";
  return out;
}

export const PROFILE_TOOL_DEFS = [
  {
    type: "function",
    function: {
      name: "remember",
      description:
        'Persist a durable fact about the user (survives chat clear). Prefer one remember call per fact. For names use text like "my name is Aelia" or kind=name with just the name. For other prefs, a short statement e.g. "favorite drink is coffee". If the user packs name + fact in one sentence, call remember twice (once for the name, once for the fact).',
      parameters: {
        type: "object",
        properties: {
          text: {
            type: "string",
            description: "Fact or name statement to remember",
          },
          kind: {
            type: "string",
            enum: ["fact", "name"],
            description: "Use name when storing their preferred name",
          },
        },
        required: ["text"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "forget",
      description:
        "Remove a stored fact by id or matching text, or clear their name (text=name).",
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
      name: "list_memory",
      description:
        "List durable remembered name and facts about the user (what do you know about me).",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
];

export async function runProfileTool(name, args = {}) {
  switch (name) {
    case "remember":
      return rememberFact(args);
    case "forget":
      return forgetFact(args);
    case "list_memory":
      return listMemory();
    default:
      return { ok: false, error: `unknown profile tool ${name}` };
  }
}

export { PROFILE_FILE, MAX_FACTS };
