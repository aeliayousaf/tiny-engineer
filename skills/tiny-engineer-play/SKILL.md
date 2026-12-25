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

**USB audio (default when plugged in).** `speak.mjs` and Gemini Live send speech
over the USB cable (`brain/serial/robot-serial.mjs`, firmware `src/serial/play.cpp`)
instead of Wi-Fi, so Wi-Fi stalls cannot make the voice stutter. If the robot is
not plugged in or the port is busy, that clip falls back to Wi-Fi `/play`.
Pick the link in the dashboard toolbar (**Audio**: Auto / USB only / Wi-Fi only);
the choice is saved in `%APPDATA%\tiny-engineer\audio-transport` and overrides
`TINY_ENGINEER_AUDIO_TRANSPORT=auto|serial|http` (default `auto`). USB only never
falls back, so speech fails if the cable is out. The header chip
(**Voice · USB / Wi-Fi**) shows which link the last clip used.
**High-memory warning.** Switch it on/off with the **Mem Warn** button in the dashboard
toolbar (saved in `%APPDATA%\tiny-engineer\memory-alert`). While the dashboard hub runs, the robot says "Warning.
Memory utilization is X gigabytes, and that is high." once when used RAM reaches
`MEMORY_ALERT_GB` (default 20; `0` turns it off). It re-arms after usage drops 1 GB
below the limit and repeats every `MEMORY_ALERT_REPEAT_MIN` minutes (default 30)
while still high.
`TINY_ENGINEER_PORT=COM3` (empty = autodetect VID 303A). Sound effects
(`play-wav.ps1`, idle fart, hook chatter curl path) still use Wi-Fi.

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
~8 turns, expires after 45 minutes).

**Conversational session** — after **Hey Jarvis** or F8, Jarvis stays in a
multi-turn listen window (~45s idle, max ~12 turns) so follow-ups like “and
tomorrow?” or “play it” need **no second wake**. Flag:
`%APPDATA%\tiny-engineer\conversation-session.json`. **Hard stop** (ends the
session immediately): say **stand down** (primary), or `go to sleep` /
`stop listening` / `that's all` / `goodbye`. The keyboard shortcut **Ctrl+Space**
does the same from anywhere (Classic or Live: cuts the reply mid-speech, closes
the mic and ends the session; low beep). Idle timeout also returns to
wake-only. F8 push-to-talk still works when the room is noisy. Webcam eyes
only attach when the ask is clearly visual.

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
pause → Whisper → brain → robot speak → **keep listening** for follow-ups until
idle / hard stop. Does not need the see-ui window focused.

Wake uses on-device openWakeWord (`hey_jarvis`), then a short STT confirm on the
pre-roll so only **Hey Jarvis** wakes — bare “Jarvis” is rejected before the beep.
Disable with `-NoWakeWord`, or `TINY_ENGINEER_WAKE_WORD=off` in
`%APPDATA%\tiny-engineer\env`. Optional: `TINY_ENGINEER_SESSION_IDLE_MS=45000`,
`TINY_ENGINEER_SESSION_MAX_TURNS=12`.

### Interrupt Jarvis (barge-in)

Talk over Jarvis while he answers and he stops mid-sentence, then answers the
new ask. `chat.mjs` runs in the background while `scripts/barge-in.py` listens:

- `speak.mjs` publishes each clip it sends (`%TEMP%\te-play-ref.json` + WAV).
  barge-in feeds it to WebRTC AEC3 (`livekit` package) as the echo reference,
  so the robot's own voice is removed from the webcam mic.
- Silero VAD on the cleaned audio: about 250 ms of speech while the robot
  talks (or within 2.5 s after a sentence) interrupts. **Hey Jarvis** or **F8**
  interrupt any time during the turn, also while it is still thinking.
- global-ptt kills the reply (the robot speaker stops at once), and
  `brain/mark-interrupted.mjs` cuts the last reply in `brain-history.json` to
  the words heard, with an `[interrupted…]` marker.
- barge-in keeps recording from 0.5 s before the trigger until you pause, so
  the first words are kept. The new ask runs as a session follow-up.

Logs: `%TEMP%\te-barge-out.txt` (`VAD p=… db=… armed=…`, `BARGE reason=…`).
Off: `TE_BARGE_IN=0`. Tuning in `%APPDATA%\tiny-engineer\env`:
`TE_BARGE_VAD=0.6`, `TE_BARGE_SPEECH_MS=250`, `TE_BARGE_MIN_DBFS=-50`.

### Dance to music

While idle, `wake-local.py` also listens for room music (`music_detect.py`:
continuous sound above a capped ambient floor plus a steady 60–185 BPM pulse,
with hysteresis for vocal bridges and track gaps). After about 5–9 s of music it
posts `POST /anim?name=dance` and re-posts every 6 s; about 7 s after the music
stops it posts `none`. Robot speech is ignored. Needs firmware with the `dance`
animation (it stops by itself 90 s after the last re-post). Logs:
`MUSIC beat=… active=… bpm=…` in `%TEMP%\te-wake-local-out.txt`. Off:
`TE_MUSIC_DANCE=0`. Dashboard **Dance on / Dance off** button (or
`node brain/music-dance.mjs on|off`, stored in
`%APPDATA%\tiny-engineer\music-dance`) switches music dancing live — off stops
a dance in progress and ignores music; "Jarvis, dance" still works. Tuning: `TE_MUSIC_BEAT=0.28`, `TE_MUSIC_KEEP_BEAT=0.18`,
`TE_MUSIC_ACTIVE=0.82`, `TE_MUSIC_ON_S=4`, `TE_MUSIC_OFF_S=7`. "Jarvis, dance"
plays the same animation for 16 beats.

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

### Gemini Live voice mode

Dashboard **Voice** select: **Classic** (Whisper → ChatGPT → TTS, default) or
**Gemini Live** (one realtime speech-to-speech session). Also
`node brain/voice-mode.mjs live|classic` (stored in
`%APPDATA%\tiny-engineer\voice-mode`; env `TINY_ENGINEER_VOICE_MODE`).

Set the key once (hidden prompt, never echoed):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.cursor\skills\tiny-engineer-play\scripts\set-gemini-key.ps1"
```

In Live mode, "Jarviis" or F8 opens `brain/live/live-session.mjs`: the wake
utterance is streamed in first, then `scripts/live-mic.py` streams the mic
(16 kHz PCM). Gemini's audio is streamed to the robot speaker in one chunked
`POST /play/talking` per reply (talking pose). Talking over Jarvis interrupts
him. The session keeps the same tools as Classic (weather, Spotify, calendar,
dance, …) plus the screen and action tools below. It ends on "stand down"
or Ctrl+Space (immediately), after `LIVE_IDLE_MS` of silence, when Jarvis calls
`end_session`, or on a second F8. If Gemini cannot connect (exit code 3),
the wake turn falls back to Classic.

Env (`%APPDATA%\tiny-engineer\env`): `GEMINI_API_KEY`, `GEMINI_LIVE_MODEL`
(default `gemini-2.5-flash-native-audio-preview-09-2025`), `GEMINI_LIVE_VOICE`
(Charon, Puck, Kore, Fenrir, Aoede, Orus, Leda, Zephyr — also the dashboard
voice picker), `LIVE_IDLE_MS=45000`, `LIVE_SILENCE_MS=700` (end-of-turn
silence), `LIVE_BARGE_RMS=0.10` (mic level that counts as talking over the
robot), `LIVE_PLAY_MODE=stream|clip`, `LIVE_DEBUG=1` (log every server
message), `GEMINI_LIVE_USD_PER_1M_IN=3` /
`_OUT=12` (dashboard spend). Log: `%TEMP%\te-live-session.log`. The dashboard
chip shows connecting / listening / thinking / speaking.

**Your own voice in Live mode.** The Live voice picker also lists
**ElevenLabs**, **Fish Audio** and **OpenAI** (the same keys and voice IDs as
Classic). With one of them, Gemini still listens and thinks, but its audio is
dropped: its reply transcript is voiced sentence by sentence through that
provider and streamed to the robot (adds roughly 0.5–1 s before the first
word). Stored in `%APPDATA%\tiny-engineer\live-speaker` (`gemini` |
`elevenlabs` | `fish` | `openai`); also `node brain/voice-mode.mjs --speaker
elevenlabs` or `LIVE_TTS_PROVIDER` in the env file. TTS spend shows on the
dashboard like Classic.

### Screen overlay (look, point, draw)

In Live mode Jarvis can call `look_at_screen` (DPI-aware capture of one
monitor, sent to Gemini as an image), then `point_at`, `draw`
(circle, box, arrow, label) and `clear_overlay`. With several monitors,
say which one ("screen 3", "the left monitor", "the top one"), or "this
screen" for the monitor under the mouse. Otherwise he uses the main (Windows
primary) monitor, the 5120x1440 ultrawide here, and says which he looked at
(`capture-screenshot.ps1 -List` shows the numbering: left to right, then top
to bottom). Coordinates are pixels in
the latest screenshot; `%TEMP%\te-screen-map.json` maps them to the screen.
Shapes are drawn by `scripts/overlay-window.ps1`: a native, click-through,
topmost transparent window over all monitors that polls `GET /overlay` on
the hub (it starts on demand and exits after 10 idle minutes). Shapes fade
after their TTL. Dashboard **Overlay** button (or `POST /overlay/test`) draws
a test pattern; `http://127.0.0.1:8766/overlay.html` previews shapes in a
browser.

### Open files and folders (`open_path`)

Works in Classic and Live. "Open my Downloads folder", "open the latest
screenshot", "open the budget spreadsheet": `open_path` takes a folder
nickname (downloads, documents, desktop, pictures, screenshots, videos,
music, home) or words to search for (newest match wins for "latest"). It
searches Desktop, Documents, Downloads, Pictures, Videos, Music and OneDrive
up to 5 levels deep; add more folders with `OPEN_PATH_ROOTS=E:\My-Apps;F:\Files`
in `%APPDATA%\tiny-engineer\env`. It never opens programs or scripts
(`.exe`, `.bat`, `.ps1`, `.lnk`, ...) or network paths, and cannot read,
move or delete files. `reveal` shows a file selected in Explorer instead.

### Diagrams (`show_diagram`)

Works in Classic and Live. "Draw a diagram of how this code works", "map out
the login flow", "mind map my project ideas": `show_diagram` takes boxes and
links (`type: flow` — `box` steps, `round` start/end, `diamond` decisions,
labelled arrows, up to 16 boxes) or a topic with branches (`type: mindmap`).
The model never gives coordinates: `brain/diagram.mjs` lays it out (layered
flow, loops routed around the side; direction picked to fit the monitor),
then the overlay draws it on a dark panel in the middle of the monitor under
the mouse (or the one named), building up step by step. It stays up 10
minutes (`minutes`, max 30) or until "close the diagram" (`close: true`) or
the next diagram. Bad input comes back as `problems` the model fixes and
retries. Unlike `draw`, it needs no screenshot.

### 3D modeling (`make_3d_model`, Sculta)

Works in Classic and Live. "Jarvis, 3D model a phone stand 80 mm wide",
"make it taller", "print it". `brain/model3d.mjs` asks a designer model
(`MODEL3D_MODEL`, default `gpt-6.2-astra`; any `gemini-*` id uses
`GEMINI_API_KEY`) for a Sculta-Pipe script, prompted with Sculta's own
`SKILL.md` + `sculta spec`. Then it builds with
[Sculta](https://github.com/wrong-nebula/sculta) in strict mode (watertight,
millimetres). Build errors go back to the designer, up to
`MODEL3D_ATTEMPTS` (default 3) tries. Each build gets its own folder under
`Documents\Jarvis 3D` (`MODEL3D_DIR` overrides): GLB, STL, 3MF, 4-view
`preview.png`, the `.sculta` script and `model.json`.

Actions:

- `make`: build a new model.
- `edit`: change the last model; it saves as a new folder.
- `show`: reopen the viewer.
- `folder`: open the files in Explorer.
- `slicer`: open the 3MF with its default app, such as Bambu Studio.
- `close`: hide the viewer.

The `model3d` HUD panel (hub `/model3d`) shows a rotating GLB viewer, the
4-view render, and recent models. It updates live over SSE. The engine and
the offline viewer are npm deps in `brain/model3d/`; run
`npm install --prefix brain/model3d` after a fresh checkout.

### Screen actions (click / type) — off by default

Dashboard **Actions** toggle (or `node brain/actions-mode.mjs on|off`,
stored in `%APPDATA%\tiny-engineer\actions.json`) lets Live Jarvis use
`click`, `type_text`, `press_keys` and `scroll` through `scripts/actions.ps1`.
A pointer marker shows each click target first. With **Ask first** on
(default), typing, risky keys, and clicks on send/delete/submit-style
targets wait for you to say "yes" out loud — the model cannot confirm by
itself. "No" cancels. With Actions off, the tools refuse and Jarvis says so.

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
- Global PTT wake, barge-in and music dance: Python 3 with `py -m pip install openwakeword onnxruntime sounddevice numpy scipy livekit`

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
| Jarvis cuts himself off | Check `%TEMP%\te-barge-out.txt`; raise `TE_BARGE_VAD` / `TE_BARGE_SPEECH_MS`, or `TE_BARGE_IN=0` |
| Talking over Jarvis does nothing | `py -m pip install livekit`; lower `TE_BARGE_MIN_DBFS`; F8 always interrupts |
| Robot dances to noise / never dances | `MUSIC` lines in `%TEMP%\te-wake-local-out.txt`; tune `TE_MUSIC_BEAT` / `TE_MUSIC_ACTIVE`; flash firmware with `dance` |

