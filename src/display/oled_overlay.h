#pragma once

#include <cstdint>

// Temporary OLED takeover (text or progress), then eyes again.
// Non-blocking: call oledOverlayPoll() from the main robot tick.

bool oledOverlayActive();
bool oledOverlaySticky();

// holdMs: -1 = default 3000 ms; 0 = until cleared; 1..60000 = that many ms.
bool oledOverlayShowText(
  const char* line1,
  const char* line2,
  int32_t holdMs
);

// Prefer pct (0–100). When total > 0, uses step/total instead of pct.
bool oledOverlayShowProgress(
  const char* label,
  int pct,
  int step,
  int total,
  int32_t holdMs
);

void oledOverlayClear();

// Drop overlay state without restarting eyes (sleep / panel blank).
void oledOverlayAbort();

void oledOverlayPoll(uint32_t nowMs);

const char* oledOverlayModeName();
uint32_t oledOverlayRemainingMs(uint32_t nowMs);
