#include "display/eyes/modes/dance.h"

#include <math.h>

#include "animation/dance.h"
#include "display/eyes.h"
#include "display/eyes/core/constants.h"
#include "display/eyes/core/util.h"

namespace {

// Eyes drop on the beat and spring back, leaning with the torso.
constexpr float BOUNCE_PX = 3.0f;
constexpr float LEAN_PX = 3.0f;
constexpr int16_t HEIGHT_ON_BEAT = 11;
constexpr int16_t HEIGHT_OFF_BEAT = 15;

}  // namespace

void startDanceEyes(uint32_t now) {
  (void)now;
}

void updateDanceEyes(uint32_t now) {
  const DanceBeat beat = danceBeat(now);
  // 1 on the beat, easing to 0 by the next one.
  const float hit = 1.0f - beat.phase;
  const float squash = hit * hit;
  const int16_t offsetY = (int16_t)(squash * BOUNCE_PX);
  const int16_t offsetX = (int16_t)(-beat.side * LEAN_PX);
  const int16_t height = eyes::lerpInt(HEIGHT_OFF_BEAT, HEIGHT_ON_BEAT, squash);

  Eye& left = mutableLeftEye();
  Eye& right = mutableRightEye();

  left = eyes::eyeWithHeight(
    (int16_t)(eyes::DEFAULT_LEFT.x + offsetX),
    eyes::DEFAULT_LEFT.width,
    height
  );
  right = eyes::eyeWithHeight(
    (int16_t)(eyes::DEFAULT_RIGHT.x + offsetX),
    eyes::DEFAULT_RIGHT.width,
    height
  );
  left.y += offsetY;
  right.y += offsetY;
}
