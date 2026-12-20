"""Stream the webcam mic as raw 16 kHz mono s16le PCM on stdout (Gemini Live input).

Usage: python -u live-mic.py [device-name-substring]

Uses the same device pick as wake-local / barge-in (te_audio.find_input_device).
The webcam mic is exclusive, so wake-local must be stopped first.
Exits when stdout closes (live-session.mjs ended).
"""
from __future__ import annotations

import queue
import sys

import numpy as np
import sounddevice as sd

from te_audio import SAMPLE_RATE, find_input_device

BLOCK = 800  # 50 ms at 16 kHz


def main() -> int:
    pref = sys.argv[1] if len(sys.argv) > 1 else "Logi"
    dev = find_input_device(pref)
    if dev is None:
        print("no input device", file=sys.stderr, flush=True)
        return 2
    name = str(sd.query_devices(dev).get("name") or dev)
    print(f"device {dev} {name}", file=sys.stderr, flush=True)

    q: queue.Queue[bytes] = queue.Queue(maxsize=200)

    def on_audio(indata, _frames, _time, status) -> None:
        if status:
            print(f"status {status}", file=sys.stderr, flush=True)
        pcm = np.clip(indata[:, 0], -1.0, 1.0)
        try:
            q.put_nowait((pcm * 32767.0).astype("<i2").tobytes())
        except queue.Full:
            pass

    out = sys.stdout.buffer
    with sd.InputStream(
        samplerate=SAMPLE_RATE,
        channels=1,
        dtype="float32",
        blocksize=BLOCK,
        device=dev,
        callback=on_audio,
    ):
        while True:
            chunk = q.get()
            try:
                out.write(chunk)
                out.flush()
            except (BrokenPipeError, OSError):
                return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(0)
