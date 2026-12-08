#include <Arduino.h>
#include <cstdio>
#include <cstring>

#include "animation.h"
#include "animation/constants.h"
#include "display/eyes.h"
#include "display/eyes/core/internal.h"
#include "display/oled.h"
#include "display/oled_overlay.h"
#include "extensions/lcd1602/lcd1602.h"
#include "hardware/servo_wrapper.h"
#include "network/wifi_connect.h"
#include "pins.h"
#include "servos.h"
#include "settings/settings.h"
#include "sleep.h"

namespace {

enum class SleepState {
  Awake,
  Closing,
  Sleeping,
  Opening
};

// Warn on OLED this many ms before idle sleep starts.
constexpr uint32_t kSleepCountdownMs = 10000;

SleepState g_state = SleepState::Awake;
uint32_t g_idleSinceMs = 0;
// True while sitting on an idle pose (none / thinking) so ambient thinking
// does not keep resetting the sleep clock.
bool g_idleCounting = false;
// Last whole second shown on the sleep-soon overlay (−1 = not showing).
int8_t g_sleepCountdownSec = -1;
bool g_sleepCountdownOwned = false;

bool isSleepIdleAnimation(AnimationId id) {
  return id == AnimationId::None || id == AnimationId::Thinking;
}

void clearSleepCountdownOverlay() {
  if (!g_sleepCountdownOwned) {
    g_sleepCountdownSec = -1;
    return;
  }
  g_sleepCountdownOwned = false;
  g_sleepCountdownSec = -1;
  if (oledOverlayActive()) {
    oledOverlayClear();
  }
}

void showSleepCountdown(int sec) {
  if (sec < 1) {
    sec = 1;
  }
  if (sec > 10) {
    sec = 10;
  }
  if (oledOverlaySticky()) {
    // Leave a sticky user overlay alone.
    return;
  }
  char line2[8];
  std::snprintf(line2, sizeof(line2), "%d", sec);
  // Refresh a bit longer than 1 s so a slow tick does not flicker eyes.
  if (oledOverlayShowText("Sleep in", line2, 1500)) {
    g_sleepCountdownOwned = true;
    g_sleepCountdownSec = static_cast<int8_t>(sec);
  }
}

void commandSleepHead(float n) {
  servoAt(SERVO_HEAD).setNormTarget(n, SERVO_BOOT_SPEED_DEG_S);
}

void fadeLcdWake() {
  if (!settingsLcd1602BacklightSleep()) {
    return;
  }
  lcd1602FadeBrightnessTo(100, anim::SLEEP_NOD_OFF_MS);
}

void fadeLcdSleep() {
  if (!settingsLcd1602BacklightSleep()) {
    return;
  }
  lcd1602FadeBrightnessTo(0, anim::SLEEP_NOD_OFF_MS);
}

void wakeFromSleep(uint32_t now) {
  wakeOled();
  startEyesForWake(now);
  fadeLcdWake();
  g_state = SleepState::Opening;
}

void beginSleepClosing(uint32_t now) {
  requestSleepEyeClose(now);
  fadeLcdSleep();
  g_state = SleepState::Closing;
}

}  // namespace

void initSleep() {
  g_idleSinceMs = millis();
  g_idleCounting = true;
}

void prepareSleepWakePose() {
  if (g_state != SleepState::Closing &&
      g_state != SleepState::Sleeping) {
    return;
  }

  commandSleepHead(anim::SLEEP_HEAD_AWAKE);
}

void requestSleep(uint32_t now) {
  if (g_state == SleepState::Sleeping ||
      g_state == SleepState::Closing) {
    return;
  }

  beginSleepClosing(now);
}

void noteActivity(uint32_t now) {
  g_idleSinceMs = now;
  clearSleepCountdownOverlay();
}

void onAnimationApplied(AnimationId id, uint32_t now) {
  if (isSleepIdleAnimation(id)) {
    if (!g_idleCounting) {
      noteActivity(now);
      g_idleCounting = true;
    }
    return;
  }

  g_idleCounting = false;
  clearSleepCountdownOverlay();

  if (id == AnimationId::Sleep) {
    return;
  }

  if (id == AnimationId::Wakeup) {
    clearSleepEyeAnim();

    if (g_state == SleepState::Sleeping) {
      wakeOled();
      eyes::setEyesRunning(true);
    }

    fadeLcdWake();
    g_state = SleepState::Awake;
    return;
  }

  switch (g_state) {
    case SleepState::Sleeping:
      wakeFromSleep(now);
      break;
    case SleepState::Closing:
      requestSleepEyeOpen(now);
      fadeLcdWake();
      g_state = SleepState::Opening;
      break;
    default:
      break;
  }
}

void updateSleep(uint32_t now) {
  if (wifiProvisioningMode()) {
    return;
  }

  switch (g_state) {
    case SleepState::Awake:
      // g_idleSinceMs may be set with millis() after this loop's `now`
      // (e.g. POST /anim during pollHttpServer). Guard against underflow.
      if (isSleepIdleAnimation(getAnimation()) && now >= g_idleSinceMs) {
        const uint32_t idleMs = now - g_idleSinceMs;
        const uint32_t timeoutMs = settingsSleepTimeoutMs();
        if (idleMs >= timeoutMs) {
          clearSleepCountdownOverlay();
          setAnimation(AnimationId::Sleep);
        } else {
          const uint32_t remainMs = timeoutMs - idleMs;
          if (remainMs <= kSleepCountdownMs) {
            // Ceil remaining ms to whole seconds (10 … 1).
            int sec = static_cast<int>((remainMs + 999U) / 1000U);
            if (sec != g_sleepCountdownSec) {
              showSleepCountdown(sec);
            }
          } else {
            clearSleepCountdownOverlay();
          }
        }
      } else {
        clearSleepCountdownOverlay();
      }
      break;

    case SleepState::Closing:
      if (updateSleepEyes(now) == SleepEyeResult::CloseComplete) {
        g_sleepCountdownOwned = false;
        g_sleepCountdownSec = -1;
        oledOverlayAbort();
        blankOled();
        sleepOled();
        stopEyes();
        g_state = SleepState::Sleeping;
      }
      break;

    case SleepState::Sleeping:
      break;

    case SleepState::Opening:
      if (updateSleepEyes(now) == SleepEyeResult::OpenComplete) {
        g_state = SleepState::Awake;
        if (isSleepIdleAnimation(getAnimation())) {
          g_idleSinceMs = now;
          g_idleCounting = true;
        }
      }
      break;
  }
}

bool isSleeping() {
  return g_state == SleepState::Sleeping;
}

bool sleepAllowsWakeup() {
  return g_state == SleepState::Sleeping ||
         g_state == SleepState::Closing;
}
