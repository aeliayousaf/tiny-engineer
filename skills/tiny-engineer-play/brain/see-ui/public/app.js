const statusEl = document.getElementById("status");
const stage = document.getElementById("stage");
const eye = document.getElementById("eye");
const preview = document.getElementById("preview");
const veil = document.getElementById("veil");
const talkBtn = document.getElementById("talk");
const sendBtn = document.getElementById("send");
const textInput = document.getElementById("text");
const typeForm = document.getElementById("typeForm");
const logEl = document.getElementById("log");
const showWebcamEl = document.getElementById("showWebcam");
const useEyesEl = document.getElementById("useEyes");
const clearBtn = document.getElementById("clear");
const shutdownBtn = document.getElementById("shutdown");

let stream = null;
let mediaRecorder = null;
let chunks = [];
let recording = false;
let busy = false;
let spaceDown = false;

// Only hold the camera while the preview is shown. "Use webcam eyes" opens
// the cam briefly when sending so F8 global-PTT can share the same webcam.
function needsVideo() {
  return showWebcamEl.checked;
}

function syncPreviewVisibility() {
  const show = showWebcamEl.checked;
  eye.hidden = !show;
  stage.classList.toggle("preview-off", !show);
}

function setStatus(text, kind = "") {
  statusEl.textContent = text;
  statusEl.classList.toggle("busy", kind === "busy");
  statusEl.classList.toggle("err", kind === "err");
}

function addBubble(who, text) {
  const div = document.createElement("div");
  div.className = `bubble ${who === "you" ? "you" : "bot"}`;
  const label = document.createElement("span");
  label.className = "who";
  label.textContent = who === "you" ? "You" : "Tiny Engineer";
  const body = document.createElement("div");
  body.textContent = text;
  div.append(label, body);
  logEl.appendChild(div);
  logEl.scrollTop = logEl.scrollHeight;
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || "");
      const i = s.indexOf(",");
      resolve(i >= 0 ? s.slice(i + 1) : s);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function frameFromVideoEl(videoEl) {
  if (!videoEl?.videoWidth) return null;
  const canvas = document.createElement("canvas");
  const max = 1280;
  let w = videoEl.videoWidth;
  let h = videoEl.videoHeight;
  if (w > max) {
    h = Math.round((h * max) / w);
    w = max;
  }
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  // Match mirrored preview so the model sees what you see.
  ctx.translate(w, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(videoEl, 0, 0, w, h);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
  return dataUrl.slice(dataUrl.indexOf(",") + 1);
}

function grabFrame() {
  if (!useEyesEl.checked) return null;
  return frameFromVideoEl(preview);
}

/** One-shot camera open for eyes when the preview stream is audio-only. */
async function grabFrameForEyes() {
  if (!useEyesEl.checked) return null;
  const fromPreview = frameFromVideoEl(preview);
  if (fromPreview) return fromPreview;

  let temp = null;
  try {
    temp = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: "user",
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    });
    const v = document.createElement("video");
    v.playsInline = true;
    v.muted = true;
    v.srcObject = temp;
    await v.play();
    await new Promise((r) => setTimeout(r, 180));
    return frameFromVideoEl(v);
  } catch (err) {
    console.warn("eyes capture failed", err);
    return null;
  } finally {
    if (temp) {
      for (const t of temp.getTracks()) t.stop();
    }
  }
}

async function ensureMedia() {
  const wantVideo = needsVideo();
  const hasAudio = Boolean(stream?.getAudioTracks().some((t) => t.readyState === "live"));
  const hasVideo = Boolean(stream?.getVideoTracks().some((t) => t.readyState === "live"));

  if (hasAudio && (!wantVideo || hasVideo)) {
    preview.srcObject = stream;
    talkBtn.disabled = false;
    sendBtn.disabled = false;
    return;
  }

  if (stream) {
    for (const track of stream.getTracks()) track.stop();
    stream = null;
  }

  try {
    const constraints = {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        channelCount: 1,
      },
    };
    if (wantVideo) {
      constraints.video = {
        facingMode: "user",
        width: { ideal: 1280 },
        height: { ideal: 720 },
      };
    } else {
      constraints.video = false;
    }
    stream = await navigator.mediaDevices.getUserMedia(constraints);
    preview.srcObject = stream;
    talkBtn.disabled = false;
    sendBtn.disabled = false;
    setStatus(
      wantVideo
        ? "Ready — hold Talk or Space"
        : "Ready — hold Talk or Space (webcam hidden)"
    );
  } catch (err) {
    const msg = wantVideo
      ? "Camera/mic blocked. Allow access in the browser, then refresh."
      : "Microphone blocked. Allow access in the browser, then refresh.";
    setStatus(msg, "err");
    console.error(err);
  }
}

function pickMime() {
  const types = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
  ];
  for (const t of types) {
    if (MediaRecorder.isTypeSupported(t)) return t;
  }
  return "";
}

function startRecording() {
  if (busy || recording || !stream) return;
  const mime = pickMime();
  chunks = [];
  const audioOnly = new MediaStream(stream.getAudioTracks());
  try {
    mediaRecorder = mime
      ? new MediaRecorder(audioOnly, { mimeType: mime })
      : new MediaRecorder(audioOnly);
  } catch (err) {
    setStatus("Could not start recorder: " + err.message, "err");
    return;
  }
  mediaRecorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };
  mediaRecorder.start(100);
  recording = true;
  talkBtn.classList.add("recording");
  talkBtn.setAttribute("aria-pressed", "true");
  talkBtn.querySelector(".talk-title").textContent = "Listening…";
  veil.classList.add("hot");
  setStatus("Listening… release to send", "busy");
}

async function stopRecording() {
  if (!recording || !mediaRecorder) return;
  recording = false;
  talkBtn.classList.remove("recording");
  talkBtn.setAttribute("aria-pressed", "false");
  talkBtn.querySelector(".talk-title").textContent = "Hold to talk";
  veil.classList.remove("hot");

  const blob = await new Promise((resolve) => {
    mediaRecorder.onstop = () => {
      resolve(new Blob(chunks, { type: mediaRecorder.mimeType || "audio/webm" }));
    };
    mediaRecorder.stop();
  });

  if (!blob || blob.size < 800) {
    setStatus("Too short — hold Talk and speak a bit longer", "err");
    return;
  }

  const imageBase64 = await grabFrameForEyes();
  const audioBase64 = await blobToBase64(blob);
  await runTurn({
    audioBase64,
    audioMime: blob.type || "audio/webm",
    imageBase64: imageBase64 || "",
    useEyes: useEyesEl.checked && Boolean(imageBase64),
  });
}

async function runTurn(payload) {
  if (busy) return;
  busy = true;
  talkBtn.disabled = true;
  sendBtn.disabled = true;
  setStatus("Thinking…", "busy");
  try {
    const res = await fetch("/api/turn", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || res.statusText);
    addBubble("you", data.transcript);
    addBubble("bot", data.reply);
    setStatus(data.eyes ? "Ready (eyes on)" : "Ready");
  } catch (err) {
    setStatus(String(err.message || err), "err");
    addBubble("bot", "Sorry — " + (err.message || "something went wrong"));
  } finally {
    busy = false;
    talkBtn.disabled = !stream;
    sendBtn.disabled = !stream;
  }
}

talkBtn.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  talkBtn.setPointerCapture(e.pointerId);
  startRecording();
});
talkBtn.addEventListener("pointerup", (e) => {
  e.preventDefault();
  stopRecording();
});
talkBtn.addEventListener("pointercancel", () => stopRecording());
talkBtn.addEventListener("lostpointercapture", () => {
  if (recording) stopRecording();
});

window.addEventListener("keydown", (e) => {
  if (e.code !== "Space" || e.repeat) return;
  if (document.activeElement === textInput) return;
  e.preventDefault();
  if (!spaceDown) {
    spaceDown = true;
    startRecording();
  }
});
window.addEventListener("keyup", (e) => {
  if (e.code !== "Space") return;
  if (!spaceDown) return;
  spaceDown = false;
  e.preventDefault();
  stopRecording();
});

typeForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = textInput.value.trim();
  if (!text || busy) return;
  textInput.value = "";
  const imageBase64 = await grabFrameForEyes();
  await runTurn({
    text,
    imageBase64: imageBase64 || "",
    useEyes: useEyesEl.checked && Boolean(imageBase64),
  });
});

showWebcamEl.addEventListener("change", async () => {
  syncPreviewVisibility();
  setStatus(
    showWebcamEl.checked ? "Turning webcam preview on…" : "Hiding webcam…",
    "busy"
  );
  await ensureMedia();
  if (stream) {
    setStatus(
      showWebcamEl.checked
        ? "Ready — webcam preview on"
        : "Ready — hold Talk or Space (webcam hidden)"
    );
  }
});

useEyesEl.addEventListener("change", async () => {
  // Eyes no longer keep the camera open; drop video if preview is off.
  if (!needsVideo() && stream?.getVideoTracks().some((t) => t.readyState === "live")) {
    await ensureMedia();
  }
  if (stream) {
    setStatus(useEyesEl.checked ? "Ready (eyes on, cam shared)" : "Ready");
  }
});

clearBtn.addEventListener("click", async () => {
  await fetch("/api/clear", { method: "POST" });
  logEl.innerHTML = "";
  setStatus("Chat cleared");
});

shutdownBtn.addEventListener("click", async () => {
  if (
    !confirm(
      "Shut down Tiny Engineer chat?\nThis stops the server and closes the session."
    )
  ) {
    return;
  }
  shutdownBtn.disabled = true;
  talkBtn.disabled = true;
  sendBtn.disabled = true;
  setStatus("Shutting down…", "busy");
  if (stream) {
    for (const track of stream.getTracks()) track.stop();
    stream = null;
  }
  try {
    await fetch("/api/shutdown", { method: "POST" });
  } catch {
    // Server may close the connection mid-response — expected.
  }
  setStatus("Server stopped. You can close this tab.", "err");
  document.body.classList.add("stopped");
});

fetch("/api/health")
  .then((r) => r.json())
  .then((h) => {
    if (!h.hasKey) {
      setStatus("Missing OPENAI_API_KEY in env file", "err");
    }
  })
  .catch(() => {});

syncPreviewVisibility();
ensureMedia();
