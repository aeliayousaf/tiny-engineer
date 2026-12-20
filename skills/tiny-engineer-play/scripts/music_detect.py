"""
Room-music detector for the wake listener (no model download, cheap numpy).

Music, unlike speech or room noise, is loud almost all the time and has a
steady beat. Every second we look at the last ~6 s of mic audio:

  active  - share of 80 ms blocks above the learned noise floor (speech
            pauses between phrases; music rarely does)
  beat    - autocorrelation peak of the onset envelope at 60-185 BPM
            (low-band 40-550 Hz always; mid-band 550-2600 Hz only when loud
            enough to be well above the robot's own servo gear whine)
  steady  - octave-invariant tempo coherence across recent windows

Starting requires strong continuous activity + a steady beat. Once dancing,
staying on uses hysteresis: it keeps dancing across long songs (without
letting music poison the noise floor), octave jumps, quieter playlist tracks,
track-change gaps, and beatless vocal/pad bridges, then stops ~7 s after the
music actually ends.

Tuning (env): TE_MUSIC_BEAT (0.28), TE_MUSIC_KEEP_BEAT (0.18),
TE_MUSIC_ACTIVE (0.82), TE_MUSIC_ON_S (4), TE_MUSIC_OFF_S (7),
TE_MUSIC_MIN_DB (12 dB above floor), TE_MUSIC_MAX_FLOOR_DB (-48 dBFS).
"""
from __future__ import annotations

from collections import deque

import numpy as np

from te_audio import read_env

SR = 16000
HOP = 256  # 16 ms onset frames
FFT = 512
WINDOW_S = 6.0
RECENT_S = 3.0
BLOCK = 1280


def _env(name: str, fallback: float) -> float:
    try:
        return float(read_env(name, str(fallback)))
    except ValueError:
        return fallback


class MusicDetector:
    def __init__(self, initial_floor: float | None = None) -> None:
        self.beat_min = _env("TE_MUSIC_BEAT", 0.28)
        self.keep_beat_min = _env("TE_MUSIC_KEEP_BEAT", 0.18)
        self.active_min = _env("TE_MUSIC_ACTIVE", 0.82)
        self.on_needed = int(_env("TE_MUSIC_ON_S", 4))
        self.off_needed = int(_env("TE_MUSIC_OFF_S", 7))
        self.over_floor_db = _env("TE_MUSIC_MIN_DB", 12.0)
        self.max_floor_db = _env("TE_MUSIC_MAX_FLOOR_DB", -48.0)

        frames = int(WINDOW_S * SR / HOP)
        self.flux_low: deque[float] = deque(maxlen=frames)
        self.flux_mid: deque[float] = deque(maxlen=frames)
        self.block_db: deque[float] = deque(maxlen=int(WINDOW_S * SR / BLOCK))
        self.recent_blocks = max(8, int(RECENT_S * SR / BLOCK))
        self.floor_hist: deque[float] = deque(maxlen=int(60 * SR / BLOCK))
        if initial_floor is not None and np.isfinite(initial_floor):
            seeded = float(np.clip(initial_floor, -95.0, self.max_floor_db))
            for _ in range(25):
                self.floor_hist.append(seeded)

        self.tail = np.zeros(0, dtype=np.float32)
        self.prev_low: np.ndarray | None = None
        self.prev_mid: np.ndarray | None = None
        self.win = np.hanning(FFT).astype(np.float32)
        freqs = np.fft.rfftfreq(FFT, 1.0 / SR)
        self.low = (freqs >= 40) & (freqs <= 550)
        self.mid = (freqs > 550) & (freqs <= 2600)
        self.periods: deque[float] = deque(maxlen=4)
        self.pos_run = 0
        self.neg_run = 0
        self.idle_run = 0
        self.bridge_s = 0
        self.playing = False
        # Smoothed music level while rhythmic music plays, used to hold dance
        # through beatless bridges without being fooled by quiet servo noise.
        self.music_db = -35.0
        self.last = {"beat": 0.0, "active": 0.0, "bpm": 0.0, "floor": -90.0}

    def feed(self, audio: np.ndarray) -> None:
        """Add a block of float32 mono 16 kHz audio (any length)."""
        audio = np.asarray(audio, dtype=np.float32).reshape(-1)
        rms = float(np.sqrt(np.mean(np.square(audio, dtype=np.float64)))) if audio.size else 0.0
        db = 20.0 * np.log10(max(rms, 1e-6))
        self.block_db.append(db)
        # Never feed foreground music into the ambient floor, or long songs
        # slowly raise `floor` up to the music's own volume and self-stop.
        if (not self.playing) and db <= self.max_floor_db:
            self.floor_hist.append(db)

        buf = np.concatenate([self.tail, audio])
        start = 0
        while start + FFT <= buf.size:
            spec = np.abs(np.fft.rfft(buf[start:start + FFT] * self.win))
            low_mag = np.log1p(spec[self.low] * 50.0)
            mid_mag = np.log1p(spec[self.mid] * 40.0)
            if self.prev_low is not None:
                self.flux_low.append(float(np.sum(np.maximum(low_mag - self.prev_low, 0.0))))
            if self.prev_mid is not None:
                self.flux_mid.append(float(np.sum(np.maximum(mid_mag - self.prev_mid, 0.0))))
            self.prev_low = low_mag
            self.prev_mid = mid_mag
            start += HOP
        self.tail = buf[start:]

    @staticmethod
    def _ac_peak(flux: deque[float]) -> tuple[float, float]:
        if not flux.maxlen or len(flux) < flux.maxlen * 0.8:
            return 0.0, 0.0
        env = np.asarray(flux, dtype=np.float64)
        env = env - env.mean()
        denom = float(np.dot(env, env))
        if denom <= 1e-9:
            return 0.0, 0.0
        fps = SR / HOP
        lo, hi = int(fps * 60 / 185), int(fps * 60 / 60)
        ac = np.array([np.dot(env[:-lag], env[lag:]) / denom for lag in range(lo, hi + 1)])
        best = int(np.argmax(ac))
        return float(ac[best]), float((lo + best) / fps)

    def _beat(self, recent_med_db: float) -> tuple[float, float]:
        low_b, low_p = self._ac_peak(self.flux_low)
        # SG90 servo bursts while dancing are ~-55 dBFS above 1 kHz; only allow
        # mid-band rhythm when room audio is well above servo level.
        if recent_med_db >= -42.0:
            mid_b, mid_p = self._ac_peak(self.flux_mid)
            if mid_b * 0.92 > low_b:
                return float(mid_b * 0.92), mid_p
        return low_b, low_p

    def _steady(self) -> bool:
        if len(self.periods) < 3:
            return False
        p = np.asarray(self.periods, dtype=np.float64)
        # Octave-invariant coherence: 125 BPM (0.48 s) and half-time 62.5 BPM
        # (0.96 s) map to the same phase on log2(period) mod 1.
        theta = 2.0 * np.pi * np.mod(np.log2(np.maximum(p, 1e-4)), 1.0)
        coherence = float(np.abs(np.mean(np.exp(1j * theta))))
        return coherence >= 0.84

    def update(self, robot_busy: bool = False) -> str | None:
        """Call about once a second. Returns "start", "stop", or None."""
        if self.floor_hist:
            floor = float(np.clip(np.percentile(self.floor_hist, 15), -95.0, self.max_floor_db))
        else:
            # Booted while loud music was already playing: assume upper ambient bound.
            floor = self.max_floor_db

        base_threshold = max(floor + self.over_floor_db, -56.0)
        if self.block_db:
            arr = np.asarray(self.block_db, dtype=np.float64)
            rec = arr[-self.recent_blocks:]
            active = float(np.mean(arr >= base_threshold))
            recent_active = float(np.mean(rec >= base_threshold))
            recent_med_db = float(np.median(rec))
        else:
            arr = np.zeros(0, dtype=np.float64)
            rec = arr
            active = 0.0
            recent_active = 0.0
            recent_med_db = -90.0

        beat, period = self._beat(recent_med_db)
        if period > 0 and beat >= 0.16:
            self.periods.append(period)
            self.idle_run = 0
        else:
            self.idle_run += 1
            if not self.playing and self.idle_run >= 5:
                self.periods.clear()
        steady = self._steady()

        self.last = {
            "beat": beat,
            "active": recent_active if self.playing else active,
            "bpm": 60.0 / period if period > 0 else 0.0,
            "floor": floor,
        }

        # The robot's own speech is not music; hold the current state while it talks.
        if robot_busy:
            return None

        if not self.playing:
            can_start = (
                active >= self.active_min and beat >= self.beat_min and steady
            ) or (
                active >= 0.90 and beat >= (self.beat_min + 0.08) and len(self.periods) >= 2
            )
            if can_start:
                self.pos_run += 1
                if self.pos_run >= self.on_needed:
                    self.playing = True
                    self.neg_run = 0
                    self.bridge_s = 0
                    self.music_db = max(float(np.median(arr)) if arr.size else recent_med_db, -45.0)
                    return "start"
            else:
                self.pos_run = max(0, self.pos_run - 1)
            return None

        # Already dancing — stay on until the music genuinely stops.
        rhythmic_keep = recent_active >= 0.55 and beat >= self.keep_beat_min
        if rhythmic_keep:
            self.music_db = max(0.85 * self.music_db + 0.15 * recent_med_db, -45.0)
            self.bridge_s = 0

        # Beatless vocal/pad/solo bridge: continuous audio near the song's level
        # (well above servo noise) keeps the dance going up to ~35 s without drums.
        bridge_thresh = max(base_threshold + 6.0, self.music_db - 15.0, -44.0)
        bridge_active = float(np.mean(rec >= bridge_thresh)) if rec.size else 0.0
        bridge_keep = (not rhythmic_keep) and bridge_active >= 0.78 and self.bridge_s < 35
        if bridge_keep:
            self.bridge_s += 1

        if rhythmic_keep or bridge_keep:
            self.neg_run = 0
            return None

        self.neg_run += 1
        if self.neg_run >= self.off_needed:
            self.playing = False
            self.pos_run = 0
            self.neg_run = 0
            self.bridge_s = 0
            self.periods.clear()
            return "stop"
        return None
