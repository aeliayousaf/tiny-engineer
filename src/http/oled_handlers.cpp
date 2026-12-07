#include "http/handlers.h"

#include <Arduino.h>
#include <ArduinoJson.h>
#include <cstring>

#include "display/oled.h"
#include "display/oled_overlay.h"
#include "http/request.h"
#include "http/response.h"
#include "network/wifi_connect.h"

namespace {

constexpr size_t kLineMax = 21;

void copyClamped(char* dest, size_t destSize, const char* src) {
  if (destSize == 0) {
    return;
  }
  if (src == nullptr) {
    dest[0] = '\0';
    return;
  }
  strncpy(dest, src, destSize - 1);
  dest[destSize - 1] = '\0';
}

JsonDocument overlayStatusDoc() {
  JsonDocument reply;
  reply["ok"] = true;
  reply["oled"] = oledAvailable;
  reply["mode"] = oledOverlayModeName();
  reply["active"] = oledOverlayActive();
  reply["sticky"] = oledOverlaySticky();
  reply["remaining_ms"] = oledOverlayRemainingMs(millis());
  return reply;
}

}  // namespace

void handleOledGet(WebServer& server) {
  sendJson(server, 200, overlayStatusDoc());
}

void handleOledPost(WebServer& server) {
  if (wifiProvisioningMode()) {
    sendError(server, 409, "oled overlay unavailable during setup AP");
    return;
  }

  if (!oledAvailable) {
    sendError(server, 503, "oled unavailable");
    return;
  }

  JsonDocument body;
  if (!readJsonBody(server, body)) {
    return;
  }

  const char* mode = body["mode"] | "";
  if (mode[0] == '\0') {
    sendError(server, 400, "mode required");
    return;
  }

  int32_t holdMs = -1;
  if (!body["ms"].isNull()) {
    if (!(body["ms"].is<int>() || body["ms"].is<long>() || body["ms"].is<unsigned long>())) {
      sendError(server, 400, "invalid ms");
      return;
    }
    const long raw = body["ms"].as<long>();
    if (raw < 0 || raw > 60000) {
      sendError(server, 400, "invalid ms");
      return;
    }
    holdMs = static_cast<int32_t>(raw);
  }

  if (strcmp(mode, "eyes") == 0 || strcmp(mode, "none") == 0) {
    oledOverlayClear();
    sendJson(server, 200, overlayStatusDoc());
    return;
  }

  if (strcmp(mode, "text") == 0) {
    const char* line1 = body["line1"] | "";
    const char* line2 = body["line2"] | "";
    if (line1[0] == '\0') {
      sendError(server, 400, "line1 required");
      return;
    }
    char l1[kLineMax + 1];
    char l2[kLineMax + 1];
    copyClamped(l1, sizeof(l1), line1);
    copyClamped(l2, sizeof(l2), line2);
    if (!oledOverlayShowText(l1, l2[0] ? l2 : nullptr, holdMs)) {
      sendError(server, 503, "oled unavailable");
      return;
    }
    sendJson(server, 200, overlayStatusDoc());
    return;
  }

  if (strcmp(mode, "progress") == 0) {
    const char* label = body["label"] | "Working";
    char lab[kLineMax + 1];
    copyClamped(lab, sizeof(lab), label);

    int pct = 0;
    int step = 0;
    int total = 0;
    if (!body["total"].isNull()) {
      if (!(body["total"].is<int>() || body["total"].is<long>())) {
        sendError(server, 400, "invalid total");
        return;
      }
      total = body["total"].as<int>();
      if (total <= 0 || total > 999) {
        sendError(server, 400, "invalid total");
        return;
      }
      if (body["step"].isNull()) {
        sendError(server, 400, "step required with total");
        return;
      }
      if (!(body["step"].is<int>() || body["step"].is<long>())) {
        sendError(server, 400, "invalid step");
        return;
      }
      step = body["step"].as<int>();
    } else if (!body["pct"].isNull()) {
      if (!(body["pct"].is<int>() || body["pct"].is<long>() || body["pct"].is<float>())) {
        sendError(server, 400, "invalid pct");
        return;
      }
      pct = body["pct"].as<int>();
      if (pct < 0 || pct > 100) {
        sendError(server, 400, "invalid pct");
        return;
      }
    } else {
      sendError(server, 400, "pct or step+total required");
      return;
    }

    if (!oledOverlayShowProgress(lab, pct, step, total, holdMs)) {
      sendError(server, 503, "oled unavailable");
      return;
    }
    sendJson(server, 200, overlayStatusDoc());
    return;
  }

  sendError(server, 400, "mode must be text, progress, or eyes");
}
