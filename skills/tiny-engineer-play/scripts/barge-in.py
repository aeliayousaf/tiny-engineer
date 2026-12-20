#!/usr/bin/env python3
"""
Barge-in listener: runs while Jarvis answers, so you can talk over him.

The robot speaker sits next to the webcam mic, so the mic hears Jarvis too.
speak.mjs publishes each clip it sends (te-play-ref.json + WAV); this script
feeds that clip to WebRTC AEC3 as the far-end reference, then runs Silero VAD
and the "hey_jarvis" model on the echo-cancelled audio.

Interrupt when either:
  - "Hey Jarvis" is heard (any time during the turn), or
  - sustained speech (~250 ms) is heard while the robot is speaking or just
    after (gaps between sentences).

On interrupt it writes "BARGE <reason>" to the signal file at once (global-ptt
kills the reply, which stops the speaker), keeps recording what you say from
~0.5 s before the trigger until you pause, then adds "WAV <path>" and exits 0.

Usage:
  python -u barge-in.py "Logi C615" C:\\Temp\\te-barge-signal.txt

Tuning (env): TE_BARGE_VAD (0.6), TE_BARGE_SPEECH_MS (250),
TE_BARGE_MIN_DBFS (-50), TE_BARGE_WAKE (0.5), TE_BARGE_ARM_TAIL_S (2.5).
"""
from __future__ import annotations

import os
import queue
import sys
import time
from collections import deque
from pathlib import Path

import numpy as np
import sounddevice as sd
from scipy.signal import resample_poly

from te_audio import (
    SAMPLE_RATE,
    find_input_device,
    read_env,
    read_play_ref,
    read_wav_mono_i16,
    rms_db,
    robot_speaking,
    write_wav,
)

try:
    from livekit import rtc
except ImportError:
    print("ERR missing livekit — run: py -m pip install livekit", flush=True)
    sys.exit(2)

try:
    import openwakeword
    from openwakeword.model import Model
    from openwakeword.vad import VAD
except ImportError:
    print("ERR missing openwakeword — run: py -m pip install openwakeword onnxruntime", flush=True)
    sys.exit(2)

FRAME = 160  # 10 ms: AEC3 frame
VAD_FRAME = 480  # 30 ms: Silero
WAKE_BLOCK = 1280  # 80 ms: openWakeWord


def env_float(name: str, fallback: float) -> float:
    try:
        return float(read_env(name, str(fallback)))
    except ValueError:
        return fallback


class FarEnd:
    """The clip the robot is playing, resampled to 16 kHz, read 10 ms at a time."""

    def __init__(self) -> None:
        self.ref_id: str | None = None
        self.pcm = np.zeros(0, dtype=np.int16)
        self.cursor = 0
        self.last_poll = 0.0
        self.ref: dict | None = None
        self.clips = 0
        self.first_clip_at = 0.0

    def poll(self) -> None:
        now = time.perf_counter()
        if now - self.last_poll < 0.05:
            return
        self.last_poll = now
        ref = read_play_ref()
        self.ref = ref
        if not ref or not ref.get("playing") or ref.get("id") == self.ref_id:
            return
        wav = ref.get("wav")
        if not wav or not Path(wav).is_file():
            return
        try:
            pcm, rate = read_wav_mono_i16(Path(wav))
        except Exception as exc:
            print(f"REF_ERR {exc}", flush=True)
            self.ref_id = ref.get("id")
            return
        if rate != SAMPLE_RATE:
            g = np.gcd(SAMPLE_RATE, rate)
            pcm = resample_poly(pcm.astype(np.float32), SAMPLE_RATE // g, rate // g)
            pcm = np.clip(pcm, -32768, 32767).astype(np.int16)
        self.ref_id = ref.get("id")
        self.pcm = pcm
        # The robot plays in real time from when the upload started; AEC3 finds the
        # remaining Wi-Fi lead-in itself (tested to ~0.8 s).
        late_s = max(0.0, time.time() - float(ref.get("sendAt") or 0) / 1000.0)
        self.cursor = min(len(pcm), int(late_s * SAMPLE_RATE))
        self.clips += 1
        if self.clips == 1:
            self.first_clip_at = now
        print(f"REF id={self.ref_id} ms={len(pcm) * 1000 // SAMPLE_RATE} late_ms={int(late_s * 1000)}", flush=True)

    def next_frame(self) -> np.ndarray:
        if self.cursor >= len(self.pcm):
            return np.zeros(FRAME, dtype=np.int16)
        out = self.pcm[self.cursor:self.cursor + FRAME]
        self.cursor += FRAME
        if out.size < FRAME:
            out = np.pad(out, (0, FRAME - out.size))
        return out

    def speaking(self, tail_s: float) -> bool:
        return robot_speaking(self.ref, tail_s)


def write_signal(path: Path, lines: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text("\n".join(lines) + "\n", encoding="utf-8")
    tmp.replace(path)


def main() -> int:
    args = sys.argv[1:]
    signal_path = Path(os.environ.get("TEMP", ".")) / "te-barge-signal.txt"
    if args and (args[-1].lower().endswith(".txt") or "\\" in args[-1] or "/" in args[-1]):
        signal_path = Path(args[-1])
        args = args[:-1]
    preferred = " ".join(args) if args else "Logi"

    vad_threshold = env_float("TE_BARGE_VAD", 0.6)
    speech_ms_needed = env_float("TE_BARGE_SPEECH_MS", 250.0)
    min_dbfs = env_float("TE_BARGE_MIN_DBFS", -50.0)
    wake_threshold = env_float("TE_BARGE_WAKE", 0.5)
    arm_tail_s = env_float("TE_BARGE_ARM_TAIL_S", 2.5)

    try:
        signal_path.unlink(missing_ok=True)
    except Exception:
        pass

    try:
        openwakeword.utils.download_models()
    except Exception:
        pass
    wake_model = Model(wakeword_models=["hey_jarvis"], inference_framework="onnx")
    vad = VAD()
    apm = rtc.AudioProcessingModule(
        echo_cancellation=True,
        noise_suppression=True,
        high_pass_filter=True,
        auto_gain_control=False,
    )
    far = FarEnd()

    device = find_input_device(preferred)
    if device is None:
        print("ERR no input device", flush=True)
        return 3

    frames: queue.Queue[np.ndarray] = queue.Queue()

    def callback(indata, _frames, _time_info, status):  # noqa: ANN001
        if status:
            return
        audio = indata[:, 0] if indata.ndim > 1 else indata.reshape(-1)
        frames.put(audio.copy())

    preroll: deque[np.ndarray] = deque(maxlen=50)  # 0.5 s of cleaned 10 ms frames
    vad_buf = np.zeros(0, dtype=np.int16)
    wake_buf = np.zeros(0, dtype=np.int16)
    # Rolling window of (is_speech) per 30 ms VAD frame: last ~450 ms.
    speech_hist: deque[bool] = deque(maxlen=15)
    wake_hits = 0
    triggered: str | None = None
    recording: list[np.ndarray] = []
    rec_t0 = 0.0
    heard_at: float | None = None
    last_speech = 0.0
    last_log = 0.0

    info = sd.query_devices(device)
    print(
        f"READY device={device} name={info.get('name')} vad={vad_threshold} "
        f"speech_ms={speech_ms_needed} min_dbfs={min_dbfs} signal={signal_path}",
        flush=True,
    )

    with sd.InputStream(
        samplerate=SAMPLE_RATE,
        channels=1,
        dtype="int16",
        blocksize=FRAME,
        device=device,
        callback=callback,
    ):
        while True:
            try:
                mic = frames.get(timeout=1.0)
            except queue.Empty:
                continue
            if mic.size != FRAME:
                mic = np.pad(mic, (0, max(0, FRAME - mic.size)))[:FRAME]

            far.poll()
            ref_frame = far.next_frame()
            rf = rtc.AudioFrame(ref_frame.tobytes(), SAMPLE_RATE, 1, FRAME)
            apm.process_reverse_stream(rf)
            mf = rtc.AudioFrame(mic.astype(np.int16).tobytes(), SAMPLE_RATE, 1, FRAME)
            apm.process_stream(mf)
            clean = np.frombuffer(bytes(mf.data), dtype=np.int16).copy()

            now = time.perf_counter()

            if triggered:
                recording.append(clean)
                vad_buf = np.concatenate([vad_buf, clean])
                while vad_buf.size >= VAD_FRAME:
                    chunk, vad_buf = vad_buf[:VAD_FRAME], vad_buf[VAD_FRAME:]
                    if vad.predict(chunk, VAD_FRAME) >= 0.5:
                        last_speech = now
                        if heard_at is None:
                            heard_at = now
                held = now - rec_t0
                spoke = (last_speech - heard_at) if heard_at else 0.0
                quiet = now - last_speech
                if held >= 12.0 or (heard_at and spoke >= 0.5 and quiet >= 0.7) or (
                    heard_at is None and held >= 4.0
                ) or (heard_at and spoke < 0.5 and quiet >= 1.5):
                    break
                continue

            preroll.append(clean)

            # Hey Jarvis on cleaned audio: the robot saying "Jarvis" cannot fire it.
            wake_buf = np.concatenate([wake_buf, clean])
            while wake_buf.size >= WAKE_BLOCK and not triggered:
                block, wake_buf = wake_buf[:WAKE_BLOCK], wake_buf[WAKE_BLOCK:]
                scores = wake_model.predict(block)
                best = max((float(s) for s in scores.values()), default=0.0)
                wake_hits = wake_hits + 1 if best >= wake_threshold else 0
                if wake_hits >= 2:
                    triggered = "wake"

            armed = far.speaking(arm_tail_s)
            # AEC3 adapts during the first moments of the first clip; demand more speech then.
            need_ms = speech_ms_needed
            if far.clips <= 1 and far.first_clip_at and now - far.first_clip_at < 1.0:
                need_ms = max(need_ms, 450.0)

            vad_buf = np.concatenate([vad_buf, clean])
            while vad_buf.size >= VAD_FRAME and not triggered:
                chunk, vad_buf = vad_buf[:VAD_FRAME], vad_buf[VAD_FRAME:]
                prob = float(vad.predict(chunk, VAD_FRAME))
                level = rms_db(chunk.astype(np.float32) / 32768.0)
                speech_hist.append(prob >= vad_threshold and level >= min_dbfs)
                speech_ms = sum(speech_hist) * 30.0
                if armed and speech_ms >= need_ms:
                    triggered = "speech"
                if now - last_log >= 1.0 and (armed or prob >= 0.3):
                    last_log = now
                    print(
                        f"VAD p={prob:.2f} db={level:.1f} speech_ms={speech_ms:.0f} armed={int(armed)}",
                        flush=True,
                    )

            if triggered:
                print(f"BARGE reason={triggered}", flush=True)
                write_signal(signal_path, [f"BARGE {triggered}"])
                recording = list(preroll)
                rec_t0 = now
                heard_at = now if triggered == "speech" else None
                last_speech = now
                vad_buf = np.zeros(0, dtype=np.int16)

    audio = np.concatenate(recording).astype(np.float32)
    peak = float(np.max(np.abs(audio))) if audio.size else 0.0
    if peak > 0:
        audio *= min(8.0, (0.7 * 32767.0) / peak)
    pcm = np.clip(audio, -32768, 32767).astype(np.int16)
    wav_path = Path(os.environ.get("TEMP", ".")) / (
        time.strftime("te-barge-utt-%Y%m%d-%H%M%S") + f"-{os.getpid()}.wav"
    )
    write_wav(wav_path, pcm)
    write_signal(signal_path, [f"BARGE {triggered}", f"WAV {wav_path}"])
    print(f"WAV {wav_path} ms={pcm.size * 1000 // SAMPLE_RATE}", flush=True)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        raise SystemExit(130)
