"use strict";

const $ = (id) => document.getElementById(id);

function setStatus(text, kind) {
  const el = $("status");
  el.textContent = text || "";
  el.className = "status" + (kind ? ` ${kind}` : "");
}

async function load() {
  const setup = await window.hostApi.getSetup();
  const env = setup.env || {};
  $("url").value = env.TINY_ENGINEER_URL || "http://tiny-engineer.local";
  $("token").value = env.TINY_ENGINEER_TOKEN || "";
  $("openai").value = env.OPENAI_API_KEY || "";
  $("elevenKey").value = env.ELEVENLABS_API_KEY || "";
  $("elevenVoice").value = env.ELEVENLABS_VOICE_ID || "";
  $("autostart").checked = setup.autostart !== false;
  $("cursorSkill").checked = Boolean(setup.installCursorSkill);

  const deps = await window.hostApi.checkDeps();
  const lines = [];
  lines.push(
    deps.node
      ? `<div class="ok">Node: ready</div>`
      : `<div class="bad">Node: missing — run fetch-runtime or install Node</div>`
  );
  lines.push(
    deps.ffmpeg
      ? `<div class="ok">ffmpeg: ready</div>`
      : `<div class="bad">ffmpeg: missing — run fetch-runtime</div>`
  );
  lines.push(
    deps.pythonWake
      ? `<div class="ok">Wake word (Python/openwakeword): ready</div>`
      : `<div class="bad">Wake word: install Python + openwakeword (F8 still works)</div>`
  );
  lines.push(
    deps.debugHub
      ? `<div class="ok">Debug dashboard: bundled</div>`
      : `<div class="bad">Debug dashboard: missing from payload</div>`
  );
  $("deps").innerHTML = lines.join("");
}

$("testSpeak").addEventListener("click", async () => {
  setStatus("Speaking…");
  $("testSpeak").disabled = true;
  try {
    await window.hostApi.saveSetup({
      TINY_ENGINEER_URL: $("url").value,
      TINY_ENGINEER_TOKEN: $("token").value,
      OPENAI_API_KEY: $("openai").value,
      ELEVENLABS_API_KEY: $("elevenKey").value,
      ELEVENLABS_VOICE_ID: $("elevenVoice").value,
      autostart: $("autostart").checked,
      installCursorSkill: $("cursorSkill").checked,
      markDone: false,
    });
    const r = await window.hostApi.testSpeak("Tiny Engineer Host is ready.");
    if (r.ok) setStatus("Heard that on the robot? You’re good.", "ok");
    else setStatus(r.error || "Speak failed", "error");
  } catch (e) {
    setStatus(String(e?.message || e), "error");
  } finally {
    $("testSpeak").disabled = false;
  }
});

$("save").addEventListener("click", async () => {
  setStatus("Saving…");
  $("save").disabled = true;
  try {
    const r = await window.hostApi.saveSetup({
      TINY_ENGINEER_URL: $("url").value,
      TINY_ENGINEER_TOKEN: $("token").value,
      OPENAI_API_KEY: $("openai").value,
      ELEVENLABS_API_KEY: $("elevenKey").value,
      ELEVENLABS_VOICE_ID: $("elevenVoice").value,
      autostart: $("autostart").checked,
      installCursorSkill: $("cursorSkill").checked,
      markDone: true,
    });
    if (!r.ok) {
      setStatus(r.error || "Save failed", "error");
      return;
    }
    setStatus("Saved. Starting Host…", "ok");
    await window.hostApi.closeSetup();
  } catch (e) {
    setStatus(String(e?.message || e), "error");
  } finally {
    $("save").disabled = false;
  }
});

load().catch((e) => setStatus(String(e?.message || e), "error"));
