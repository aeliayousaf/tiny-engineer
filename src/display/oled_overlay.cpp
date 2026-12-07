#include "display/oled_overlay.h"

#include <Arduino.h>
#include <Adafruit_SSD1306.h>
#include <cstring>

#include "display/eyes.h"
#include "display/oled.h"
#include "display/oled_internal.h"
#include "pins.h"

namespace {

constexpr int32_t kDefaultHoldMs = 3000;
constexpr int32_t kMaxHoldMs = 60000;
constexpr size_t kLineMax = 21;  // size-1 GFX ≈ 6 px × 21 ≤ 128

enum class Mode : uint8_t {
  None,
  Text,
  Progress,
};

Mode g_mode = Mode::None;
uint32_t g_untilMs = 0;
bool g_sticky = false;
char g_line1[kLineMax + 1] = {};
char g_line2[kLineMax + 1] = {};
char g_label[kLineMax + 1] = {};
int g_filled = 0;
int g_of = 100;

void copyLine(char* dest, const char* src) {
  if (src == nullptr) {
    dest[0] = '\0';
    return;
  }
  strncpy(dest, src, kLineMax);
  dest[kLineMax] = '\0';
}

uint32_t resolveHold(int32_t holdMs, bool& stickyOut) {
  if (holdMs == 0) {
    stickyOut = true;
    return 0;
  }
  stickyOut = false;
  int32_t ms = holdMs < 0 ? kDefaultHoldMs : holdMs;
  if (ms > kMaxHoldMs) {
    ms = kMaxHoldMs;
  }
  return static_cast<uint32_t>(ms);
}

void drawProgressBar(int x, int y, int width, int height, int filled, int of) {
  display.drawRect(x, y, width, height, SSD1306_WHITE);
  if (of <= 0 || filled <= 0) {
    return;
  }
  if (filled > of) {
    filled = of;
  }
  const int progressWidth = (width - 2) * filled / of;
  display.fillRect(x + 1, y + 1, progressWidth, height - 2, SSD1306_WHITE);
}

void paintText() {
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(1);
  display.setTextWrap(false);
  display.setCursor(0, 4);
  display.println(g_line1);
  if (g_line2[0] != '\0') {
    display.setCursor(0, 18);
    display.println(g_line2);
  }
  display.display();
}

void paintProgress() {
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(1);
  display.setTextWrap(false);

  display.setCursor(0, 0);
  display.println("TINY ENGINEER");

  display.setCursor(0, 11);
  display.print(g_label);

  if (g_of == 100) {
    display.setCursor(100, 11);
    display.print(g_filled);
    display.print("%");
  } else {
    display.setCursor(96, 11);
    display.print(g_filled);
    display.print("/");
    display.print(g_of);
  }

  drawProgressBar(0, 22, OLED_WIDTH, 9, g_filled, g_of);
  display.display();
}

bool beginOverlay(Mode mode, int32_t holdMs) {
  if (!oledAvailable) {
    return false;
  }

  bool sticky = false;
  const uint32_t hold = resolveHold(holdMs, sticky);

  stopEyes();
  wakeOled();
  g_mode = mode;
  g_sticky = sticky;
  g_untilMs = sticky ? 0 : (millis() + hold);
  if (mode == Mode::Text) {
    paintText();
  } else {
    paintProgress();
  }
  return true;
}

}  // namespace

bool oledOverlayActive() {
  return g_mode != Mode::None;
}

bool oledOverlaySticky() {
  return g_mode != Mode::None && g_sticky;
}

bool oledOverlayShowText(
  const char* line1,
  const char* line2,
  int32_t holdMs
) {
  if (line1 == nullptr || line1[0] == '\0') {
    return false;
  }
  copyLine(g_line1, line1);
  copyLine(g_line2, line2);
  g_label[0] = '\0';
  return beginOverlay(Mode::Text, holdMs);
}

bool oledOverlayShowProgress(
  const char* label,
  int pct,
  int step,
  int total,
  int32_t holdMs
) {
  copyLine(g_label, (label != nullptr && label[0] != '\0') ? label : "Working");
  g_line1[0] = '\0';
  g_line2[0] = '\0';

  if (total > 0) {
    if (step < 0) {
      step = 0;
    }
    if (step > total) {
      step = total;
    }
    g_filled = step;
    g_of = total;
  } else {
    if (pct < 0) {
      pct = 0;
    }
    if (pct > 100) {
      pct = 100;
    }
    g_filled = pct;
    g_of = 100;
  }

  return beginOverlay(Mode::Progress, holdMs);
}

void oledOverlayAbort() {
  g_mode = Mode::None;
  g_sticky = false;
  g_untilMs = 0;
}

void oledOverlayClear() {
  if (g_mode == Mode::None) {
    return;
  }
  oledOverlayAbort();
  showIdleScreen();
}

void oledOverlayPoll(uint32_t nowMs) {
  if (g_mode == Mode::None || g_sticky) {
    return;
  }
  if (nowMs >= g_untilMs) {
    oledOverlayClear();
  }
}

const char* oledOverlayModeName() {
  switch (g_mode) {
    case Mode::Text:
      return "text";
    case Mode::Progress:
      return "progress";
    case Mode::None:
    default:
      return "none";
  }
}

uint32_t oledOverlayRemainingMs(uint32_t nowMs) {
  if (g_mode == Mode::None || g_sticky) {
    return 0;
  }
  if (nowMs >= g_untilMs) {
    return 0;
  }
  return g_untilMs - nowMs;
}
