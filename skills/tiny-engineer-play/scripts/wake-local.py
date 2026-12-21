#!/usr/bin/env python3
"""
Local wake-word listener for Tiny Engineer (snappy beep + Hey Jarvis gate).

1. openWakeWord "hey_jarvis" hits → beep immediately and start recording.
2. STT confirms the pre-roll in parallel — bare "Jarvis" is rejected (no WAKE).
3. On confirm: keep recording until silence, write WAV + signal, exit.
4. On reject: drop the turn and keep listening (rare false beep).
5. While idle, music_detect watches for room music: the robot dances (POST
   /anim dance, re-posted every 30 s) until the music stops (POST /anim none).
   The dashboard "Dance" toggle (APPDATA/tiny-engineer/music-dance, on/off,
   re-read every second) turns this on/off; TE_MUSIC_DANCE=0 is the default
   when that file does not exist.

Usage:
  python -u wake-local.py
  python -u wake-local.py "Logi C615" 0.5
  python -u wake-local.py "Logi C615" 0.5 C:\\Temp\\te-wake-signal.txt
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from collections import deque
from pathlib import Path

import numpy as np
import sounddevice as sd

try:
    import openwakeword
    from openwakeword.model import Model
except ImportError:
    print(
        "ERR missing openwakeword — run: py -m pip install openwakeword onnxruntime sounddevice numpy",
        flush=True,
    )
    sys.exit(2)

try:
    import winsound
except ImportError:
    winsound = None  # type: ignore

from music_detect import MusicDetector
from te_audio import (
    find_input_device,
    peak_db,
    post_anim,
    read_env,
    read_play_ref,
    robot_speaking,
    write_wav,
)

DANCE_KEEPALIVE_S = 6.0
MUSIC_STATE_JSON = Path(os.environ.get("TEMP", ".")) / "te-music-dancing.json"
# Dashboard toggle: "on" / "off" text. Missing file falls back to TE_MUSIC_DANCE.
MUSIC_DANCE_FLAG = Path(os.environ.get("APPDATA", ".")) / "tiny-engineer" / "music-dance"


def music_dance_wanted() -> bool:
    try:
        if MUSIC_DANCE_FLAG.is_file():
            value = MUSIC_DANCE_FLAG.read_text(encoding="utf-8").strip().lower()
            if value in ("off", "0", "false", "no"):
                return False
            if value in ("on", "1", "true", "yes"):
                return True
    except Exception:
        pass
    return read_env("TE_MUSIC_DANCE", "1") != "0"


def read_music_state() -> dict | None:
    try:
        if not MUSIC_STATE_JSON.is_file():
            return None
        return json.loads(MUSIC_STATE_JSON.read_text(encoding="utf-8"))
    except Exception:
        return None


def write_music_state(dancing: bool, floor: float) -> None:
    try:
        tmp = MUSIC_STATE_JSON.with_suffix(".tmp")
        tmp.write_text(
            json.dumps({"dancing": dancing, "floor": round(floor, 1), "ts": time.time()}),
            encoding="utf-8",
        )
        tmp.replace(MUSIC_STATE_JSON)
    except Exception:
        pass

# Must include "hey" — bare "Jarvis" / "Jarviis" alone must not confirm.
# STT often inserts a comma: "Hey, Jarvis."
HEY_JARVIS_RE = re.compile(
    r"(?i)\bhey[\s,.\-!?]+(?:j\s*a\s*r\s*v\s*i+\s*s|jarvis|jarviis|jarves|jarvey)\b"
)


def write_signal(path: Path, score: float, wav_path: Path, beep_ms: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(
        f"WAKE {score:.3f}\nWAV {wav_path}\nBEEP_MS {beep_ms}\n",
        encoding="utf-8",
    )
    tmp.replace(path)


def hub_mic_live(on: bool, kind: str = "wake", wait: bool = False) -> None:
    """Tell the debug dashboard the mic is open (expands + glows the speak panel)."""
    def _post() -> None:
        try:
            import urllib.request

            base = os.environ.get("TINY_ENGINEER_DEBUG_URL", "http://127.0.0.1:8766").rstrip("/")
            body = json.dumps({"on": on, "kind": kind if on else ""}).encode("utf-8")
            req = urllib.request.Request(
                base + "/mic-live",
                data=body,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            urllib.request.urlopen(req, timeout=1.0).read()
        except Exception:
            pass

    if wait:
        _post()
    else:
        threading.Thread(target=_post, name="hub-mic-live", daemon=True).start()


def beep_ack() -> None:
    try:
        if winsound is not None:
            winsound.Beep(1400, 45)
            winsound.Beep(1050, 55)
        else:
            print("\a", flush=True)
    except Exception:
        pass


def find_transcribe_js() -> Path | None:
    here = Path(__file__).resolve().parent
    candidate = here.parent / "brain" / "transcribe.mjs"
    if candidate.is_file():
        return candidate
    return None


def confirm_hey_jarvis(preroll_wav: Path, transcribe_js: Path | None) -> tuple[bool, str]:
    """STT the pre-roll; accept only if transcript contains Hey Jarvis."""
    node = shutil.which("node") or shutil.which("node.exe")
    if not node or not transcribe_js or not transcribe_js.is_file():
        print("CONFIRM_SKIP no node/transcribe — rejecting candidate", flush=True)
        return False, ""
    try:
        proc = subprocess.run(
            [node, str(transcribe_js), str(preroll_wav)],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        text = (proc.stdout or "").strip()
        if proc.returncode != 0 and not text:
            err = (proc.stderr or "").strip()[:200]
            print(f"CONFIRM_ERR stt_rc={proc.returncode} {err}", flush=True)
            return False, ""
        ok = bool(HEY_JARVIS_RE.search(text))
        return ok, text
    except Exception as exc:
        print(f"CONFIRM_ERR {exc}", flush=True)
        return False, ""


def main() -> int:
    args = sys.argv[1:]
    threshold = 0.5
    signal_path = Path(os.environ.get("TEMP", ".")) / "te-wake-signal.txt"

    if args and (("/" in args[-1]) or ("\\" in args[-1]) or args[-1].lower().endswith(".txt")):
        signal_path = Path(args[-1])
        args = args[:-1]

    if args:
        try:
            threshold = float(args[-1])
            args = args[:-1]
        except ValueError:
            pass
    preferred = " ".join(args) if args else "Logi"

    try:
        openwakeword.utils.download_models()
    except Exception:
        pass

    model = Model(wakeword_models=["hey_jarvis"], inference_framework="onnx")
    device = find_input_device(preferred)
    if device is None:
        print("ERR no input device", flush=True)
        return 3

    info = sd.query_devices(device)
    sample_rate = 16000
    block = 1280  # 80 ms
    need_frames = 3  # ~240 ms sustained score before beep
    preroll_blocks = int(2.0 * sample_rate / block)  # ~2 s
    transcribe_js = find_transcribe_js()
    try:
        if signal_path.exists():
            signal_path.unlink()
    except Exception:
        pass

    print(
        f"READY device={device} name={info.get('name')} threshold={threshold} "
        f"confirm=stt-parallel signal={signal_path}",
        flush=True,
    )

    state: dict = {
        "mode": "wake",  # wake | record | done
        "score": 0.0,
        "hit_frames": 0,
        "preroll": deque(maxlen=preroll_blocks),
        "preroll_snap": None,
        "chunks": [],
        "heard": False,
        "speech_at": None,
        "quiet_since": None,
        "record_t0": None,
        "beep": False,
        "confirm_done": False,
        "confirm_ok": False,
        "confirm_heard": "",
        "confirm_started": False,
    }
    confirm_lock = threading.Lock()

    prev_music = read_music_state()
    prev_fresh = bool(prev_music and (time.time() - float(prev_music.get("ts") or 0)) < 60.0)
    seed_floor = float(prev_music["floor"]) if (prev_fresh and "floor" in prev_music) else None
    music = MusicDetector(initial_floor=seed_floor)
    default_on_needed = music.on_needed
    if prev_fresh and prev_music.get("dancing"):
        # Resuming right after a voice turn while music was already playing.
        music.on_needed = min(default_on_needed, 2)
    music_blocks: deque = deque(maxlen=64)
    music_state = {
        "next_update": time.perf_counter() + 1.0,
        "next_keepalive": 0.0,
        "next_log": 0.0,
        "was_busy": False,
        "enabled": music_dance_wanted(),
    }

    def send_anim_async(name: str) -> None:
        threading.Thread(target=post_anim, args=(name,), name=f"anim-{name}", daemon=True).start()

    def service_music() -> None:
        while music_blocks:
            music.feed(music_blocks.popleft())
        now = time.perf_counter()
        if now < music_state["next_update"]:
            return
        music_state["next_update"] = now + 1.0
        # Dashboard "Dance to music" toggle: re-read every second, no restart needed.
        wanted = music_dance_wanted()
        if wanted != music_state["enabled"]:
            music_state["enabled"] = wanted
            print(f"MUSIC dance {'on' if wanted else 'off'} (dashboard toggle)", flush=True)
            if wanted:
                music.pos_run = 0
            else:
                music_blocks.clear()
                if music.playing:
                    music.playing = False
                    music.pos_run = 0
                    music.neg_run = 0
                    music.bridge_s = 0
                    music.periods.clear()
                    write_music_state(False, music.last["floor"])
                    send_anim_async("none")
        if not wanted:
            music_blocks.clear()
            return
        busy = robot_speaking(read_play_ref())
        just_finished_speaking = bool(music_state["was_busy"] and not busy)
        music_state["was_busy"] = busy
        event = music.update(robot_busy=busy)
        last = music.last
        if now >= music_state["next_log"] or event:
            music_state["next_log"] = now + 5.0
            print(
                f"MUSIC beat={last['beat']:.2f} active={last['active']:.2f} bpm={last['bpm']:.0f} "
                f"floor={last['floor']:.0f} playing={int(music.playing)}"
                + (f" event={event}" if event else ""),
                flush=True,
            )
        if event == "start":
            music.on_needed = default_on_needed
            write_music_state(True, last["floor"])
            send_anim_async("dance")
            music_state["next_keepalive"] = now + DANCE_KEEPALIVE_S
        elif event == "stop":
            write_music_state(False, last["floor"])
            send_anim_async("none")
        elif music.playing and not busy and (just_finished_speaking or now >= music_state["next_keepalive"]):
            write_music_state(True, last["floor"])
            send_anim_async("dance")
            music_state["next_keepalive"] = now + DANCE_KEEPALIVE_S

    min_seconds = 1.15
    silence_seconds = 0.55
    no_speech_seconds = 7.0
    max_seconds = 12.0
    arm_after = 0.3
    speech_db = -30.0
    quiet_db = -34.0

    def reset_wake() -> None:
        state["mode"] = "wake"
        state["hit_frames"] = 0
        state["preroll_snap"] = None
        state["chunks"] = []
        state["heard"] = False
        state["speech_at"] = None
        state["quiet_since"] = None
        state["record_t0"] = None
        state["beep"] = False
        state["confirm_done"] = False
        state["confirm_ok"] = False
        state["confirm_heard"] = ""
        state["confirm_started"] = False

    def start_confirm_async() -> None:
        with confirm_lock:
            if state["confirm_started"]:
                return
            state["confirm_started"] = True
            snap = state.get("preroll_snap")

        def worker() -> None:
            if snap is None or getattr(snap, "size", 0) == 0:
                print("REJECT empty preroll", flush=True)
                state["confirm_ok"] = False
                state["confirm_heard"] = ""
                state["confirm_done"] = True
                return
            preroll_path = Path(os.environ.get("TEMP", ".")) / (
                time.strftime("te-wake-pre-%Y%m%d-%H%M%S")
                + f"-{os.getpid()}.wav"
            )
            pre_pcm = np.clip(snap * 32767.0, -32768, 32767).astype(np.int16)
            write_wav(preroll_path, pre_pcm, sample_rate)
            print(
                f"CANDIDATE score={state['score']:.3f} preroll={preroll_path.name}",
                flush=True,
            )
            ok, heard = confirm_hey_jarvis(preroll_path, transcribe_js)
            try:
                preroll_path.unlink(missing_ok=True)
            except Exception:
                pass
            state["confirm_ok"] = ok
            state["confirm_heard"] = heard
            state["confirm_done"] = True
            if ok:
                print(f"CONFIRM heard={heard!r}", flush=True)
            else:
                print(f"REJECT not hey-jarvis heard={heard!r}", flush=True)

        threading.Thread(target=worker, name="wake-confirm", daemon=True).start()

    def callback(indata, frames, time_info, status):  # noqa: ANN001
        if status:
            return
        audio = indata[:, 0] if indata.ndim > 1 else indata.reshape(-1)
        audio = np.asarray(audio, dtype=np.float32)

        if state["mode"] == "wake":
            state["preroll"].append(audio.copy())
            if music_state["enabled"]:
                music_blocks.append(audio.copy())
            pcm = np.clip(audio * 32767.0, -32768, 32767).astype(np.int16)
            if pcm.size < block:
                pcm = np.pad(pcm, (0, block - pcm.size))
            elif pcm.size > block:
                pcm = pcm[:block]
            scores = model.predict(pcm)
            hit = False
            best = 0.0
            for _name, score in scores.items():
                best = max(best, float(score))
                if float(score) >= threshold:
                    hit = True
            if hit:
                state["hit_frames"] = int(state["hit_frames"]) + 1
                state["score"] = best
                if int(state["hit_frames"]) >= need_frames:
                    # Instant beep path: snapshot + record now; STT gates WAKE later.
                    if state["preroll"]:
                        state["preroll_snap"] = np.concatenate(list(state["preroll"]))
                    else:
                        state["preroll_snap"] = audio.copy()
                    state["beep"] = True
                    state["chunks"] = []
                    state["heard"] = False
                    state["speech_at"] = None
                    state["quiet_since"] = None
                    state["record_t0"] = time.perf_counter()
                    state["mode"] = "record"
            else:
                state["hit_frames"] = 0
            return

        if state["mode"] != "record":
            return

        # Drop audio once STT rejected — main loop will reset to wake.
        if state["confirm_done"] and not state["confirm_ok"]:
            return

        state["chunks"].append(audio.copy())
        held = time.perf_counter() - float(state["record_t0"] or time.perf_counter())
        if held >= max_seconds:
            state["mode"] = "done"
            raise sd.CallbackStop()

        pdb = peak_db(audio)
        if held < arm_after:
            return

        if pdb >= speech_db:
            if not state["heard"]:
                state["speech_at"] = time.perf_counter()
            state["heard"] = True
            state["quiet_since"] = None
        elif state["heard"] and pdb < quiet_db:
            speech_held = (
                time.perf_counter() - float(state["speech_at"])
                if state["speech_at"]
                else 0.0
            )
            if speech_held >= min_seconds:
                if state["quiet_since"] is None:
                    state["quiet_since"] = time.perf_counter()
                elif time.perf_counter() - float(state["quiet_since"]) >= silence_seconds:
                    state["mode"] = "done"
                    raise sd.CallbackStop()
        else:
            state["quiet_since"] = None

        if (not state["heard"]) and held >= no_speech_seconds:
            state["mode"] = "done"
            raise sd.CallbackStop()

    try:
        with sd.InputStream(
            samplerate=sample_rate,
            channels=1,
            dtype="float32",
            blocksize=block,
            device=device,
            callback=callback,
        ):
            while True:
                while state["mode"] == "wake":
                    service_music()
                    time.sleep(0.01)

                if state.get("beep"):
                    state["beep"] = False
                    beep_ack()
                    hub_mic_live(True, "wake")
                    print(f"LISTEN score={state['score']:.3f}", flush=True)
                    start_confirm_async()

                while state["mode"] == "record":
                    if state["confirm_done"] and not state["confirm_ok"]:
                        hub_mic_live(False, wait=True)
                        reset_wake()
                        break
                    time.sleep(0.02)

                if state["mode"] == "done":
                    hub_mic_live(False, wait=True)
                    break
                # rejected → back to wake listening
    except sd.CallbackStop:
        pass
    except Exception as exc:
        print(f"ERR {exc}", flush=True)
        return 4

    if state["score"] <= 0 or state["mode"] != "done":
        return 1

    # Wait for parallel STT if utterance ended first.
    deadline = time.perf_counter() + 16.0
    while not state["confirm_done"] and time.perf_counter() < deadline:
        time.sleep(0.05)
    if not state["confirm_done"]:
        print("REJECT confirm timeout", flush=True)
        return 1
    if not state["confirm_ok"]:
        print(
            f"REJECT not hey-jarvis heard={state.get('confirm_heard')!r}",
            flush=True,
        )
        return 1

    chunks = state.get("chunks") or []
    if not chunks:
        print("ERR empty follow-up", flush=True)
        return 5

    audio = np.concatenate(chunks)
    audio = np.clip(audio * 4.0, -1.0, 1.0)
    pcm = np.clip(audio * 32767.0, -32768, 32767).astype(np.int16)

    wav_path = Path(os.environ.get("TEMP", ".")) / (
        time.strftime("te-wake-utt-%Y%m%d-%H%M%S") + f"-{os.getpid()}.wav"
    )
    write_wav(wav_path, pcm, sample_rate)
    write_signal(signal_path, float(state["score"]), wav_path, 0)
    print(f"WAKE {state['score']:.3f}", flush=True)
    print(f"WAV {wav_path}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
