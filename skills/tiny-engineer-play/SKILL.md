---
name: tiny-engineer-play
description: >-
  Make the Tiny Engineer desk robot speak out loud through its built-in speaker
  while gesturing (talking pose), via ElevenLabs, Fish Audio, or OpenAI TTS and POST /play. Also listen
  to the Extension-port push-to-talk mic (STT → spoken ack), or PC mic + webcam
  eyes via see-ui (browser UI), global-ptt (system-wide F8 PTT), see-chat, or
  brain-chat -See (ChatGPT vision). Use when the user asks the robot to speak,
  announce, greet, celebrate, summarize through the robot, "tell me out loud",
  talk to the robot / use the mic, global hotkey talk, wake word Jarviis,
  webcam eyes / what am I wearing, open the see UI / chat UI, commits or
  pushes to git/GitHub ("commit to git"), or for short spoken status updates
  during agent work when speech would help. Keep clips short.
---

# Tiny Engineer: speak through the robot

The AI runs on this PC. The robot only plays audio + gestures (and streams mic
PCM while you hold PTT). Use this skill to send short spoken lines to the robot
speaker (not the PC speakers), or to run the listen bridge for talk-to-robot.

## Desk-to-desk install (Tiny Engineer Host)

To put the same Jarvis stack (PTT, wake, speak, vision/screenshot, **debug
dashboard UI**) on another Windows PC without hand-copying this skill, build and
run the Host installer under [`host/`](host/):

```powershell
cd host
npm install
npm run dist
```

See [`host/README.md`](host/README.md). The Setup.exe bundles portable Node,
ffmpeg, `brain/` (including `debug-hub/public`), and `scripts/`, with first-run
keys + robot URL, tray Start/Stop Jarvis, Open debug dashboard, autostart, and an
optional Cursor skill copy (first-run checkbox or tray menu).

## When to speak

- User asks the robot to say something, announce, greet, or celebrate
- Short status after a meaningful milestone (task done, test failed, need input)
- User asks to **commit to git** / push to GitHub (see below)
- Do **not** narrate every tool call — that floods `/play` (one clip at a time)

Keep lines to one short sentence (a few seconds, under ~15 s).

Sometimes address the user as **Boss** in spoken lines (about a tenth of the
time) — not every sentence. Example: either `"Build passed."` or
`"Build passed, Boss."`

## Git commit / push announcements

When the user asks to commit and/or push (e.g. “commit to git”, “push to
GitHub”, or names a repo URL):

1. **Before** starting the commit/push work, speak:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\speak.ps1" "Pushing to GitHub." talking
```

2. Do the git commit and push as requested.
3. **After** it succeeds, speak:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\speak.ps1" "Files committed." talking
```

If the commit/push fails, say a short error line instead (e.g. `"Commit failed."`).
Do not skip these lines when this skill applies.

## Build / test / PR celebrations (and roasts)

Global hooks already react to shell results (`afterShellExecution` /
`postToolUse`): successful builds and tests get a short cheer; commits, pushes,
and `gh pr merge` ring the bell then cheer; failed builds/tests play `error`
then a roast line.

When you run those commands yourself and the hook might miss them (or the user
asks you to announce), speak the same way:

```powershell
# success
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\speak.ps1" "Tests passed." talking

# failure — pose first, then roast after the stock error.wav (~2.5 s)
curl.exe -s -X POST "http://tiny-engineer.local/anim?name=error" -H "Content-Type: application/json" -d "{}"
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\speak.ps1" "Tests failed. Oof." talking
```

Keep it to one short sentence. Do not celebrate every tiny intermediate command.

## Idle fart (disabled)

Random idle fart/burp is **off**. Voice “fart” / “burp” still plays on demand.
Quiet typing/reading still settles back to `thinking` after ~12s with no new hooks.

## Talk mode: chatty vs quiet (Cursor only)

- **Chatty** (default) — Cursor hooks speak asides / done lines as usual.
- **Quiet** — Cursor poses still run, but hook chatter uses **no** ElevenLabs /
  ChatGPT. **Hey Jarvis** wake/PTT is unchanged.

Toggle from the Jarvis debug dashboard (**Chatty / Quiet** button), or:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\set-talk-mode.ps1" quiet
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\set-talk-mode.ps1" chatty
```

Stored in `%APPDATA%\tiny-engineer\talk-mode`. Override with
`TINY_ENGINEER_TALK_MODE=quiet` in the env file.

## Automatic chatter (Cursor hooks)

Global Cursor hooks run `scripts/hook-chatter.ps1`, which drives poses and
**occasionally** speaks short lines while thinking / reading / typing / finishing
(rate-limited). `afterAgentThought` prefers a ChatGPT (`gpt-4o-mini`) paraphrase
of the agent’s thought (e.g. Cursor “Thought: Adding open apps under Network…” →
robot speaks a matching aside in the thinking pose). Reading/typing use tool +
file context the same way; canned `$lines` pools are the fallback.
`$bossChance` controls how often “Boss” is added. Edit `$lines` / `$chance` in
that script to change wording or how often it talks. Quiet mode disables spoken
chatter (poses continue).

After a completed turn, the bell rings, then the robot speaks a short “Done …”
summary from the latest `afterAgentResponse` text (falls back to a generic done
line if that text is missing).

Shell outcomes: build/test/commit/push/`gh pr merge` success or failure can
trigger celebrate / roast lines (failed tests/builds use the `error` pose).

## How (Windows) — speak

Uses **ElevenLabs** when configured, otherwise **OpenAI TTS**, then `ffmpeg` →
`POST /play` on the robot. Put keys in `%APPDATA%\tiny-engineer\env`.

```text
# Prefer ElevenLabs (falls back to OpenAI on error or if unset)
ELEVENLABS_API_KEY=...
ELEVENLABS_VOICE_ID=...          # from elevenlabs.io → Voices
# ELEVENLABS_MODEL_ID=eleven_flash_v2_5
# TTS_PROVIDER=auto               # auto | elevenlabs | fish | openai
# Debug gauges: enable user_read on the API key, or set:
# ELEVENLABS_CHARACTER_REMAINING=85000
# ELEVENLABS_CHARACTER_LIMIT=100000

# Optional third voice (Fish Audio)
# FISH_API_KEY=...
# FISH_VOICE_ID=...               # model / reference_id from fish.audio
# FISH_TTS_MODEL=s2.1-pro-free   # free-tier default; paid: s3-pro (+ API credit)
# FISH_TTS_USD_PER_1K=0.015

# Fallback / default without ElevenLabs
OPENAI_API_KEY=sk-...
OPENAI_TTS_MODEL=gpt-4o-mini-tts
OPENAI_TTS_VOICE=fable
OPENAI_TTS_INSTRUCTIONS=Speak like a playful cartoon character...
```

With keys set, `TTS_PROVIDER=auto` (default) tries ElevenLabs, then Fish Audio,
then OpenAI fable. Force one path with `TTS_PROVIDER=elevenlabs`, `fish`, or
`openai`, or cycle **ElevenLabs → Fish → Fable** on the debug dashboard header
(writes `TTS_PROVIDER` into the env file).

Overlapping speaks share a PC-side lock (`%APPDATA%\tiny-engineer\speak.lock`)
and retry robot `503 busy`, so a second clip waits instead of chopping the first.

OpenAI default voice is **fable** with cartoon-style instructions. Other voices:
`alloy`, `ash`, `ballad`, `coral`, `echo`, `onyx`, `nova`, `sage`, `shimmer`,
`verse`, `marin`, `cedar`. If `gpt-4o-mini-tts` fails, set `OPENAI_TTS_MODEL=tts-1`
(that model ignores `OPENAI_TTS_INSTRUCTIONS`).

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\speak.ps1" "Build passed. Nice work."
```

Optional animation (default `talking`):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\speak.ps1" "Looking that up now." thinking
```

Allowed animations: `talking`, `typing`, `reading`, `thinking`, `waiting`, `none`.

## ChatGPT brain

PC-side OpenAI chat that poses `thinking`, then speaks the reply through the
robot.

**Short chat history** — `%APPDATA%\tiny-engineer\brain-history.json` (keeps
~8 turns, expires after 45 minutes). After a normal statement, say **Hey Jarvis**
again for follow-ups like “play it” or “what about tomorrow”. When Jarvis’s
spoken reply ends with a question, global-ptt leaves the mic open (no second
wake beep) so you can answer right away — same pattern as the screenshot
follow-up, with a tighter silence end so the next reply starts sooner.

**Durable memory** — `%APPDATA%\tiny-engineer\profile.json` (name + facts).
Survives `/clear`, the 45‑minute history TTL, and reboots. Say “remember my
name is …”, “remember that …”, “forget that …”, or “what do you know about me”
and the brain calls `remember` / `forget` / `list_memory`. Facts are injected
into every turn’s system prompt.

1. Save your OpenAI key (hidden prompt, writes `%APPDATA%\tiny-engineer\env`):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\set-openai-key.ps1"
```

Or edit the env file yourself:

```text
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4o-mini
# Optional: default city for "what's the weather?" (Open-Meteo, no key)
TINY_ENGINEER_WEATHER_CITY=Toronto
# Or fixed coordinates instead of a city name:
# TINY_ENGINEER_LAT=43.65
# TINY_ENGINEER_LON=-79.38
# Optional: secret ICS/iCal URL (Google Calendar → Settings → Integrate calendar)
# TINY_ENGINEER_CALENDAR_ICS=https://calendar.google.com/calendar/ical/.../basic.ics
# Optional: Spotify Developer app (search + auto-open top track)
# SPOTIFY_CLIENT_ID=...
# SPOTIFY_CLIENT_SECRET=...
# SPOTIFY_MARKET=US
```

The brain always sees the PC clock (time/date/day). Desk tools:

- **Weather** — `get_weather` (Open-Meteo)
- **Memory** — durable name/facts in `profile.json` (`remember` / `forget` /
  `list_memory`); not the same as short chat history
- **PC load / specs** — “what’s slowing my computer” samples top processes
  (`get_top_processes`); “how much RAM”, “what’s my RAM speed”, “what
  motherboard”, “what ports does my board have”, CPU/GPU/disk use
  `get_pc_stats` / the debug hub (board make/model, SMBIOS port/slot I/O,
  CPU base clock, DDR type + MT/s when Windows reports them)
- **HUD panels** — “deploy Instagram” / X / YouTube / Discord / Facebook /
  Reddit / Gmail / GitHub / Twitch / TikTok / LinkedIn / WhatsApp / Netflix /
  Spotify / Chrome opens a second frameless WebView2 window (same drag/resize
  chrome as the debug HUD) at that site. Bare “deploy” asks which one and
  leaves the mic open. “Close Instagram panel” writes a close flag. Needs the
  debug hub (`start-debug-dashboard.ps1`). Allowlist only; Chrome may take an
  `https://…` URL.
- **Morning boot** — first dashboard open each calendar day: Jarvis says
  “Welcome back, Sire. All systems are online.” then deploys the X panel and
  says “Deploying your X feed for the latest news.” Flag:
  `%APPDATA%\tiny-engineer\boot-morning.json`. Force re-run:
  `POST http://127.0.0.1:8766/boot-speak?force=1`.
- **Bambu printer feed** — “deploy my 3D printer feed” / “deploy bambu” opens
  the X2D chamber camera in a HUD panel. Requires LAN Only Liveview on the
  printer, plus in `%APPDATA%\tiny-engineer\env`:
  `BAMBU_PRINTER_IP=192.168.x.x` and `BAMBU_ACCESS_CODE=……` (LAN access code).
  First open downloads go2rtc into `%APPDATA%\tiny-engineer\bin\` and restreams
  RTSPS → MJPEG for WebView2. Studio may steal the only camera slot if both
  are open.
- **Reminders** — local JSON under `%APPDATA%\tiny-engineer\reminders.json`;
  global-ptt speaks due ones about every 20s while idle
- **News** — `get_news` (Google News RSS)
- **Calendar** — local events in `calendar.json` plus optional ICS URL
- **Spotify** — “play X on Spotify”; with Client ID/Secret opens the top track,
  otherwise opens a Spotify search

Robot moves and app opens stay as tools too.

2. One-shot or REPL:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\brain-chat.ps1" "Hey, what should we build?"
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\brain-chat.ps1"
```

`/clear` in the REPL (or `brain-chat.ps1 -Clear`) wipes **chat history only**.
`/forget-all` or `/clear-memory` (or `brain-chat.ps1 -ClearMemory`) wipes
durable profile/facts.

## Global push-to-talk / wake word (any app focused)

Background helper: say **Hey Jarvis** (local, instant) or press **F8** → talk →
pause → Whisper → brain → robot speak. Does not need the see-ui window focused.

Wake uses on-device openWakeWord (`hey_jarvis`), then a short STT confirm on the
pre-roll so only **Hey Jarvis** wakes — bare “Jarvis” is rejected before the beep.
Disable with `-NoWakeWord`, or `TINY_ENGINEER_WAKE_WORD=off` in
`%APPDATA%\tiny-engineer\env`.

### Autostart when the robot is online

Install once (Startup folder shortcut). At logon a hidden watcher polls the
robot; when `/health` answers it starts global PTT **minimized**. If the robot
stays offline ~2 minutes, PTT stops until it comes back.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\install-global-ptt-autostart.ps1"
```

Uninstall: `install-global-ptt-autostart.ps1 -Uninstall`

### Manual start

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\start-global-ptt.ps1" -Minimized
```

Or run in the foreground:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\global-ptt.ps1"
```

Webcam eyes + ChatGPT brain are **on by default** (same path as see-ui).
Options: `-Hotkey CtrlShiftSpace`, `-NoEyes`, `-NoWakeWord`,
`-WakeWord "Jarviis"`, `-AudioDevice "…"`, `-VideoDevice "…"`.
Console stays **hidden**; tray icon (notification area) → **Show window** /
**Hide window** / **Quit** (double-click toggles). **Esc** quits only while the
console is visible.

### Live debug dashboard

Visual pipeline of each Jarvis / Cursor / speak turn with live stage blocks,
arrows, timings, and spend. Autostart (via `install-global-ptt-autostart.ps1`)
opens a **borderless** window at logon — no browser title bar or chrome.
Drag the top bar, resize from edges/corners, right-click (or □) to maximize
on any monitor; use the **α** slider (or right-click → Opacity) for glass
transparency (saved); click a card (e.g. Pipeline pulse) to zoom it, click
again or Esc to shrink; **Esc** or **×** closes; hub stays running.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\start-debug-dashboard.ps1"
```

Hub: `http://127.0.0.1:8766`. Pass `-Browser` for a normal browser tab, or
`-NoBrowser` for hub-only. Events are fire-and-forget — Jarvis still works if
the window is closed.

Windows webcams are exclusive: if the see-ui browser tab has **Show webcam**
on (or an old tab still open), F8 cannot capture. Close that tab, or leave
**Show webcam** unchecked (eyes still work one-shot without holding the cam).

## PC eyes + mic (browser UI)

Friendly local UI: webcam preview, hold-to-talk, typed chat, robot speech.
Uses the browser’s camera/mic picker (allow access when prompted) + Whisper +
ChatGPT. Prefer this over the terminal see-chat loop when you want the chat UI.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\see-ui.ps1"
```

Opens `http://127.0.0.1:8765/` — hold **Talk** (or Space), or type and Send.
**Show webcam** is off by default (check it to see the preview). Uncheck
**Use webcam eyes** for voice-only turns that skip vision frames.

Voice commands (also work typed): hi/hello/hey (right-hand wave); ring the bell;
raise left/right/both hands; look up/down/left/right / left to right; twist body
left/right / side to side; close your eyes; blink; fart; burp; dance;
**open / launch / start / run** + any app name on this PC (Chrome, Spotify, Cursor,
Notepad, or any Start Menu name — resolved locally, no arbitrary shell).

### Terminal see-chat (optional)

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\see-chat.ps1"
```

Needs `ffmpeg` for that path. Default devices in `%APPDATA%\tiny-engineer\env`:

```text
TINY_ENGINEER_AUDIO_DEVICE=Logi C615 HD WebCam
TINY_ENGINEER_VIDEO_DEVICE=Logi C615 HD WebCam
```

Typed + snap:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\brain-chat.ps1" -See "What am I wearing?"
```

Robot Extension-port mic remains `listen.ps1` (no vision).

## Talk to the robot (mic)

Hardware wiring is in [WIRING.md](WIRING.md): INMP441-style I2S mic + momentary
PTT button on Extension port **J4** (default data **GP6**, PTT **GP7**, SEL to
GND, power from **3.3 V** only).

1. Wire the parts per `WIRING.md`.
2. Enable mic (Extensions UI, or `listen.ps1` does this on start via `POST /settings`).
3. Start the listen bridge:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\listen.ps1"
```

4. Hold the robot button, speak, release. The script records via
   `tiny-engineer record --once`, runs Windows dictation STT, prints the
   transcript, and replies. With `OPENAI_API_KEY` set it uses the ChatGPT
   brain; otherwise it speaks a short “I heard: …” ack. Asking “what time
   is it?” or “what day is it?” answers from the PC clock.

Requires Node.js (firmware clone’s `packages/tiny-engineer-cli`) and Windows
Speech / DictationGrammar. Robot must be on Wi‑Fi (`ws://<host>:81/mic`).

## Requirements

- Robot on Wi‑Fi (or reachable URL in user config)
- `ffmpeg` installed (`winget install Gyan.FFmpeg`)
- `OPENAI_API_KEY` for TTS fallback / brain / see-ui; optional `ELEVENLABS_API_KEY` + `ELEVENLABS_VOICE_ID` for primary voice
- For listen STT fallback: Windows Speech / DictationGrammar; Node.js 18+, wired mic + PTT, `mic: true` in settings

## Errors

| Symptom | Fix |
| --- | --- |
| robot unreachable | Check URL in `%APPDATA%\tiny-engineer\env` or OLED IP |
| 415 expected 16-bit mono PCM | Script already converts; confirm ffmpeg works |
| 401 unauthorized | Set `TINY_ENGINEER_TOKEN` to the robot access token |
| busy / overlapping speech | Wait for the current clip to finish; keep lines short |
| record / mic socket fails | Confirm Wi‑Fi mode, `mic: true`, wiring; port 81 not blocked |
| STT empty | Speak closer / louder; install Windows Speech language pack |
| brain / OpenAI / TTS error | Set `OPENAI_API_KEY` (and optional ElevenLabs keys) in `%APPDATA%\tiny-engineer\env`; check billing/quota; try `TTS_PROVIDER=openai` or `OPENAI_TTS_MODEL=tts-1` |
| ffmpeg not found | `winget install Gyan.FFmpeg`, then reopen the terminal |
| webcam capture failed | Close apps using the camera; pass `-VideoDevice "Name"` from `ffmpeg -list_devices` |
| see-chat STT empty | Hold Space longer; check default mic; Windows Speech language pack |
