"use strict";
const { contextBridge, ipcRenderer } = require("electron");
// The draw window: sends your own strokes and toolbar clicks to the app. Nothing else.
contextBridge.exposeInMainWorld("draw", {
  send: (msg) => ipcRenderer.send("draw", msg),
  on: (cb) => ipcRenderer.on("draw", (_e, msg) => cb(msg)),
});
