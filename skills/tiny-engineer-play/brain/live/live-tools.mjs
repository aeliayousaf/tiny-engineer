/**
 * Gemini Live tool bridge.
 *
 * Reuses the ChatGPT brain's TOOLS (converted to Gemini functionDeclarations)
 * and executors, plus the Live-only screen overlay, PC actions and end_session.
 */
import { CHAT_TOOLS, runChatTool } from "../chat.mjs";
import { OVERLAY_TOOL_DEFS, runOverlayTool } from "./overlay.mjs";
import { ACTION_TOOL_DEFS, runActionTool } from "./actions-gate.mjs";

const END_SESSION_DEF = {
  type: "function",
  function: {
    name: "end_session",
    description:
      "End this live voice session and stop listening. Call it when the user says stand down, goodbye, that's all, stop listening, or go to sleep — after a one-word ack.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  },
};

const SCHEMA_KEYS = new Set([
  "type",
  "description",
  "enum",
  "items",
  "properties",
  "required",
  "nullable",
  "format",
  "minimum",
  "maximum",
  "minItems",
  "maxItems",
]);

/** OpenAI JSON schema → Gemini OpenAPI-subset schema. */
export function toGeminiSchema(schema) {
  if (!schema || typeof schema !== "object") return undefined;
  const out = {};
  for (const [k, v] of Object.entries(schema)) {
    if (!SCHEMA_KEYS.has(k)) continue;
    if (k === "type") {
      const t = Array.isArray(v) ? v.find((x) => x !== "null") || "string" : v;
      out.type = String(t).toUpperCase();
      if (Array.isArray(v) && v.includes("null")) out.nullable = true;
    } else if (k === "properties") {
      out.properties = {};
      for (const [pk, pv] of Object.entries(v || {})) {
        out.properties[pk] = toGeminiSchema(pv) || { type: "STRING" };
      }
    } else if (k === "items") {
      out.items = toGeminiSchema(v) || { type: "STRING" };
    } else if (k === "enum") {
      out.enum = v.map((x) => String(x));
    } else {
      out[k] = v;
    }
  }
  if (out.type === "OBJECT" && out.properties && !Object.keys(out.properties).length) {
    delete out.properties;
  }
  if (Array.isArray(out.required) && !out.required.length) delete out.required;
  return out;
}

function toDeclaration(def) {
  const fn = def?.function || def;
  if (!fn?.name) return null;
  const decl = { name: fn.name, description: String(fn.description || fn.name) };
  const params = toGeminiSchema(fn.parameters);
  if (params && params.properties) decl.parameters = params;
  return decl;
}

const LIVE_ONLY = new Map();
for (const def of [...OVERLAY_TOOL_DEFS, ...ACTION_TOOL_DEFS, END_SESSION_DEF]) {
  LIVE_ONLY.set(def.function.name, def);
}

export function liveFunctionDeclarations() {
  const seen = new Set();
  const out = [];
  for (const def of [...CHAT_TOOLS, ...LIVE_ONLY.values()]) {
    const decl = toDeclaration(def);
    if (!decl || seen.has(decl.name)) continue;
    seen.add(decl.name);
    out.push(decl);
  }
  return out;
}

/**
 * @param {string} name
 * @param {object} args
 * @param {object} ctx  live session hooks: userText, siblingTools, sendImage,
 *                      userRepliesSince(ts), endSession()
 * @returns {Promise<object>} JSON-shaped result for toolResponse
 */
export async function runLiveTool(name, args, ctx = {}) {
  try {
    if (name === "end_session") {
      ctx.endSession?.();
      return { ok: true, ended: true };
    }
    if (OVERLAY_TOOL_DEFS.some((d) => d.function.name === name)) {
      return await runOverlayTool(name, args, ctx);
    }
    if (ACTION_TOOL_DEFS.some((d) => d.function.name === name)) {
      return await runActionTool(name, args, ctx);
    }
    const ran = await runChatTool(name, args, {
      userText: ctx.userText || "",
      siblingTools: ctx.siblingTools || [],
    });
    return ran.result && typeof ran.result === "object" ? ran.result : { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}
