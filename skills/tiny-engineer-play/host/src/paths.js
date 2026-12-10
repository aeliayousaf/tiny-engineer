"use strict";

const fs = require("fs");
const path = require("path");
const { app } = require("electron");

function isPackaged() {
  return app.isPackaged;
}

/** Root that contains brain/ + scripts/ (dev: skill root; prod: resources/payload). */
function payloadRoot() {
  if (isPackaged()) {
    return path.join(process.resourcesPath, "payload");
  }
  // host/ → tiny-engineer-play/
  return path.resolve(__dirname, "..", "..");
}

function runtimeRoot() {
  if (isPackaged()) {
    return path.join(process.resourcesPath, "runtime");
  }
  return path.resolve(__dirname, "..", "runtime");
}

function bundledNodeDir() {
  return path.join(runtimeRoot(), "node");
}

function bundledNodeExe() {
  const exe = path.join(bundledNodeDir(), "node.exe");
  return fs.existsSync(exe) ? exe : "node.exe";
}

function bundledFfmpegDir() {
  return path.join(runtimeRoot(), "ffmpeg");
}

function bundledFfmpegExe() {
  const exe = path.join(bundledFfmpegDir(), "ffmpeg.exe");
  return fs.existsSync(exe) ? exe : "ffmpeg.exe";
}

function brainDir() {
  return path.join(payloadRoot(), "brain");
}

function scriptsDir() {
  return path.join(payloadRoot(), "scripts");
}

function debugHubServer() {
  return path.join(brainDir(), "debug-hub", "server.mjs");
}

function startGlobalPtt() {
  return path.join(scriptsDir(), "start-global-ptt.ps1");
}

function speakScript() {
  return path.join(scriptsDir(), "speak.ps1");
}

function openDebugWindow() {
  return path.join(scriptsDir(), "open-debug-window.ps1");
}

function startDebugDashboard() {
  return path.join(scriptsDir(), "start-debug-dashboard.ps1");
}

function dataDir() {
  return path.join(process.env.APPDATA || "", "tiny-engineer");
}

function envFile() {
  return path.join(dataDir(), "env");
}

function setupDoneMarker() {
  return path.join(dataDir(), "host-setup-done");
}

/** PATH prefix so child processes find bundled node + ffmpeg first. */
function pathWithRuntime() {
  const parts = [bundledNodeDir(), bundledFfmpegDir()];
  const existing = process.env.PATH || "";
  return [...parts.filter((p) => fs.existsSync(p)), existing].join(path.delimiter);
}

module.exports = {
  isPackaged,
  payloadRoot,
  runtimeRoot,
  bundledNodeDir,
  bundledNodeExe,
  bundledFfmpegDir,
  bundledFfmpegExe,
  brainDir,
  scriptsDir,
  debugHubServer,
  startGlobalPtt,
  speakScript,
  openDebugWindow,
  startDebugDashboard,
  dataDir,
  envFile,
  setupDoneMarker,
  pathWithRuntime,
};
