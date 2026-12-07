#pragma once

#include <cstdint>

// Temporary evil eyes: either AnimationId::None has lasted too long, or a
// coding stretch (typing / reading / thinking) has. Cleared when that stretch
// ends. Does not change NVS. While active, the onboard RGB lamp is forced red.

const char* eyesEffectiveStyleId();
bool eyesTemporaryEvilActive();
void eyesUpdateIdleEvil(uint32_t nowMs);
