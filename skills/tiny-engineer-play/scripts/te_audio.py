"""Shared helpers for the Tiny Engineer mic scripts (wake-local, barge-in)."""
from __future__ import annotations

import json
import os
import time
import urllib.request
import wave
from pathlib import Path

import numpy as np
import sounddevice as sd

SAMPLE_RATE = 16000
ENV_FILE = Path(os.environ.get("APPDATA", "")) / "tiny-engineer" / "env"
PLAY_REF_JSON = Path(os.environ.get("TEMP", ".")) / "te-play-ref.json"


def device_works(index: int, sample_rate: int = SAMPLE_RATE) -> bool:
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
        if device_works(idx):
            return idx
    try:
        default_idx = int(sd.default.device[0])
        if device_works(default_idx):
            return default_idx
    except Exception:
        pass
    return None


def write_wav(path: Path, pcm: np.ndarray, sample_rate: int = SAMPLE_RATE) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm.astype(np.int16).tobytes())


def read_wav_mono_i16(path: Path) -> tuple[np.ndarray, int]:
    with wave.open(str(path), "rb") as wf:
        rate = wf.getframerate()
        channels = wf.getnchannels()
        width = wf.getsampwidth()
        raw = wf.readframes(wf.getnframes())
    if width != 2:
        raise ValueError("expected 16-bit WAV")
    pcm = np.frombuffer(raw, dtype=np.int16)
    if channels > 1:
        pcm = pcm.reshape(-1, channels)[:, 0]
    return pcm.copy(), rate


def peak_db(pcm_f32: np.ndarray) -> float:
    peak = float(np.max(np.abs(pcm_f32))) if pcm_f32.size else 0.0
    if peak <= 1e-9:
        return -100.0
    return 20.0 * float(np.log10(peak))


def rms_db(pcm_f32: np.ndarray) -> float:
    if not pcm_f32.size:
        return -100.0
    rms = float(np.sqrt(np.mean(np.square(pcm_f32, dtype=np.float64))))
    if rms <= 1e-9:
        return -100.0
    return 20.0 * float(np.log10(rms))


def read_env(name: str, fallback: str = "") -> str:
    if os.environ.get(name):
        return os.environ[name]
    try:
        for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
            key, sep, value = line.partition("=")
            if sep and key.strip() == name:
                return value.strip().strip("\"'")
    except Exception:
        pass
    return fallback


def post_anim(name: str, timeout: float = 3.0) -> bool:
    base = read_env("TINY_ENGINEER_URL", "http://tiny-engineer.local").rstrip("/")
    req = urllib.request.Request(
        f"{base}/anim?name={name}", data=b"{}", method="POST",
        headers={"Content-Type": "application/json"},
    )
    token = read_env("TINY_ENGINEER_TOKEN", "")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return 200 <= res.status < 300
    except Exception:
        return False


def read_play_ref() -> dict | None:
    try:
        return json.loads(PLAY_REF_JSON.read_text(encoding="utf-8"))
    except Exception:
        return None


def pid_alive(pid: int) -> bool:
    if pid <= 0:
        return False
    try:
        import ctypes

        handle = ctypes.windll.kernel32.OpenProcess(0x1000, False, int(pid))
        if not handle:
            return False
        code = ctypes.c_ulong()
        ctypes.windll.kernel32.GetExitCodeProcess(handle, ctypes.byref(code))
        ctypes.windll.kernel32.CloseHandle(handle)
        return code.value == 259  # STILL_ACTIVE
    except Exception:
        return True


def robot_speaking(ref: dict | None, tail_s: float = 1.5) -> bool:
    """True while a speak.mjs clip is (probably) audible, plus a short tail."""
    if not ref:
        return False
    now_ms = time.time() * 1000.0
    send_at = float(ref.get("sendAt") or 0)
    lead = float(ref.get("leadInMs") or 0)
    dur = float(ref.get("durationMs") or 0)
    if ref.get("playing"):
        if not pid_alive(int(ref.get("pid") or 0)):
            return False
        return now_ms <= send_at + lead + dur + tail_s * 1000.0 + 5000.0
    ended = float(ref.get("endedAt") or 0)
    return now_ms <= ended + tail_s * 1000.0
