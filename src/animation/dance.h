#pragma once

#include <stdint.h>

// Beat state for the eyes. phase runs 0..1 across one beat (0 = the beat).
// side is -1 or +1: which way the torso leans on this beat.
struct DanceBeat {
  float phase;
  int8_t side;
};

void startDance(uint32_t now);
void updateDance(uint32_t now);
DanceBeat danceBeat(uint32_t now);
