#include "display/eyes/styles/idle_evil.h"

#include <cstring>

#include "animation.h"
#include "animation/util.h"
#include "settings/settings.h"

namespace {

// Idle (none): first chance after sitting fully idle this long.
constexpr uint32_t kIdleFirstRollMinMs = 55000;
constexpr uint32_t kIdleFirstRollMaxMs = 95000;
// If the idle roll misses, try again after this gap.
constexpr uint32_t kIdleRetryMinMs = 25000;
constexpr uint32_t kIdleRetryMaxMs = 55000;
constexpr uint8_t kIdleEvilChancePercent = 40;

// Coding stretch (typing / reading / thinking): flip after this long.
constexpr uint32_t kWorkEvilMinMs = 90000;
constexpr uint32_t kWorkEvilMaxMs = 150000;

bool g_tempEvil = false;

bool g_idleArmed = false;
uint32_t g_idleNextRollMs = 0;

bool g_workArmed = false;
uint32_t g_workEvilAtMs = 0;

bool isCodingAnim(AnimationId anim) {
  return anim == AnimationId::Typing
    || anim == AnimationId::Reading
    || anim == AnimationId::Thinking;
}

void clearIdleArm() {
  g_idleArmed = false;
  g_idleNextRollMs = 0;
}

void clearWorkArm() {
  g_workArmed = false;
  g_workEvilAtMs = 0;
}

void clearTempEvil() {
  g_tempEvil = false;
  clearIdleArm();
  clearWorkArm();
}

}  // namespace

const char* eyesEffectiveStyleId() {
  if (g_tempEvil) {
    return "evil";
  }
  return settingsEyesStyle();
}

bool eyesTemporaryEvilActive() {
  return g_tempEvil;
}

void eyesUpdateIdleEvil(uint32_t nowMs) {
  const AnimationId anim = getAnimation();

  if (strcmp(settingsEyesStyle(), "evil") == 0) {
    clearTempEvil();
    return;
  }

  // Sleep / one-shots / alerts drop the prank.
  if (anim == AnimationId::Sleep
      || anim == AnimationId::Welcome
      || anim == AnimationId::Ring
      || anim == AnimationId::Wakeup
      || anim == AnimationId::Attention
      || anim == AnimationId::Error
      || anim == AnimationId::Dead
      || anim == AnimationId::Abort
      || anim == AnimationId::Talking
      || anim == AnimationId::Waiting
      || anim == AnimationId::Dance) {
    clearTempEvil();
    return;
  }

  if (isCodingAnim(anim)) {
    clearIdleArm();

    if (!g_workArmed) {
      g_workArmed = true;
      g_workEvilAtMs =
        nowMs + anim::randRangeMs(kWorkEvilMinMs, kWorkEvilMaxMs);
      // Fresh coding stretch: drop idle evil if any.
      g_tempEvil = false;
      return;
    }

    if (g_tempEvil) {
      return;
    }

    if (nowMs >= g_workEvilAtMs) {
      g_tempEvil = true;
    }
    return;
  }

  // Idle (none).
  clearWorkArm();

  if (anim != AnimationId::None) {
    clearTempEvil();
    return;
  }

  if (!g_idleArmed) {
    g_idleArmed = true;
    g_idleNextRollMs =
      nowMs + anim::randRangeMs(kIdleFirstRollMinMs, kIdleFirstRollMaxMs);
    // Leaving work for idle drops work-evil until a new idle roll hits.
    g_tempEvil = false;
    return;
  }

  if (g_tempEvil) {
    return;
  }

  if (nowMs < g_idleNextRollMs) {
    return;
  }

  if (anim::randChance(kIdleEvilChancePercent)) {
    g_tempEvil = true;
  } else {
    g_idleNextRollMs =
      nowMs + anim::randRangeMs(kIdleRetryMinMs, kIdleRetryMaxMs);
  }
}
