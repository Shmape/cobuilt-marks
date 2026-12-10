"use strict";
const { contextBridge, ipcRenderer } = require("electron");
// The banner only shows a request / who is in control, and sends back Allow, Deny or Stop.
contextBridge.exposeInMainWorld("banner", {
  on: (cb) => ipcRenderer.on("banner", (_e, msg) => cb(msg)),
  stop: () => ipcRenderer.send("rc-stop-click"),
  answer: (who, allow) => ipcRenderer.send("rc-answer-click", { who: String(who || ""), allow: Boolean(allow) }),
});
