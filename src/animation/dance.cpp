#include <Arduino.h>

#include "animation.h"
#include "animation/constants.h"
#include "animation/dance.h"
#include "animation/util.h"
#include "hardware/servo_wrapper.h"
#include "serial_log.h"
#include "servos.h"

using anim::randChance;
using anim::stopAnimServos;

namespace {

enum class DanceMove : uint8_t {
  SwayBob,
  ArmPump,
  RaiseRoof,
  HeadBang,
  Twist,
};

constexpr uint8_t kMoveCount = 5;

bool g_poseFrozen = false;
uint32_t g_firstBeatMs = 0;
uint32_t g_nextBeatMs = 0;
uint32_t g_beat = 0;
DanceMove g_move = DanceMove::SwayBob;
int8_t g_side = 1;
anim::FacePose g_face = {anim::TALKING_HEAD_MID, anim::TALKING_NECK_MID, anim::TALKING_BODY_MID};

void aim(int servo, float norm, float speed) {
  servoAt(servo).setNormTarget(servoSaturateNorm(norm), speed);
}

// Right hand rests at -1 and rises toward +1; the left hand is mirrored.
void hands(float rightLift, float leftLift, float speed) {
  aim(SERVO_HAND_RIGHT, -1.0f + rightLift, speed);
  aim(SERVO_HAND_LEFT, 1.0f - leftLift, speed);
}

DanceMove pickNextMove() {
  DanceMove next = g_move;
  while (next == g_move) {
    next = static_cast<DanceMove>(esp_random() % kMoveCount);
  }
  return next;
}

void commandBeat(uint32_t beat) {
  const bool down = (beat % 2u) == 0u;
  const float headSpeed = SERVO_MAX_SPEED_DEG_S;
  const float handSpeed = SERVO_MAX_SPEED_DEG_S;

  switch (g_move) {
    case DanceMove::SwayBob:
      if (down) {
        g_side = static_cast<int8_t>(-g_side);
      }
      aim(SERVO_BODY, g_face.body + anim::DANCE_BODY_SWAY * g_side, anim::DANCE_TORSO_SPEED_DEG_S);
      aim(SERVO_NECK, g_face.neck - anim::DANCE_NECK_SWAY * 0.5f * g_side, anim::DANCE_TORSO_SPEED_DEG_S);
      aim(SERVO_HEAD, g_face.head + (down ? -anim::DANCE_HEAD_BOB : anim::DANCE_HEAD_BOB * 0.6f), headSpeed);
      hands(down ? 0.3f : 0.1f, down ? 0.1f : 0.3f, handSpeed);
      break;

    case DanceMove::ArmPump:
      g_side = down ? 1 : -1;
      aim(SERVO_BODY, g_face.body + anim::DANCE_BODY_SWAY * 0.4f * g_side, anim::DANCE_TORSO_SPEED_DEG_S);
      aim(SERVO_HEAD, g_face.head + (down ? -anim::DANCE_HEAD_BOB : anim::DANCE_HEAD_BOB * 0.5f), headSpeed);
      hands(down ? anim::DANCE_HAND_PUMP : 0.15f, down ? 0.15f : anim::DANCE_HAND_PUMP, handSpeed);
      break;

    case DanceMove::RaiseRoof: {
      if (beat % 4u == 0u) {
        g_side = static_cast<int8_t>(-g_side);
      }
      const float lift = down ? anim::DANCE_HAND_ROOF : anim::DANCE_HAND_ROOF * 0.7f;
      aim(SERVO_BODY, g_face.body + anim::DANCE_BODY_SWAY * 0.6f * g_side, anim::DANCE_TORSO_SPEED_DEG_S);
      aim(SERVO_HEAD, g_face.head + anim::DANCE_HEAD_BOB * (down ? 1.0f : 0.4f), headSpeed);
      hands(lift, lift, handSpeed);
      break;
    }

    case DanceMove::HeadBang:
      if (beat % 4u == 0u) {
        g_side = static_cast<int8_t>(-g_side);
      }
      aim(SERVO_NECK, g_face.neck + anim::DANCE_NECK_SWAY * g_side, anim::DANCE_TORSO_SPEED_DEG_S);
      aim(SERVO_HEAD, g_face.head + (down ? -anim::DANCE_HEAD_BANG : anim::DANCE_HEAD_BOB * 0.5f), headSpeed);
      hands(down ? 0.25f : 0.0f, down ? 0.25f : 0.0f, handSpeed);
      break;

    case DanceMove::Twist:
      g_side = static_cast<int8_t>(-g_side);
      // Neck turns against the body so the face stays roughly on the user.
      aim(SERVO_BODY, g_face.body + anim::DANCE_BODY_TWIST * g_side, anim::DANCE_TWIST_SPEED_DEG_S);
      aim(SERVO_NECK, g_face.neck - anim::DANCE_NECK_SWAY * g_side, anim::DANCE_TWIST_SPEED_DEG_S);
      aim(SERVO_HEAD, g_face.head + (down ? -anim::DANCE_HEAD_BOB * 0.6f : anim::DANCE_HEAD_BOB * 0.4f), headSpeed);
      hands(g_side > 0 ? 0.5f : 0.1f, g_side > 0 ? 0.1f : 0.5f, handSpeed);
      break;
  }
}

void resetBeats(uint32_t now) {
  g_firstBeatMs = now + anim::DANCE_COUNT_IN_MS;
  g_nextBeatMs = g_firstBeatMs;
  g_beat = 0;
}

void arriveAtFace() {
  aim(SERVO_BODY, g_face.body, anim::TALKING_FACE_ARRIVE_SPEED_DEG_S);
  aim(SERVO_NECK, g_face.neck, anim::TALKING_FACE_ARRIVE_SPEED_DEG_S);
  anim::snapHeadToRangeHigh(g_face.head);
}

}  // namespace

void startDance(uint32_t now) {
  serialLogPrintln("[anim] startDance");
  stopAnimServos();
  g_poseFrozen = false;
  g_face = anim::facePose();
  g_move = static_cast<DanceMove>(esp_random() % kMoveCount);
  g_side = 1;
  anim::parkHands(anim::TRANSITION_HAND_SPEED_DEG_S);
  arriveAtFace();
  resetBeats(now);
}

void updateDance(uint32_t now) {
  updateAllServos();

  if (hasPendingAnimation()) {
    if (!g_poseFrozen) {
      g_poseFrozen = true;
      anim::parkForTransition();
    }
    return;
  }

  if (g_poseFrozen) {
    g_poseFrozen = false;
    arriveAtFace();
    resetBeats(now);
  }

  // The host re-POSTs dance while the music plays; stop on our own if it goes quiet.
  if (now - animationRequestedMs() >= anim::DANCE_KEEPALIVE_MS) {
    serialLogPrintln("[anim] dance keepalive expired");
    finishAnimation(now);
    return;
  }

  if ((int32_t)(now - g_nextBeatMs) < 0) {
    return;
  }

  if (g_beat > 0 && g_beat % anim::DANCE_PHRASE_BEATS == 0 && randChance(70)) {
    g_move = pickNextMove();
  }

  commandBeat(g_beat);
  g_beat++;
  g_nextBeatMs += anim::DANCE_BEAT_MS;
  // After a long loop stall, skip missed beats instead of firing them back to back.
  if ((int32_t)(now - g_nextBeatMs) > (int32_t)anim::DANCE_BEAT_MS) {
    g_nextBeatMs = now + anim::DANCE_BEAT_MS;
  }
}

DanceBeat danceBeat(uint32_t now) {
  if ((int32_t)(now - g_firstBeatMs) < 0) {
    return {0.0f, 0};
  }
  const uint32_t intoBeat = (now - g_firstBeatMs) % anim::DANCE_BEAT_MS;
  return {(float)intoBeat / (float)anim::DANCE_BEAT_MS, g_side};
}
