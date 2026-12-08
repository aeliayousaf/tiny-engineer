# Tiny Engineer mic wiring (Extension port J4)

Push-to-talk microphone for talking to the robot. Firmware expects an I2S MEMS
breakout with **SEL tied to GND** (left channel) and an active-low momentary
button.

## Parts

- INMP441 / ICS-43434 style I2S MEMS mic breakout (3.3 V, BCLK, LRC/WS, DOUT/SD, SEL)
- Momentary normally-open pushbutton
- Dupont / jumper wires to the 12-pin **J4 Extension** header

Power the mic from **+3.3V only** — never SERVO_5V (J4 pin 1).

## Default pin map (`mic_data_pin=6`, `mic_ptt_pin=7`)

| Mic / button | J4 pin | Net |
| --- | --- | --- |
| GND | 3 or 5 | GND |
| VDD / 3V3 | 7 | +3.3V |
| BCLK / SCK | 9 | I2S BCLK |
| LRC / WS | 11 | I2S LRC |
| DOUT / SD | 12 | GP6 (data) |
| SEL | — | GND |
| Button one side | 10 | GP7 (PTT) |
| Button other side | 3 or 5 | GND |

Do not wire the button to GP8 or GP9 (strapping pins). Data and PTT pins must differ.

## After wiring

1. Enable mic in the robot UI **Extensions** page (or `PATCH /settings` with `mic: true`).
2. Run `scripts/listen.ps1` on this PC.
3. Hold the button, speak, release — the listener prints the transcript and speaks a short ack on the robot.
