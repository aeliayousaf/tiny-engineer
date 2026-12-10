"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("hostApi", {
  getSetup: () => ipcRenderer.invoke("setup:get"),
  saveSetup: (data) => ipcRenderer.invoke("setup:save", data),
  testSpeak: (text) => ipcRenderer.invoke("setup:testSpeak", text),
  checkDeps: () => ipcRenderer.invoke("setup:checkDeps"),
  closeSetup: () => ipcRenderer.invoke("setup:close"),
});
