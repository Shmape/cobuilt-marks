"use strict";
const { contextBridge, ipcRenderer } = require("electron");
// The overlay page only receives marks; it can't send anything back or touch the computer.
contextBridge.exposeInMainWorld("marks", {
  on: (cb) => ipcRenderer.on("marks", (_e, msg) => cb(msg)),
});
