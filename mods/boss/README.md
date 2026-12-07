# Boss voice pack

Replaces stock “human” spoken clips with Boss-addressed Windows TTS lines:

| Clip | Line |
| --- | --- |
| `attention.wav` | Psst, Boss! Take a look. |
| `welcome.wav` | Hello Boss! What are we building? |
| `error.wav` | Uh oh, Boss! We have a problem! |

Enable with `custom_audio_mod = boss` in `platformio.ini`, then `pio run -t upload` (packs LittleFS).
