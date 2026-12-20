/**
 * Safety gate for Jarvis PC actions (click / type / keys / scroll).
 *
 * - allowActions off  -> refuse; the model says so out loud.
 * - askBeforeRisky on -> risky actions need a spoken "yes" from the user,
 *   checked here against the live input transcription (the model cannot
 *   self-confirm).
 * - Every click shows a pointer marker on the overlay first.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getActionsMode } from "../actions-mode.mjs";
import { imageToScreen, postOverlay } from "./overlay.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ACTIONS_PS1 = path.join(__dirname, "..", "..", "scripts", "actions.ps1");
const PENDING_TTL_MS = 60000;
const MARKER_LEAD_MS = 650;

const CONFIRM_PROP = {
  type: "boolean",
  description: "Set true only when re-calling after the user said yes to your confirmation question.",
};

export const ACTION_TOOL_DEFS = [
  {
    type: "function",
    function: {
      name: "click",
      description:
        "Click on the user's screen at x,y (pixels in the latest look_at_screen image). Give a short label of what you are clicking.",
      parameters: {
        type: "object",
        properties: {
          x: { type: "number" },
          y: { type: "number" },
          label: { type: "string", description: "what is being clicked, e.g. Send button" },
          button: { type: "string", enum: ["left", "right"] },
          double: { type: "boolean" },
          confirmed: CONFIRM_PROP,
        },
        required: ["x", "y", "label"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "type_text",
      description: "Type text into the focused window on the user's PC.",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string" },
          confirmed: CONFIRM_PROP,
        },
        required: ["text"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "press_keys",
      description:
        "Press a key or hotkey combo on the user's PC, e.g. enter, ctrl+c, alt+tab, win+d, ctrl+shift+esc.",
      parameters: {
        type: "object",
        properties: {
          keys: { type: "string" },
          confirmed: CONFIRM_PROP,
        },
        required: ["keys"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function",
    function: {
      name: "scroll",
      description: "Scroll the mouse wheel. Positive amount scrolls up, negative scrolls down (notches).",
      parameters: {
        type: "object",
        properties: {
          amount: { type: "number" },
          x: { type: "number" },
          y: { type: "number" },
        },
        required: ["amount"],
        additionalProperties: false,
      },
    },
  },
];

const RISKY_WORDS =
  /\b(send|delete|remove|submit|post|publish|buy|purchase|pay|order|checkout|erase|format|uninstall|shut\s*down|restart|sign\s*out|log\s*out|empty\s+trash|discard)\b/i;
const RISKY_KEYS = /(alt\+f4|shift\+del|\bdel(ete)?\b|ctrl\+w\b|ctrl\+shift\+w)/i;
const YES = /\b(yes|yeah|yep|yup|sure|ok(ay)?|do\s+it|go\s+ahead|confirm(ed)?|please\s+do|affirmative|correct)\b/i;
const NO = /\b(no|nope|don'?t|do\s+not|cancel|stop|wait|never\s*mind|abort)\b/i;

let pending = null;

function describe(name, args) {
  if (name === "click") return `${args.double ? "Double-click" : "Click"} ${args.label || "there"}`;
  if (name === "type_text") {
    const t = String(args.text || "");
    return `Type "${t.length > 40 ? t.slice(0, 40) + "…" : t}"`;
  }
  if (name === "press_keys") return `Press ${args.keys}`;
  return "Scroll";
}

function isRisky(name, args) {
  if (name === "type_text") return true;
  if (name === "click") return RISKY_WORDS.test(String(args.label || ""));
  if (name === "press_keys") return RISKY_KEYS.test(String(args.keys || ""));
  return false;
}

function actionKey(name, args) {
  const { confirmed: _c, ...rest } = args || {};
  return JSON.stringify([name, rest]);
}

function runPs(args) {
  return new Promise((resolve) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ACTIONS_PS1, ...args],
      { windowsHide: true }
    );
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("close", (code) => {
      const line = out.trim().split(/\r?\n/).pop() || "";
      try {
        resolve(JSON.parse(line));
      } catch {
        resolve(code === 0 ? { ok: true } : { ok: false, error: (err || out || `exit ${code}`).trim() });
      }
    });
    child.on("error", (e) => resolve({ ok: false, error: String(e?.message || e) }));
  });
}

async function perform(name, args) {
  if (name === "click") {
    const p = imageToScreen(args.x, args.y);
    await postOverlay({
      shapes: [{ kind: "pointer", x: p.x, y: p.y, label: args.label || "click", color: "#ffb020" }],
      ttlMs: 2500,
    });
    await new Promise((r) => setTimeout(r, MARKER_LEAD_MS));
    const ps = ["-Action", args.double ? "double_click" : args.button === "right" ? "right_click" : "click", "-X", String(p.x), "-Y", String(p.y)];
    return runPs(ps);
  }
  if (name === "type_text") {
    const b64 = Buffer.from(String(args.text || ""), "utf8").toString("base64");
    return runPs(["-Action", "type", "-TextB64", b64]);
  }
  if (name === "press_keys") {
    return runPs(["-Action", "keys", "-Keys", String(args.keys || "").replace(/[^A-Za-z0-9+\-_ ]/g, "")]);
  }
  if (name === "scroll") {
    const ps = ["-Action", "scroll", "-Delta", String(Math.round(Number(args.amount) || 0))];
    if (Number.isFinite(Number(args.x)) && Number.isFinite(Number(args.y))) {
      const p = imageToScreen(args.x, args.y);
      ps.push("-X", String(p.x), "-Y", String(p.y));
    }
    return runPs(ps);
  }
  return { ok: false, error: `unknown action ${name}` };
}

/**
 * @param {object} ctx  userRepliesSince(ts) -> string of user speech since ts
 */
export async function runActionTool(name, args = {}, ctx = {}) {
  const mode = getActionsMode();
  if (!mode.allowActions) {
    return {
      ok: false,
      error: "actions are disabled",
      say: "PC actions are switched off on the dashboard, so I can't click or type.",
    };
  }
  if (name === "click" && !(Number.isFinite(Number(args.x)) && Number.isFinite(Number(args.y)))) {
    return { ok: false, error: "missing x/y" };
  }
  const desc = describe(name, args);
  if (mode.askBeforeRisky && isRisky(name, args)) {
    const key = actionKey(name, args);
    if (pending && Date.now() - pending.at > PENDING_TTL_MS) pending = null;
    if (pending && pending.key === key && args.confirmed) {
      const heard = String(ctx.userRepliesSince?.(pending.at) || "");
      if (NO.test(heard) && !YES.test(heard)) {
        pending = null;
        return { ok: false, cancelled: true, say: "Okay, I won't." };
      }
      if (!YES.test(heard)) {
        return {
          ok: false,
          needs_confirmation: true,
          ask: `${desc}, okay?`,
          error: "no spoken yes heard yet — ask the user and wait for their answer",
        };
      }
      pending = null;
    } else {
      pending = { key, at: Date.now() };
      if (name === "click") {
        const p = imageToScreen(args.x, args.y);
        await postOverlay({
          shapes: [{ kind: "pointer", x: p.x, y: p.y, label: args.label || "here?", color: "#ffb020" }],
          ttlMs: 15000,
        });
      }
      return {
        ok: false,
        needs_confirmation: true,
        ask: `${desc}, okay?`,
        instructions:
          "Ask the user exactly this question and wait. If they say yes, call the same tool again with the same arguments plus confirmed=true. If no, drop it.",
      };
    }
  }
  if (name === "type_text") await ctx.workPose?.("typing");
  const res = await perform(name, args);
  return { ...res, did: desc };
}
