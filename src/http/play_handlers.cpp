#include <Arduino.h>

#include <optional>

#include "animation.h"
#include "api/busy.h"
#include "audio/audio.h"
#include "audio/audio_motion.h"
#include "audio/i2s_lease.h"
#include "audio/wav_parser.h"
#include "extensions/mic/mic.h"
#include "extensions/push_button/push_button.h"
#include "http/access.h"
#include "http/chunked_body.h"
#include "http/handlers.h"
#include "http/response.h"
#include "pins.h"
#include "robot_tick.h"
#include "settings/settings.h"
#include "serial_log.h"
#include "sleep.h"

namespace {

constexpr size_t kPlayPrefixLen = sizeof("/play/") - 1;
constexpr uint32_t kChunkedIdleMs = 30000;
constexpr size_t kChunkReadMax = 512;
// One eye redraw can take longer than a 256-sample batch (~12 ms). Hold ~140 ms
// of PCM before yielding so the shallow I2S DMA does not underrun (crackle/jitter).
constexpr size_t kSamplesPerTick = 3072;
// Prime ~700 ms before the first eye/servo tick / keep that much in the jitter
// ring so Wi-Fi stalls up to ~670 ms (measured on a busy 2.4 GHz LAN) do not
// underrun I2S or freeze servos. The ring is static .bss and free heap with
// Wi-Fi up is only ~64 KB, so the cap stays just above the keep level.
constexpr size_t kPrebufferSamples = 15435;
constexpr size_t kJitterKeepSamples = 15435;
constexpr size_t kPrebufferCap = 16384;
constexpr size_t kIdleDrainSamples = 512;

// One POST /play request. loop() is blocked while the body streams, so the
// session runs tickRobot() between speaker writes.
class PlaySession : public WavStreamParser::Sink {
public:
  void begin(WebServer& server) {
    parser_.reset();
    started_ = false;
    primed_ = false;
    ringCount_ = 0;
    ringHead_ = 0;
    ringTail_ = 0;
    sinceTick_ = 0;
    heldBusy_ = false;
    preempted_ = false;
    silent_ = false;
    stopClient_ = false;
    refusal_ = Refusal::check(server, Access::Configured);

    if (refusal_) {
      return;
    }

    // Failed means speakerI2sBegin lost the controller. Taking the busy lock
    // would still return 200: writes are dropped while the owner stays Failed.
    if (i2sOwner() == I2sOwner::Failed) {
      refusal_ = Refusal{503, "speaker failed"};
      return;
    }

    if (!apiBusyTryAcquire()) {
      refusal_ = Refusal{503, "busy"};
      return;
    }
    heldBusy_ = true;

    // "/play" or "/play/<name>"; pathArg() would assert on the route without a name.
    const String uri = server.uri();
    const char* name = uri.length() > kPlayPrefixLen ? uri.c_str() + kPlayPrefixLen : "talking";

    // Continuous animations and none play no sound of their own, so they cannot talk over the clip.
    if (!parseAnimationName(name, animation_) ||
        (animation_ != AnimationId::None && !animationIsContinuous(animation_))) {
      refusal_ = Refusal{400, "name must be talking, typing, reading, thinking, waiting or none"};
      releaseBusy_();
      return;
    }

    stopAllWavPlayback();
    parser_.emplace(SAMPLE_RATE, *this);
    serialLogPrintln("[play] start");
  }

  void feed(const uint8_t* bytes, size_t length) {
    if (parser_) {
      parser_->feed(bytes, length);
    }
  }

  void end() {
    if (preempted_ || playAbortRequested()) {
      endPreempted_();
      return;
    }

    if (!parser_) {
      releaseBusy_();
      return;
    }

    // A stall or a bad body already set refusal_. finish() would flush a
    // partial batch through onPcm and start the animation before the 400.
    if (!refusal_) {
      parser_->finish();
      // Short clips / tail: play whatever remains in the jitter ring.
      if (!preempted_ && !playAbortRequested()) {
        if (!primed_ && ringCount_ > 0) {
          primed_ = true;
        }
        drainRing_(/*keep=*/0, millis());
      }
      // The last batch is delivered inside finish(). A press there sets
      // preempted_ after the check above, and must still answer 409.
      if (preempted_ || playAbortRequested()) {
        endPreempted_();
        return;
      }
      serialLogPrint("[play] end ms=");
      serialLogPrintln(playedMs());
    }

    if (started_) {
      if (animation_ == AnimationId::Talking) {
        audioMotionEnd(millis());
      }
      setAnimationImmediately(animationIsContinuous(previous_) ? previous_ : AnimationId::None);
    }
    releaseBusy_();
  }

  bool refused() const {
    return refusal_.has_value();
  }

  bool stopClient() const {
    return stopClient_;
  }

  void setStopClient(bool stop) {
    stopClient_ = stop;
  }

  void failBody(int code, const char* message) {
    if (!refusal_) {
      refusal_ = Refusal{code, message};
    }
  }

  void markDisconnected() {
    if (!preempted_ && !playAbortRequested()) {
      silent_ = true;
    }
  }

  void readChunked(NetworkClient& client);

  void respond(WebServer& server) {
    if (silent_) {
      return;
    }

    if (refusal_) {
      refusal_->send(server);
      return;
    }

    if (!parser_ || parser_->failed()) {
      if (parser_) {
        sendError(server, 415, parser_->error());
      }
      return;
    }

    JsonDocument body;
    body["ok"] = true;
    body["played_ms"] = playedMs();
    sendJson(server, 200, body);
  }

  void onPcm(const int16_t* samples, size_t count) override {
    if (preempted_) {
      // The upload still feeds PCM until Content-Length ends. Drain capture
      // here so a release is seen and the ring is not overwritten.
      micPoll();
      return;
    }
    micPoll();
    if (playWriteDecision() == PlayWrite::Preempt) {
      preempted_ = true;
      releaseBusy_();
      micPoll();
      return;
    }

    pushRing_(samples, count);
    if (!primed_) {
      if (ringCount_ >= kPrebufferSamples || ringCount_ >= kPrebufferCap) {
        primed_ = true;
        drainRing_(kJitterKeepSamples, millis());
      } else {
        pushButtonPoll();
      }
      return;
    }
    // Keep ~250 ms queued so a Wi-Fi stall can be absorbed on the idle path.
    drainRing_(kJitterKeepSamples, millis());
  }

  // Play from the jitter ring while the TCP socket has no bytes (chunked idle).
  void idleDrain_() {
    micPoll();
    pushButtonPoll();
    if (preempted_ || playAbortRequested()) {
      return;
    }
    if (primed_ && ringCount_ > 0) {
      const size_t n = ringCount_ < kIdleDrainSamples ? ringCount_ : kIdleDrainSamples;
      int16_t tmp[kIdleDrainSamples];
      popRing_(tmp, n);
      writePcm_(tmp, n, millis());
      return;
    }
    tickRobotPlay();
  }

private:
  std::optional<WavStreamParser> parser_;
  AnimationId animation_ = AnimationId::Talking;
  AnimationId previous_ = AnimationId::None;
  bool started_ = false;
  bool primed_ = false;
  int16_t ring_[kPrebufferCap]{};
  size_t ringCount_ = 0;
  size_t ringHead_ = 0;
  size_t ringTail_ = 0;
  size_t sinceTick_ = 0;
  bool heldBusy_ = false;
  bool preempted_ = false;
  bool silent_ = false;
  bool stopClient_ = false;
  std::optional<Refusal> refusal_;

  void ensureStarted_(uint32_t now) {
    if (started_) {
      return;
    }
    // The format is known good by now, so the robot only moves for clips it can play.
    started_ = true;
    previous_ = getAnimation();
    if (animation_ == AnimationId::Talking) {
      audioMotionBegin(now);
    }
    setAnimationImmediately(animation_);
    // One bump per clip — not every PCM chunk — so ambient SFX cannot keep
    // resetting the idle sleep clock for the whole stream.
    noteActivity(now);
  }

  void writePcm_(const int16_t* samples, size_t count, uint32_t now) {
    ensureStarted_(now);
    if (animation_ == AnimationId::Talking) {
      audioMotionFeed(samples, count, now);
    }
    writeMonoToSpeaker(samples, count);
    pushButtonPoll();
    sinceTick_ += count;
    while (sinceTick_ >= kSamplesPerTick) {
      sinceTick_ -= kSamplesPerTick;
      tickRobotPlay();
      pushButtonPoll();
      if (preempted_ || playAbortRequested()) {
        return;
      }
    }
  }

  void pushRing_(const int16_t* samples, size_t count) {
    for (size_t i = 0; i < count; i++) {
      if (ringCount_ >= kPrebufferCap) {
        // Ring full: force a small drain so we do not drop speech samples.
        int16_t tmp[kIdleDrainSamples];
        const size_t n =
          ringCount_ < kIdleDrainSamples ? ringCount_ : kIdleDrainSamples;
        popRing_(tmp, n);
        writePcm_(tmp, n, millis());
        if (preempted_ || playAbortRequested()) {
          return;
        }
      }
      ring_[ringTail_] = samples[i];
      ringTail_ = (ringTail_ + 1) % kPrebufferCap;
      ringCount_++;
    }
  }

  void popRing_(int16_t* out, size_t count) {
    for (size_t i = 0; i < count; i++) {
      out[i] = ring_[ringHead_];
      ringHead_ = (ringHead_ + 1) % kPrebufferCap;
      ringCount_--;
    }
  }

  void drainRing_(size_t keep, uint32_t now) {
    while (ringCount_ > keep && !preempted_ && !playAbortRequested()) {
      const size_t excess = ringCount_ - keep;
      const size_t n = excess < kIdleDrainSamples ? excess : kIdleDrainSamples;
      int16_t tmp[kIdleDrainSamples];
      popRing_(tmp, n);
      writePcm_(tmp, n, now);
    }
  }

  void releaseBusy_() {
    if (heldBusy_) {
      apiBusyRelease();
      heldBusy_ = false;
    }
  }

  void endPreempted_() {
    if (started_) {
      if (animation_ == AnimationId::Talking) {
        audioMotionEnd(millis());
      }
      setAnimationImmediately(animationIsContinuous(previous_) ? previous_ : AnimationId::None);
    }
    parser_.reset();
    refusal_ = Refusal{409, "preempted"};
    releaseBusy_();
    micPoll();
    playClearAbort();
  }

  uint32_t playedMs() const {
    return static_cast<uint32_t>(parser_->samplesDelivered() * 1000ULL / SAMPLE_RATE);
  }
};

void onChunkPayload(const uint8_t* data, size_t length, void* user) {
  static_cast<PlaySession*>(user)->feed(data, length);
}

void PlaySession::readChunked(NetworkClient& client) {
  // recv on this core is non-blocking, so the idle gap is measured here.
  // setTimeout keeps a later readBytes on this same client from using the 5 s default.
  stopClient_ = true;
  client.setTimeout(kChunkedIdleMs);
  ChunkedBodyReader reader;
  uint8_t buf[kChunkReadMax];
  uint32_t idleStart = millis();

  while (!preempted_ && !playAbortRequested() && !(parser_ && parser_->failed())) {
    const size_t room = reader.payloadRemaining();
    const int avail = client.available();
    if (avail <= 0) {
      idleDrain_();
      if (preempted_ || playAbortRequested()) {
        break;
      }
      if (!client.connected()) {
        markDisconnected();
        break;
      }
      if (millis() - idleStart >= kChunkedIdleMs) {
        failBody(400, "stream stalled");
        break;
      }
      delay(1);
      continue;
    }

    // Size lines and trailers never reach onPcm. Poll every read so a press
    // during a skipped metadata chunk is not stuck until that chunk ends.
    micPoll();
    pushButtonPoll();
    if (room == 0) {
      tickRobotPlay();
      if (preempted_ || playAbortRequested()) {
        break;
      }
    }

    size_t want = static_cast<size_t>(avail);
    if (room > 0) {
      if (want > room) {
        want = room;
      }
    } else {
      want = 1;
    }
    if (want > kChunkReadMax) {
      want = kChunkReadMax;
    }

    const int n = client.read(buf, want);
    if (n <= 0) {
      if (!client.connected()) {
        markDisconnected();
      } else {
        failBody(400, "stream stalled");
      }
      break;
    }
    idleStart = millis();

    const ChunkedFeedResult result = reader.feed(buf, static_cast<size_t>(n), onChunkPayload, this);
    if (result.status == ChunkedStatus::Error) {
      failBody(400, "bad chunked body");
      break;
    }
    if (result.status == ChunkedStatus::Ended) {
      stopClient_ = false;
      break;
    }
  }
}

PlaySession g_session;

}  // namespace

void handlePlayBody(WebServer& server) {
  HTTPRaw& raw = server.raw();

  switch (raw.status) {
    case RAW_START: {
      g_session.begin(server);
      // Keep the String alive: header() returns a temporary.
      String encoding;
      const char* encodingText = nullptr;
      if (server.hasHeader("Transfer-Encoding")) {
        encoding = server.header("Transfer-Encoding");
        encodingText = encoding.c_str();
      }
      switch (classifyPlayBody(server.hasHeader("Content-Length"), encodingText)) {
        case PlayBodyKind::Raw:
          break;
        case PlayBodyKind::BadEncoding:
          g_session.failBody(400, "bad chunked body");
          g_session.setStopClient(true);
          break;
        case PlayBodyKind::Chunked:
          // The library reads only Content-Length bytes, which is 0 here.
          // The body is still on the socket, so this handler drains it.
          if (g_session.refused()) {
            g_session.setStopClient(true);
          } else {
            g_session.readChunked(server.client());
          }
          break;
      }
      break;
    }
    case RAW_WRITE:
      g_session.feed(raw.buf, raw.currentSize);
      break;
    case RAW_END:
    case RAW_ABORTED:
      g_session.end();
      break;
  }

  pushButtonPoll();
}

void handlePlayDone(WebServer& server) {
  g_session.respond(server);
  if (g_session.stopClient()) {
    server.client().stop();
  }
}
