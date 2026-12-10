# Tiny Engineer Host

Windows tray app + NSIS installer so another desk PC gets **Jarvis** (wake / F8),
**speak**, **vision / screenshot**, and the **debug dashboard** without copying
Cursor by hand.

## What it includes

| Piece | Role |
| --- | --- |
| Tray exe | First-run setup, Start/Stop Jarvis, Open debug dashboard, autostart |
| `payload/brain` | Chat brain, speak, **debug-hub server + public UI** |
| `payload/scripts` | `global-ptt`, speak, screenshot, etc. |
| `runtime/node` | Portable Node for child processes |
| `runtime/ffmpeg` | Portable ffmpeg |

Python + `openwakeword` stay a **host prerequisite** for “Hey Jarvis”. F8 works without them (Host passes `-NoWakeWord` when wake deps are missing).

## First run

1. Install via `TinyEngineerHost-Setup-*.exe` (or `npm start` in dev).
2. Enter robot URL, OpenAI key (ElevenLabs optional).
3. **Test speak** → Save.
4. Host starts the **debug hub** (`http://127.0.0.1:8766`) and Jarvis PTT.
5. Tray → **Open debug dashboard** (borderless WebView when available).

Optional **Install Cursor integration** on first-run (or tray → Install Cursor
skill) copies brain/scripts into
`%USERPROFILE%\.cursor\skills\tiny-engineer-play` (does not edit `hooks.json`).

## Build (Windows x64)

From this folder (`skills/tiny-engineer-play/host`):

```powershell
npm install
npm run fetch-runtime   # Node zip + ffmpeg essentials into runtime/
npm run stage-payload   # brain/ + scripts/ + debug-hub UI into payload/
npm start               # Electron tray (dev)
npm run dist            # NSIS Setup under dist/
```

`stage-payload` **fails** if `brain/debug-hub/public/{index.html,app.js,styles.css}` are missing.

## Dev notes

- Unpackaged payload root is the parent skill folder (`../brain`, `../scripts`).
- Packaged paths: `resources/payload`, `resources/runtime`.
- Config: `%APPDATA%\tiny-engineer\env` (same keys as the Play skill).
- Setup gate: `%APPDATA%\tiny-engineer\host-setup-done`.

## Wake word on a new PC

```powershell
py -m pip install openwakeword onnxruntime sounddevice numpy
```

Then Start Jarvis from the tray (with wake). Or keep using F8 only.
