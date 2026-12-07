#include <Arduino.h>
#include <math.h>

#include "animation/constants.h"
#include "animation/thinking.h"
#include "animation/util.h"
#include "hardware/servo_wrapper.h"
#include "servos.h"
#include "serial_log.h"

using anim::beginEasedMove;
using anim::easedMoveDone;
using anim::easedMoveValue;
using anim::EasedMove;
using anim::isTransitionParkComplete;
using anim::parkForTransition;
using anim::randChance;
using anim::randRangeMs;
using anim::randUnit;
using anim::stopAnimServos;

namespace {

constexpr float THINK_HEAD_JITTER = 3.5f / 35.0f;
constexpr float THINK_NECK_JITTER = 3.5f / 45.0f;
constexpr float THINK_HEAD_MICRO = 1.5f / 35.0f;
constexpr float THINK_HEAD_MICRO_SPAN = 3.5f / 35.0f;
constexpr float THINK_NECK_MICRO = 1.5f / 45.0f;
constexpr float THINK_NECK_MICRO_SPAN = 3.5f / 45.0f;
constexpr uint32_t THINK_MIN_POSE_CHANGE_MS = 2200;
// Hands at rest: left +1 (down), right -1 (down). Raise toward the opposite.
constexpr float THINK_LEFT_REST = 1.0f;
constexpr float THINK_RIGHT_REST = -1.0f;
constexpr float THINK_LEFT_RAISED = -0.15f;
constexpr float THINK_RIGHT_RAISED = 0.85f;
// Higher lift for a head-scratch (no elbow — hand joint only).
constexpr float THINK_LEFT_SCRATCH = -0.85f;
constexpr float THINK_RIGHT_SCRATCH = 1.0f;
constexpr float THINK_SCRATCH_PUMP = 0.28f;
constexpr float THINK_HAND_SPEED_DEG_S = 55.0f;
constexpr float THINK_SCRATCH_SPEED_DEG_S = 95.0f;
constexpr uint32_t THINK_HAND_HOLD_MIN_MS = 700;
constexpr uint32_t THINK_HAND_HOLD_MAX_MS = 1600;
constexpr uint8_t THINK_SCRATCH_PUMP_MIN = 3;
constexpr uint8_t THINK_SCRATCH_PUMP_MAX = 5;
// Guarantee a visible scratch early in each thinking stretch.
constexpr uint32_t THINK_FORCE_SCRATCH_AFTER_MS = 5000;

enum class ThinkPhase {
  TransitionPark,
  PrimaryMove,
  Pause,
  MicroMove,
  HandRaise,
  HandHold,
  HandScratch,
  HandLower,
};

struct ThinkPose {
  float headNorm;
  float neckNorm;
};

ThinkPhase g_thinkPhase = ThinkPhase::TransitionPark;
EasedMove g_thinkHeadMove = {};
EasedMove g_thinkNeckMove = {};
uint32_t g_thinkPauseUntilMs = 0;
uint32_t g_animationStartedMs = 0;
uint8_t g_thinkPoseIndex = 0;
uint8_t g_thinkPoseChanges = 0;
bool g_thinkDidMicro = false;
uint8_t g_thinkMicroChain = 0;
int8_t g_thinkHandServo = -1;  // SERVO_HAND_LEFT / RIGHT while waving; -1 idle
uint32_t g_thinkHandHoldUntilMs = 0;
uint32_t g_thinkNextHandMs = 0;
bool g_thinkHandScratch = false;
bool g_thinkDidScratchThisRun = false;
float g_thinkScratchHigh = 0.0f;
float g_thinkScratchLow = 0.0f;
uint8_t g_thinkScratchPumpsLeft = 0;
bool g_thinkScratchAtHigh = true;

constexpr ThinkPose THINK_POSES[] = {
  {6.0f / 7.0f, 0.0f},
  {27.0f / 35.0f, -8.0f / 45.0f},
  {5.0f / 7.0f, 8.0f / 45.0f},
  {33.0f / 35.0f, -1.0f / 9.0f},
  {32.0f / 35.0f, 2.0f / 15.0f},
  {4.0f / 7.0f, -2.0f / 9.0f},
  {26.0f / 35.0f, 2.0f / 9.0f},
};
constexpr uint8_t THINK_POSE_COUNT =
  sizeof(THINK_POSES) / sizeof(THINK_POSES[0]);

float clampThinkNorm(float n) {
  return servoSaturateNorm(n);
}

float jitterHead() {
  return (randUnit() * 2.0f - 1.0f) * THINK_HEAD_JITTER;
}

float jitterNeck() {
  return (randUnit() * 2.0f - 1.0f) * THINK_NECK_JITTER;
}

uint32_t jitterPauseMs(uint32_t baseMs) {
  const float factor = 0.75f + 0.5f * randUnit();
  return (uint32_t)(baseMs * factor);
}

ThinkPose perturbedPose(uint8_t index) {
  const ThinkPose& base = THINK_POSES[index % THINK_POSE_COUNT];
  ThinkPose pose;
  pose.headNorm = clampThinkNorm(base.headNorm + jitterHead());
  pose.neckNorm = clampThinkNorm(base.neckNorm + jitterNeck());
  return pose;
}

uint8_t pickNextThinkPoseIndex() {
  if (THINK_POSE_COUNT <= 1) {
    return g_thinkPoseIndex;
  }

  if (randChance(58)) {
    const float curHead = servoDegToNorm(SERVO_HEAD, servoAt(SERVO_HEAD).angle());
    const float curNeck = servoDegToNorm(SERVO_NECK, servoAt(SERVO_NECK).angle());
    uint8_t bestIdx = g_thinkPoseIndex;
    float bestDist = 999.0f;
    uint8_t secondIdx = g_thinkPoseIndex;
    float secondDist = 999.0f;

    for (uint8_t i = 0; i < THINK_POSE_COUNT; i++) {
      if (i == g_thinkPoseIndex) {
        continue;
      }
      const ThinkPose& pose = THINK_POSES[i];
      const float dist = hypotf(
        pose.headNorm - curHead,
        pose.neckNorm - curNeck
      );
      if (dist < bestDist) {
        secondDist = bestDist;
        secondIdx = bestIdx;
        bestDist = dist;
        bestIdx = i;
      } else if (dist < secondDist) {
        secondDist = dist;
        secondIdx = i;
      }
    }

    if (secondIdx != g_thinkPoseIndex && randChance(35)) {
      return secondIdx;
    }
    return bestIdx;
  }

  uint8_t candidate = g_thinkPoseIndex;
  while (candidate == g_thinkPoseIndex) {
    candidate = (uint8_t)(esp_random() % THINK_POSE_COUNT);
  }
  return candidate;
}

void beginThinkAxisMove(
  EasedMove& move,
  float from,
  float to,
  uint32_t startMs,
  uint32_t durationMs
) {
  beginEasedMove(move, from, to, startMs, durationMs);
}

void tickThinkAxisMoves(uint32_t now) {
  if (g_thinkHeadMove.active) {
    servoAt(SERVO_HEAD).setNormPosition(
      easedMoveValue(g_thinkHeadMove, now)
    );
    if (easedMoveDone(g_thinkHeadMove, now)) {
      g_thinkHeadMove.active = false;
    }
  }
  if (g_thinkNeckMove.active) {
    servoAt(SERVO_NECK).setNormPosition(
      easedMoveValue(g_thinkNeckMove, now)
    );
    if (easedMoveDone(g_thinkNeckMove, now)) {
      g_thinkNeckMove.active = false;
    }
  }
}

uint32_t primaryDurationMs(float deltaNorm) {
  const uint32_t base = randRangeMs(220, 480);
  const float scale = 0.65f + 0.55f * (deltaNorm / 0.57f);
  return (uint32_t)(base * constrain(scale, 0.65f, 1.2f));
}

uint32_t microDurationMs() {
  return randRangeMs(140, 320);
}

void startThinkPrimaryMove(uint32_t now, const ThinkPose& pose) {
  const float headFrom = servoDegToNorm(SERVO_HEAD, servoAt(SERVO_HEAD).angle());
  const float neckFrom = servoDegToNorm(SERVO_NECK, servoAt(SERVO_NECK).angle());
  const float headTo = pose.headNorm;
  const float neckTo = pose.neckNorm;

  const uint32_t headDur =
    primaryDurationMs(fabsf(headTo - headFrom));
  const uint32_t neckDur =
    primaryDurationMs(fabsf(neckTo - neckFrom));
  const uint32_t stagger = randRangeMs(40, 140);
  const bool headFirst = randChance(50);

  uint32_t headStart = now;
  uint32_t neckStart = now;
  if (headFirst) {
    neckStart += stagger;
  } else {
    headStart += stagger;
  }

  beginThinkAxisMove(
    g_thinkHeadMove,
    headFrom,
    headTo,
    headStart,
    headDur
  );
  beginThinkAxisMove(
    g_thinkNeckMove,
    neckFrom,
    neckTo,
    neckStart,
    neckDur
  );
  g_thinkPhase = ThinkPhase::PrimaryMove;
  g_thinkDidMicro = false;

  serialLogPrint("[anim] think primary head ");
  serialLogPrint(servoNormToDeg(SERVO_HEAD, headFrom), 1);
  serialLogPrint("->");
  serialLogPrint(servoNormToDeg(SERVO_HEAD, headTo), 1);
  serialLogPrint(" (");
  serialLogPrint(headDur);
  serialLogPrint("ms) neck ");
  serialLogPrint(servoNormToDeg(SERVO_NECK, neckFrom), 1);
  serialLogPrint("->");
  serialLogPrint(servoNormToDeg(SERVO_NECK, neckTo), 1);
  serialLogPrint(" (");
  serialLogPrint(neckDur);
  serialLogPrint("ms) headFirst=");
  serialLogPrint(headFirst ? "yes" : "no");
  serialLogPrint(" stagger=");
  serialLogPrintln(stagger);
}

bool thinkMovesActive() {
  return g_thinkHeadMove.active || g_thinkNeckMove.active;
}

void enterThinkPause(uint32_t now, bool afterMicro) {
  g_thinkPhase = ThinkPhase::Pause;
  if (afterMicro) {
    g_thinkPauseUntilMs =
      now + jitterPauseMs(randRangeMs(280, 850));
  } else {
    g_thinkPauseUntilMs =
      now + jitterPauseMs(randRangeMs(380, 1300));
  }
}

void beginThinkMicroMove(uint32_t now) {
  const float headFrom = servoDegToNorm(SERVO_HEAD, servoAt(SERVO_HEAD).angle());
  const float neckFrom = servoDegToNorm(SERVO_NECK, servoAt(SERVO_NECK).angle());
  const uint32_t dur = microDurationMs();

  g_thinkHeadMove.active = false;
  g_thinkNeckMove.active = false;

  const uint8_t mode = (uint8_t)(esp_random() % 3u);
  if (mode == 0 || mode == 2) {
    const float sign = randChance(50) ? 1.0f : -1.0f;
    const float micro = THINK_HEAD_MICRO + THINK_HEAD_MICRO_SPAN * randUnit();
    beginThinkAxisMove(
      g_thinkHeadMove,
      headFrom,
      clampThinkNorm(headFrom + sign * micro),
      now,
      dur
    );
  }
  if (mode == 1 || mode == 2) {
    const float sign = randChance(50) ? 1.0f : -1.0f;
    const float micro = THINK_NECK_MICRO + THINK_NECK_MICRO_SPAN * randUnit();
    beginThinkAxisMove(
      g_thinkNeckMove,
      neckFrom,
      clampThinkNorm(neckFrom + sign * micro),
      now + (mode == 2 ? randRangeMs(50, 150) : 0),
      dur
    );
  }
  g_thinkPhase = ThinkPhase::MicroMove;
  g_thinkDidMicro = true;
}

bool shouldChangeThinkPose(uint32_t now) {
  const uint32_t elapsed = now - g_animationStartedMs;
  if (elapsed < THINK_MIN_POSE_CHANGE_MS) {
    return false;
  }

  uint32_t chance = 44;
  if (elapsed >= 10000) {
    chance = 70;
  } else if (elapsed >= 5000) {
    chance = 58;
  }
  return randChance(chance);
}

void beginNextThinkPose(uint32_t now) {
  g_thinkPoseIndex = pickNextThinkPoseIndex();
  g_thinkPoseChanges++;
  startThinkPrimaryMove(now, perturbedPose(g_thinkPoseIndex));
}

bool beginThinkHandRaise(uint32_t now) {
  if (now < g_thinkNextHandMs) {
    return false;
  }

  const bool forceScratch = !g_thinkDidScratchThisRun
    && (now - g_animationStartedMs) >= THINK_FORCE_SCRATCH_AFTER_MS;

  // Occasional wave or head-scratch while pondering / idling.
  // Forced first scratch skips the miss roll so it actually shows up.
  if (!forceScratch && !randChance(40)) {
    g_thinkNextHandMs = now + randRangeMs(1200, 2800);
    return false;
  }

  // Prefer the right hand for scratches (clearer at the desk).
  const bool left = forceScratch ? false : randChance(35);
  g_thinkHandScratch = forceScratch || randChance(70);
  g_thinkHandServo = left ? SERVO_HAND_LEFT : SERVO_HAND_RIGHT;

  float raised;
  if (g_thinkHandScratch) {
    raised = left ? THINK_LEFT_SCRATCH : THINK_RIGHT_SCRATCH;
    g_thinkScratchHigh = raised;
    // Pump toward rest, then back — bigger travel so it reads as a scratch.
    g_thinkScratchLow = left
      ? clampThinkNorm(raised + THINK_SCRATCH_PUMP)
      : clampThinkNorm(raised - THINK_SCRATCH_PUMP);
    g_thinkScratchPumpsLeft = (uint8_t)(
      THINK_SCRATCH_PUMP_MIN +
      (esp_random() %
        (uint32_t)(THINK_SCRATCH_PUMP_MAX - THINK_SCRATCH_PUMP_MIN + 1))
    );
    g_thinkScratchAtHigh = true;
    g_thinkDidScratchThisRun = true;
    // Tip head / neck toward the scratching hand.
    const float headFrom =
      servoDegToNorm(SERVO_HEAD, servoAt(SERVO_HEAD).angle());
    const float neckFrom =
      servoDegToNorm(SERVO_NECK, servoAt(SERVO_NECK).angle());
    beginThinkAxisMove(
      g_thinkHeadMove,
      headFrom,
      clampThinkNorm(headFrom + 0.18f),
      now,
      randRangeMs(140, 260)
    );
    beginThinkAxisMove(
      g_thinkNeckMove,
      neckFrom,
      clampThinkNorm(neckFrom + (left ? 0.28f : -0.28f)),
      now,
      randRangeMs(150, 280)
    );
    servoAt(g_thinkHandServo)
      .setNormTarget(raised, THINK_SCRATCH_SPEED_DEG_S);
  } else {
    raised = left ? THINK_LEFT_RAISED : THINK_RIGHT_RAISED;
    servoAt(g_thinkHandServo).setNormTarget(raised, THINK_HAND_SPEED_DEG_S);
  }

  g_thinkPhase = ThinkPhase::HandRaise;
  serialLogPrint("[anim] think hand ");
  serialLogPrint(g_thinkHandScratch ? "scratch " : "raise ");
  serialLogPrintln(left ? "left" : "right");
  return true;
}

void beginThinkHandLower(uint32_t now) {
  (void)now;
  if (g_thinkHandServo >= 0) {
    const float rest = (g_thinkHandServo == SERVO_HAND_LEFT)
      ? THINK_LEFT_REST
      : THINK_RIGHT_REST;
    const float speed =
      g_thinkHandScratch ? THINK_SCRATCH_SPEED_DEG_S : THINK_HAND_SPEED_DEG_S;
    servoAt(g_thinkHandServo).setNormTarget(rest, speed);
  }
  g_thinkPhase = ThinkPhase::HandLower;
}

}  // namespace

void startThinking(uint32_t animationStartedMs) {
  serialLogPrintln("[anim] startThinking");
  anim::logServoSnapshot("think-enter");
  stopAnimServos();
  anim::logServoSnapshot("think-post-stop");
  parkForTransition();
  g_animationStartedMs = animationStartedMs;

  g_thinkPhase = ThinkPhase::TransitionPark;
  g_thinkHeadMove.active = false;
  g_thinkNeckMove.active = false;
  g_thinkPoseIndex = pickNextThinkPoseIndex();
  g_thinkPoseChanges = 0;
  g_thinkDidMicro = false;
  g_thinkMicroChain = 0;
  g_thinkHandServo = -1;
  g_thinkHandHoldUntilMs = 0;
  // First gesture soon so a forced scratch can land ~5–8 s in.
  g_thinkNextHandMs = animationStartedMs + randRangeMs(1800, 3500);
  g_thinkHandScratch = false;
  g_thinkDidScratchThisRun = false;
  g_thinkScratchPumpsLeft = 0;
}

void updateThinking(uint32_t now) {
  servoAt(SERVO_HAND_LEFT).update();
  servoAt(SERVO_HAND_RIGHT).update();
  servoAt(SERVO_BODY).update();
  servoAt(SERVO_NECK).update();

  if (g_thinkPhase == ThinkPhase::TransitionPark) {
    if (isTransitionParkComplete()) {
      serialLogPrint("[anim] think transition park complete body=");
      serialLogPrint(servoAt(SERVO_BODY).angle(), 1);
      serialLogPrint(" head=");
      serialLogPrint(servoAt(SERVO_HEAD).angle(), 1);
      serialLogPrint(" neck=");
      serialLogPrintln(servoAt(SERVO_NECK).angle(), 1);
      startThinkPrimaryMove(now, perturbedPose(g_thinkPoseIndex));
    }
    return;
  }

  tickThinkAxisMoves(now);

  switch (g_thinkPhase) {
    case ThinkPhase::PrimaryMove:
      if (!thinkMovesActive()) {
        enterThinkPause(now, false);
      }
      break;

    case ThinkPhase::Pause:
      if (now < g_thinkPauseUntilMs) {
        break;
      }
      if (beginThinkHandRaise(now)) {
        break;
      }
      if (!g_thinkDidMicro && randChance(48)) {
        beginThinkMicroMove(now);
        break;
      }
      if (g_thinkDidMicro &&
          g_thinkMicroChain < 2 &&
          randChance(30)) {
        beginThinkMicroMove(now);
        g_thinkMicroChain++;
        break;
      }
      if (shouldChangeThinkPose(now)) {
        g_thinkMicroChain = 0;
        beginNextThinkPose(now);
      } else {
        g_thinkDidMicro = false;
        g_thinkMicroChain = 0;
        enterThinkPause(now, false);
      }
      break;

    case ThinkPhase::MicroMove:
      if (!thinkMovesActive()) {
        enterThinkPause(now, true);
      }
      break;

    case ThinkPhase::HandRaise:
      if (g_thinkHandServo >= 0 &&
          !servoAt(g_thinkHandServo).isMoving()) {
        if (g_thinkHandScratch) {
          g_thinkPhase = ThinkPhase::HandScratch;
          break;
        }
        g_thinkHandHoldUntilMs =
          now + randRangeMs(THINK_HAND_HOLD_MIN_MS, THINK_HAND_HOLD_MAX_MS);
        g_thinkPhase = ThinkPhase::HandHold;
      }
      break;

    case ThinkPhase::HandHold:
      if (now >= g_thinkHandHoldUntilMs) {
        beginThinkHandLower(now);
      }
      break;

    case ThinkPhase::HandScratch:
      if (g_thinkHandServo < 0) {
        beginThinkHandLower(now);
        break;
      }
      if (servoAt(g_thinkHandServo).isMoving()) {
        break;
      }
      if (g_thinkScratchPumpsLeft == 0) {
        beginThinkHandLower(now);
        break;
      }
      g_thinkScratchAtHigh = !g_thinkScratchAtHigh;
      servoAt(g_thinkHandServo).setNormTarget(
        g_thinkScratchAtHigh ? g_thinkScratchHigh : g_thinkScratchLow,
        THINK_SCRATCH_SPEED_DEG_S
      );
      g_thinkScratchPumpsLeft--;
      break;

    case ThinkPhase::HandLower:
      if (g_thinkHandServo < 0 ||
          !servoAt(g_thinkHandServo).isMoving()) {
        g_thinkHandServo = -1;
        g_thinkHandScratch = false;
        g_thinkNextHandMs = now + randRangeMs(4000, 9000);
        g_thinkDidMicro = false;
        g_thinkMicroChain = 0;
        enterThinkPause(now, false);
      }
      break;
  }
}
