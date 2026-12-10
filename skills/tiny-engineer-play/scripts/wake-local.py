#!/usr/bin/env python3
"""
Local wake-word listener for Tiny Engineer (no cloud detect + STT confirm).
Uses openWakeWord "hey_jarvis", then confirms the pre-roll with STT so bare
"Jarvis" does not wake — only "Hey Jarvis".

On confirmed hit: beep on the already-open mic stream, record until silence,
write a WAV + signal file, then exit. No ffmpeg dshow handoff.

Usage:
  python -u wake-local.py
  python -u wake-local.py "Logi C615" 0.5
  python -u wake-local.py "Logi C615" 0.5 C:\\Temp\\te-wake-signal.txt
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import time
import wave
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

# Must include "hey" — bare "Jarvis" / "Jarviis" alone must not confirm.
HEY_JARVIS_RE = re.compile(
    r"(?i)\bhey\s+(?:j\s*a\s*r\s*v\s*i+\s*s|jarvis|jarviis|jarves|jarvey)\b"
)


def device_works(index: int, sample_rate: int = 16000) -> bool:
    try:
        with sd.InputStream(
            samplerate=sample_rate,
            channels=1,
            dtype="float32",
            blocksize=1280,
            device=index,
        ):
            return True
    except Exception:
        return False


def find_input_device(preferred: str) -> int | None:
    pref = (preferred or "").strip().lower()
    devices = sd.query_devices()
    hostapis = sd.query_hostapis()
    scored: list[tuple[int, int, str]] = []
    for i, d in enumerate(devices):
        if int(d.get("max_input_channels") or 0) <= 0:
            continue
        name = str(d.get("name") or "")
        lname = name.lower()
        score = 0
        if pref and pref in lname:
            score += 10
        if "logi" in lname or "c615" in lname:
            score += 3
        if "mapper" in lname or "primary" in lname:
            score -= 5
        try:
            api = str(hostapis[int(d["hostapi"])].get("name") or "").lower()
            if "wdm-ks" in api:
                score -= 3
            if "mme" in api:
                score += 2
        except Exception:
            pass
        scored.append((score, i, name))
    scored.sort(reverse=True)
    for score, idx, _name in scored:
        if score <= 0:
            continue
        if device_works(idx, 16000):
            return idx
    try:
        default_idx = int(sd.default.device[0])
        if device_works(default_idx, 16000):
            return default_idx
    except Exception:
        pass
    return None


def write_signal(path: Path, score: float, wav_path: Path, beep_ms: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(
        f"WAKE {score:.3f}\nWAV {wav_path}\nBEEP_MS {beep_ms}\n",
        encoding="utf-8",
    )
    tmp.replace(path)


def write_wav(path: Path, pcm: np.ndarray, sample_rate: int = 16000) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm.astype(np.int16).tobytes())


def peak_db(pcm_f32: np.ndarray) -> float:
    peak = float(np.max(np.abs(pcm_f32))) if pcm_f32.size else 0.0
    if peak <= 1e-9:
        return -100.0
    return 20.0 * float(np.log10(peak))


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
    # Higher default + consecutive frames + STT confirm blocks bare "Jarvis".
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
    need_frames = 3  # ~240 ms sustained score before STT confirm
    preroll_blocks = int(2.0 * sample_rate / block)  # ~2 s
    transcribe_js = find_transcribe_js()
    try:
        if signal_path.exists():
            signal_path.unlink()
    except Exception:
        pass

    print(
        f"READY device={device} name={info.get('name')} threshold={threshold} "
        f"confirm=stt signal={signal_path}",
        flush=True,
    )

    state: dict = {
        "mode": "wake",  # wake | confirm | record | done
        "score": 0.0,
        "hit_frames": 0,
        "preroll": deque(maxlen=preroll_blocks),
        "preroll_snap": None,
        "pending": [],
        "chunks": [],
        "heard": False,
        "speech_at": None,
        "quiet_since": None,
        "record_t0": None,
    }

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
        state["pending"] = []
        state["chunks"] = []
        state["heard"] = False
        state["speech_at"] = None
        state["quiet_since"] = None
        state["record_t0"] = None

    def callback(indata, frames, time_info, status):  # noqa: ANN001
        if status:
            return
        audio = indata[:, 0] if indata.ndim > 1 else indata.reshape(-1)
        audio = np.asarray(audio, dtype=np.float32)

        if state["mode"] == "wake":
            state["preroll"].append(audio.copy())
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
                    # Snapshot pre-roll for STT; hold mic open during confirm.
                    if state["preroll"]:
                        state["preroll_snap"] = np.concatenate(list(state["preroll"]))
                    else:
                        state["preroll_snap"] = audio.copy()
                    state["pending"] = []
                    state["mode"] = "confirm"
            else:
                state["hit_frames"] = 0
            return

        if state["mode"] == "confirm":
            # Keep audio so a command spoken during STT confirm is not lost.
            state["pending"].append(audio.copy())
            return

        if state["mode"] != "record":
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
                    time.sleep(0.01)

                if state["mode"] == "confirm":
                    snap = state.get("preroll_snap")
                    if snap is None or getattr(snap, "size", 0) == 0:
                        print("REJECT empty preroll", flush=True)
                        reset_wake()
                        continue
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
                    if not ok:
                        print(f"REJECT not hey-jarvis heard={heard!r}", flush=True)
                        reset_wake()
                        continue

                    print(f"CONFIRM heard={heard!r}", flush=True)
                    try:
                        if winsound is not None:
                            winsound.Beep(1400, 45)
                            winsound.Beep(1050, 55)
                        else:
                            print("\a", flush=True)
                    except Exception:
                        pass
                    # Promote audio captured during confirm into the follow-up.
                    state["chunks"] = list(state.get("pending") or [])
                    state["pending"] = []
                    state["heard"] = False
                    state["speech_at"] = None
                    state["quiet_since"] = None
                    state["record_t0"] = time.perf_counter()
                    state["mode"] = "record"
                    print(f"LISTEN score={state['score']:.3f}", flush=True)

                while state["mode"] == "record":
                    time.sleep(0.02)

                if state["mode"] == "done":
                    break
                # reject resumed wake — loop
    except sd.CallbackStop:
        pass
    except Exception as exc:
        print(f"ERR {exc}", flush=True)
        return 4

    if state["score"] <= 0 or state["mode"] != "done":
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
