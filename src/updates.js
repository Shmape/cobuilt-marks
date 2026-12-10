// Keeping Cobuilt Marks up to date.
// Windows: updates download by themselves and install the next time the app restarts (or right
//   away from the tray, "Restart to update"), using electron-updater + the GitHub release.
// Mac: macOS only lets signed apps replace themselves, so the app checks for a newer version and
//   shows "Update available" in the tray (and a notification) that opens the download.
// Either way it never restarts while you are sharing or being controlled.
"use strict";

const { app, net, Notification, shell } = require("electron");

const LATEST_YML = "https://github.com/Shmape/cobuilt-marks/releases/latest/download/latest.yml";
const DOWNLOAD_PAGE = "https://cobuilt.app/marks";
const EVERY = 4 * 60 * 60 * 1000; // check every 4 hours
const TEST = process.env.COBUILT_MARKS_TEST === "1";

const state = { available: null, ready: false }; // available = newer version number; ready = downloaded (Windows)
let onChange = () => {};
let notified = "";

// "1.10.0" > "1.9.2"
function newer(a, b) {
  const pa = String(a).split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}

function tell(version) {
  if (notified === version || !Notification.isSupported()) return;
  notified = version;
  const n = new Notification({
    title: "Cobuilt Marks update",
    body:
      process.platform === "win32"
        ? `Version ${version} is ready. It installs the next time Cobuilt Marks restarts.`
        : `Version ${version} is out. Click to download it.`,
  });
  n.on("click", () => (process.platform === "win32" ? null : shell.openExternal(DOWNLOAD_PAGE)));
  n.show();
}

async function checkMac() {
  try {
    const res = await net.fetch(LATEST_YML, { cache: "no-store" });
    if (!res.ok) return;
    const m = /^version:\s*([0-9.]+)/m.exec(await res.text());
    if (m && newer(m[1], app.getVersion())) {
      state.available = m[1];
      onChange();
      tell(m[1]);
    }
  } catch {}
}

let updater = null;
function startWindows() {
  try {
    ({ autoUpdater: updater } = require("electron-updater"));
  } catch {
    return;
  }
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on("update-available", (i) => {
    state.available = i && i.version;
    onChange();
  });
  updater.on("update-downloaded", (i) => {
    state.available = i && i.version;
    state.ready = true;
    onChange();
    tell(state.available);
  });
  updater.on("error", () => {});
  updater.checkForUpdates().catch(() => {});
}

function start(cb) {
  onChange = cb || onChange;
  if (TEST || !app.isPackaged) return;
  if (process.platform === "win32") {
    startWindows();
    setInterval(() => updater && updater.checkForUpdates().catch(() => {}), EVERY);
  } else {
    checkMac();
    setInterval(checkMac, EVERY);
  }
}

// Tray action
function apply(busy) {
  if (process.platform === "win32" && state.ready && updater) {
    if (busy) return false; // don't restart mid-share
    updater.quitAndInstall(true, true);
    return true;
  }
  shell.openExternal(DOWNLOAD_PAGE);
  return true;
}

module.exports = { start, apply, state, newer };
