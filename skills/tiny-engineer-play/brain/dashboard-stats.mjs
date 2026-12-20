/**
 * Live debug-dashboard snapshot for Jarvis (spend, stages, quota, PC).
 * Reads the same hub the dashboard UI uses: GET /snapshot.
 */
import { fetchPcStats, summarizePcStats } from "./pc-stats.mjs";

const HUB_BASE = (
  process.env.TINY_ENGINEER_DEBUG_URL || "http://127.0.0.1:8766"
).replace(/\/$/, "");

const EL_USD_PER_1K = Number(process.env.ELEVENLABS_USD_PER_1K_CREDITS) || 0.22;
const OPENAI_TTS_USD_PER_1M = Number(process.env.OPENAI_TTS_USD_PER_1M) || 15;
const DEEPGRAM_TTS_USD_PER_1K =
  Number(process.env.DEEPGRAM_TTS_USD_PER_1K) || 0.015;
const FISH_TTS_USD_PER_1K = Number(process.env.FISH_TTS_USD_PER_1K) || 0.015;
const DEEPGRAM_STT_USD_PER_MIN =
  Number(process.env.DEEPGRAM_STT_USD_PER_MIN) || 0.0077;

function estimateElevenUsd(el) {
  if (!el || typeof el !== "object") return 0;
  if (Number.isFinite(Number(el.usd)) && Number(el.usd) > 0) return Number(el.usd);
  const credits = Number(el.character_cost) || Number(el.characters) || 0;
  return Math.round((credits / 1000) * EL_USD_PER_1K * 1e6) / 1e6;
}

function estimateOpenAiTtsUsd(o) {
  if (!o || typeof o !== "object") return 0;
  if (Number.isFinite(Number(o.usd)) && Number(o.usd) > 0) return Number(o.usd);
  const chars = Number(o.characters) || 0;
  return Math.round((chars / 1e6) * OPENAI_TTS_USD_PER_1M * 1e6) / 1e6;
}

function estimateDeepgramTtsUsd(o) {
  if (!o || typeof o !== "object") return 0;
  if (Number.isFinite(Number(o.usd)) && Number(o.usd) > 0) return Number(o.usd);
  const chars = Number(o.characters) || 0;
  return Math.round((chars / 1000) * DEEPGRAM_TTS_USD_PER_1K * 1e6) / 1e6;
}

function estimateFishTtsUsd(o) {
  if (!o || typeof o !== "object") return 0;
  if (Number.isFinite(Number(o.usd)) && Number(o.usd) > 0) return Number(o.usd);
  const chars = Number(o.characters) || 0;
  return Math.round((chars / 1000) * FISH_TTS_USD_PER_1K * 1e6) / 1e6;
}

function estimateDeepgramSttUsd(o) {
  if (!o || typeof o !== "object") return 0;
  if (Number.isFinite(Number(o.usd)) && Number(o.usd) > 0) return Number(o.usd);
  const sec = Number(o.duration_sec) || 0;
  return Math.round((sec / 60) * DEEPGRAM_STT_USD_PER_MIN * 1e6) / 1e6;
}

function stageTimings(turn) {
  const stages = turn?.stages && typeof turn.stages === "object" ? turn.stages : {};
  const list = [];
  for (const [id, st] of Object.entries(stages)) {
    const ms = Number(st?.ms);
    if (!Number.isFinite(ms) || ms < 0) continue;
    list.push({
      stage: id,
      ms: Math.round(ms),
      status: st.status || null,
    });
  }
  list.sort((a, b) => b.ms - a.ms);
  const total_ms = list.reduce((a, s) => a + s.ms, 0);
  // Listening is the user talking and play is clip length — neither is processing latency.
  const longest =
    list.find((s) => s.stage !== "play" && s.stage !== "listening") || null;
  return { total_ms, longest, stages: list.slice(0, 12) };
}

function summarizeTurn(turn) {
  if (!turn) return null;
  const timing = stageTimings(turn);
  const spend = turn.spend || {};
  const cg = spend.chatgpt;
  const el = spend.elevenlabs;
  const oai = spend.openai_tts;
  const fish = spend.fish_tts;
  const dg = spend.deepgram_tts;
  const dgStt = spend.deepgram_stt;
  return {
    id: turn.id || null,
    source: turn.source || null,
    question: turn.question ? String(turn.question).slice(0, 120) : null,
    answer: turn.answer ? String(turn.answer).slice(0, 120) : null,
    started_at: turn.startedAt
      ? new Date(turn.startedAt).toISOString()
      : null,
    longest_stage: timing.longest,
    total_stage_ms: timing.total_ms,
    stages: timing.stages,
    spend: {
      chatgpt_usd: cg ? Number(cg.usd) || 0 : 0,
      chatgpt_tokens: cg ? Number(cg.total_tokens) || 0 : 0,
      gemini_usd: Number(spend.gemini?.usd) || 0,
      gemini_tokens: Number(spend.gemini?.total_tokens) || 0,
      elevenlabs_credits: el
        ? Number(el.character_cost) || Number(el.characters) || 0
        : 0,
      elevenlabs_usd: el ? estimateElevenUsd(el) : 0,
      openai_tts_chars: oai ? Number(oai.characters) || 0 : 0,
      openai_tts_usd: oai ? estimateOpenAiTtsUsd(oai) : 0,
      fish_tts_chars: fish ? Number(fish.characters) || 0 : 0,
      fish_tts_usd: fish ? estimateFishTtsUsd(fish) : 0,
      deepgram_tts_chars: dg ? Number(dg.characters) || 0 : 0,
      deepgram_tts_usd: dg ? estimateDeepgramTtsUsd(dg) : 0,
      deepgram_stt_sec: dgStt ? Number(dgStt.duration_sec) || 0 : 0,
      deepgram_stt_usd: dgStt ? estimateDeepgramSttUsd(dgStt) : 0,
    },
  };
}

function summarizeSpend(ledger) {
  if (!ledger?.today && !ledger?.todayUsd) {
    return { ok: false, error: "no ledger" };
  }
  const today = ledger.today || {};
  const week = ledger.week || {};
  const cg = today.chatgpt || {};
  const el = today.elevenlabs || {};
  const oai = today.openai_tts || {};
  const fish = today.fish_tts || {};
  const dg = today.deepgram_tts || {};
  const dgStt = today.deepgram_stt || {};
  const wcg = week.chatgpt || {};
  const wel = week.elevenlabs || {};
  const woai = week.openai_tts || {};
  const wfish = week.fish_tts || {};
  const wdg = week.deepgram_tts || {};
  const wdgStt = week.deepgram_stt || {};
  return {
    ok: true,
    today_key: ledger.todayKey || null,
    today_usd: Number(ledger.todayUsd) || 0,
    today: {
      chatgpt_tokens: Number(cg.total_tokens) || 0,
      chatgpt_usd: Number(cg.usd) || 0,
      chatgpt_calls: Number(cg.calls) || 0,
      gemini_tokens: Number(today.gemini?.total_tokens) || 0,
      gemini_usd: Number(today.gemini?.usd) || 0,
      gemini_calls: Number(today.gemini?.calls) || 0,
      elevenlabs_chars: Number(el.characters) || 0,
      elevenlabs_credits: Number(el.character_cost) || 0,
      elevenlabs_usd: estimateElevenUsd(el),
      elevenlabs_calls: Number(el.calls) || 0,
      openai_tts_chars: Number(oai.characters) || 0,
      openai_tts_usd: estimateOpenAiTtsUsd(oai),
      openai_tts_calls: Number(oai.calls) || 0,
      fish_tts_chars: Number(fish.characters) || 0,
      fish_tts_usd: estimateFishTtsUsd(fish),
      fish_tts_calls: Number(fish.calls) || 0,
      deepgram_tts_chars: Number(dg.characters) || 0,
      deepgram_tts_usd: estimateDeepgramTtsUsd(dg),
      deepgram_tts_calls: Number(dg.calls) || 0,
      deepgram_stt_sec: Number(dgStt.duration_sec) || 0,
      deepgram_stt_usd: estimateDeepgramSttUsd(dgStt),
      deepgram_stt_calls: Number(dgStt.calls) || 0,
    },
    week: {
      chatgpt_tokens: Number(wcg.total_tokens) || 0,
      chatgpt_usd: Number(wcg.usd) || 0,
      gemini_tokens: Number(week.gemini?.total_tokens) || 0,
      gemini_usd: Number(week.gemini?.usd) || 0,
      elevenlabs_credits: Number(wel.character_cost) || 0,
      elevenlabs_usd: estimateElevenUsd(wel),
      openai_tts_chars: Number(woai.characters) || 0,
      openai_tts_usd: estimateOpenAiTtsUsd(woai),
      fish_tts_chars: Number(wfish.characters) || 0,
      fish_tts_usd: estimateFishTtsUsd(wfish),
      deepgram_tts_chars: Number(wdg.characters) || 0,
      deepgram_tts_usd: estimateDeepgramTtsUsd(wdg),
      deepgram_stt_sec: Number(wdgStt.duration_sec) || 0,
      deepgram_stt_usd: estimateDeepgramSttUsd(wdgStt),
    },
  };
}

function summarizeQuota(q) {
  if (!q || q.ok === false) {
    return {
      ok: false,
      error: q?.error || "quota unavailable",
    };
  }
  return {
    ok: true,
    character_remaining: Number(q.character_remaining) || 0,
    character_limit: Number(q.character_limit) || 0,
    tier: q.tier || null,
  };
}

/**
 * @param {object} [opts]
 * @param {"all"|"spend"|"timing"|"pc"|"quota"} [opts.focus]
 */
export async function fetchDashboardStats({ focus = "all" } = {}) {
  const f = String(focus || "all").toLowerCase();
  let snap = null;
  try {
    const res = await fetch(`${HUB_BASE}/snapshot`, {
      signal: AbortSignal.timeout(1200),
    });
    if (res.ok) snap = await res.json();
  } catch {
    snap = null;
  }

  if (!snap) {
    // Hub down: still answer PC / empty spend honestly.
    if (f === "pc" || f === "all") {
      const pc = await fetchPcStats();
      return {
        ok: pc.ok,
        hub: false,
        focus: f,
        error: pc.ok ? null : pc.error || "debug hub offline",
        pc,
        hint: "Debug dashboard hub is offline; only local PC stats may be available.",
      };
    }
    return {
      ok: false,
      hub: false,
      focus: f,
      error: "debug hub offline — start the debug dashboard",
    };
  }

  const turns = Array.isArray(snap.turns) ? snap.turns : [];
  const current =
    turns.find((t) => t.id === snap.currentTurnId) || turns[0] || null;
  const recent = turns.slice(0, 8).map(summarizeTurn).filter(Boolean);

  // Longest stage across recent finished turns (for "which stage took longest")
  let longest_overall = null;
  for (const t of recent) {
    const L = t?.longest_stage;
    if (!L) continue;
    if (!longest_overall || L.ms > longest_overall.ms) {
      longest_overall = {
        stage: L.stage,
        ms: L.ms,
        turn_id: t.id,
        source: t.source,
        question: t.question,
      };
    }
  }

  const out = {
    ok: true,
    hub: true,
    focus: f,
    talk_mode: snap.talkMode || null,
    tts_provider: snap.ttsProviderLabel || snap.ttsProvider || null,
    as_of: new Date().toISOString(),
  };

  if (f === "all" || f === "spend" || f === "quota") {
    out.spend = summarizeSpend(snap.ledger);
    out.elevenlabs_quota = summarizeQuota(snap.elevenlabsQuota);
  }
  if (f === "all" || f === "timing") {
    out.current_turn = summarizeTurn(current);
    out.recent_turns = recent;
    out.longest_stage_recent = longest_overall;
  }
  if (f === "all" || f === "pc") {
    const rawPc = snap.systemStats;
    // Prefer hub sample only when it includes motherboard fields; otherwise
    // fetchPcStats falls through to a local Win32_BaseBoard sample.
    const hubHasBoard =
      rawPc && Object.prototype.hasOwnProperty.call(rawPc, "boardPorts");
    out.pc =
      rawPc && (rawPc.ok || rawPc.memTotal) && hubHasBoard
        ? summarizePcStats(rawPc)
        : await fetchPcStats();
  }

  return out;
}

export function formatDashboardStats(s) {
  if (!s?.ok) {
    return `Live dashboard lookup failed: ${s?.error || "unavailable"}.`;
  }
  const bits = [];
  bits.push(
    s.hub
      ? "Live debug dashboard (authoritative):"
      : "Partial stats (debug hub offline):"
  );

  if (s.spend?.ok) {
    const t = s.spend.today;
    bits.push(
      `Today spend ~$${Number(s.spend.today_usd || 0).toFixed(4)}: ` +
        `ChatGPT ${t.chatgpt_tokens} tokens (${Number(t.chatgpt_usd).toFixed(5)}), ` +
        `Gemini Live ${t.gemini_tokens || 0} tokens (${Number(t.gemini_usd || 0).toFixed(5)}), ` +
        `Deepgram STT ${Number(t.deepgram_stt_sec || 0).toFixed(1)}s (~$${Number(t.deepgram_stt_usd || 0).toFixed(5)}), ` +
        `Deepgram TTS ${t.deepgram_tts_chars || 0} chars (~$${Number(t.deepgram_tts_usd || 0).toFixed(5)}), ` +
        `ElevenLabs ${t.elevenlabs_credits} credits / ${t.elevenlabs_chars} chars (~$${Number(t.elevenlabs_usd).toFixed(4)}), ` +
        `Fish Audio ${t.fish_tts_chars || 0} chars (~$${Number(t.fish_tts_usd || 0).toFixed(5)}), ` +
        `OpenAI TTS ${t.openai_tts_chars} chars (~$${Number(t.openai_tts_usd).toFixed(5)}).`
    );
  }
  if (s.elevenlabs_quota?.ok) {
    const q = s.elevenlabs_quota;
    bits.push(
      `ElevenLabs quota ${q.character_remaining} of ${q.character_limit} characters left` +
        (q.tier ? ` (${q.tier})` : "") +
        "."
    );
  }
  if (s.longest_stage_recent) {
    const L = s.longest_stage_recent;
    bits.push(
      `Longest processing stage recently (excludes play/speech length): ${L.stage} at ${L.ms} ms` +
        (L.source ? ` on a ${L.source} turn` : "") +
        "."
    );
  }
  if (s.current_turn?.longest_stage) {
    const L = s.current_turn.longest_stage;
    bits.push(
      `Current/latest turn longest processing stage (excludes listening and play): ${L.stage} at ${L.ms} ms ` +
        `(turn total including play ${s.current_turn.total_stage_ms} ms).`
    );
    if (s.current_turn.stages?.length) {
      bits.push(
        "Latest turn stage timings: " +
          s.current_turn.stages
            .map((x) => `${x.stage} ${x.ms}ms`)
            .join(", ") +
          "."
      );
    }
  }
  if (s.pc?.ok) {
    bits.push(
      `PC ${s.pc.hostname || ""}: RAM ${s.pc.ram_total_gb} GB total ` +
        `(${s.pc.ram_used_gb} used / ${s.pc.ram_free_gb} free)` +
        (s.pc.ram_type || s.pc.ram_speed_mts != null
          ? `; ${[s.pc.ram_type, s.pc.ram_speed_mts != null ? `${s.pc.ram_speed_mts} MT/s` : null].filter(Boolean).join(" ")}`
          : "") +
        (s.pc.motherboard ? `; motherboard ${s.pc.motherboard}` : "") +
        (s.pc.cpu_load_pct != null ? `; CPU load ${s.pc.cpu_load_pct}%` : "") +
        (s.pc.cpu_name ? `; CPU ${s.pc.cpu_name}` : "") +
        (s.pc.gpu_name ? `; GPU ${s.pc.gpu_name}` : "") +
        "."
    );
    const io = s.pc.motherboard_io;
    if (io) {
      const ioBits = [];
      if (io.ports_summary) ioBits.push(`I/O ${io.ports_summary}`);
      if (io.slots_summary) ioBits.push(`slots ${io.slots_summary}`);
      if (io.cpu_base_clock_mhz != null) {
        ioBits.push(`CPU base/bus clock ${io.cpu_base_clock_mhz} MHz`);
      }
      if (s.pc.ram_type || s.pc.ram_speed_mts != null) {
        ioBits.push(
          `memory bus ${[s.pc.ram_type, s.pc.ram_speed_mts != null ? `${s.pc.ram_speed_mts} MT/s` : null].filter(Boolean).join(" ")}`
        );
      }
      if (ioBits.length) {
        bits.push(
          `Motherboard detail (${s.pc.motherboard || "board"}): ${ioBits.join("; ")}. ` +
            "When asked about ports, slots, bus speed, or board I/O, answer from this list — do not say you cannot see the motherboard details."
        );
      }
    }
    if (s.pc.top_ram?.length) {
      bits.push(
        "Top windowed apps by RAM: " +
          s.pc.top_ram
            .slice(0, 4)
            .map((a) => `${a.name} ${a.mem_mb} MB`)
            .join("; ") +
          "."
      );
    }
  }
  if (s.tts_provider) bits.push(`TTS voice provider: ${s.tts_provider}.`);
  bits.push("Answer from these dashboard numbers only.");
  return bits.join(" ");
}

export const DASHBOARD_STATS_TOOL_DEF = {
  type: "function",
  function: {
    name: "get_dashboard_stats",
    description:
      "Read the live Tiny Engineer debug dashboard: today's ChatGPT/ElevenLabs/Fish Audio/OpenAI TTS spend, ElevenLabs quota left, which pipeline stage took longest, recent turn timings, and PC RAM/CPU/GPU. Use for spend, credits, tokens, quota, latency, longest stage, or dashboard questions.",
    parameters: {
      type: "object",
      properties: {
        focus: {
          type: "string",
          enum: ["all", "spend", "timing", "pc", "quota"],
          description:
            "all=everything; spend=today/week dollars & credits; timing=longest stage & turn timings; pc=RAM/CPU/GPU; quota=ElevenLabs characters left",
        },
      },
      additionalProperties: false,
    },
  },
};

export async function runDashboardStatsTool(args = {}) {
  return fetchDashboardStats({ focus: args.focus || "all" });
}
