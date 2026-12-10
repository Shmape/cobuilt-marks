// Cobuilt Marks: while you share your screen in a Cobuilt call, the pointers, arrows and drawings
// people make on your screen show up right on your real desktop, on top of every app.
//
// How it works: this app listens only on this computer (127.0.0.1). The Cobuilt tab you're sharing
// from connects to it and passes on the marks it already receives. A see-through window covers the
// screen you're sharing and draws them. That window never takes clicks (they go to the app below)
// and is hidden from screen sharing, so your guests don't see the marks twice.
"use strict";

const { app, BrowserWindow, Tray, Menu, screen, nativeImage, shell } = require("electron");
const path = require("path");
const http = require("http");
const { WebSocketServer } = require("ws");

const PORTS = [47811, 47812, 47813, 47814, 47815];
const ALLOWED_ORIGINS = new Set([
  "https://cobuilt.app",
  "https://www.cobuilt.app",
  "https://matan-meet.vercel.app",
]);
const TEST = process.env.COBUILT_MARKS_TEST === "1";
if (TEST) ALLOWED_ORIGINS.add("http://localhost:3100");

const COLORS = ["#34d399", "#f472b6", "#60a5fa", "#fbbf24", "#a78bfa", "#f87171", "#22d3ee"];

let tray = null;
let overlay = null;
let overlayDisplayId = null;
let port = null;
let client = null; // the Cobuilt tab that is sharing (one at a time)
let share = null; // { surface, w, h, name }
let status = "Waiting for a Cobuilt call";
let pickedDisplayId = null; // chosen in the tray when the computer has several screens

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => tray && tray.popUpContextMenu());
}

// ---------- overlay window ----------

function displayForShare() {
  const all = screen.getAllDisplays();
  if (pickedDisplayId != null) {
    const d = all.find((x) => x.id === pickedDisplayId);
    if (d) return d;
  }
  if (share && share.w && share.h) {
    // The shared picture is the display's real pixels (size x scale). Find the screen it matches.
    const near = (a, b) => Math.abs(a - b) / b < 0.04;
    const exact = all.filter((d) => {
      const pw = Math.round(d.size.width * d.scaleFactor);
      const ph = Math.round(d.size.height * d.scaleFactor);
      return (near(share.w, pw) && near(share.h, ph)) || (near(share.w, d.size.width) && near(share.h, d.size.height));
    });
    if (exact.length === 1) return exact[0];
    const ratio = share.w / share.h;
    const sameShape = all.filter((d) => Math.abs(d.size.width / d.size.height - ratio) < 0.02);
    if (sameShape.length === 1) return sameShape[0];
  }
  return screen.getPrimaryDisplay();
}

function ensureOverlay() {
  const d = displayForShare();
  if (overlay && !overlay.isDestroyed() && overlayDisplayId === d.id) return overlay;
  if (overlay && !overlay.isDestroyed()) overlay.destroy();
  overlayDisplayId = d.id;
  overlay = new BrowserWindow({
    x: d.bounds.x,
    y: d.bounds.y,
    width: d.bounds.width,
    height: d.bounds.height,
    transparent: true,
    backgroundColor: "#00000000",
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    enableLargerThanScreen: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  overlay.setIgnoreMouseEvents(true); // clicks go straight through to your apps
  overlay.setAlwaysOnTop(true, "screen-saver");
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Keep the marks out of the screen share itself, so guests don't see them twice.
  if (!TEST) overlay.setContentProtection(true);
  overlay.setBounds(d.bounds);
  overlay.loadFile(path.join(__dirname, "overlay.html"));
  overlay.on("closed", () => {
    overlay = null;
    overlayDisplayId = null;
  });
  return overlay;
}

function showOverlay() {
  const w = ensureOverlay();
  const go = () => {
    w.showInactive();
    w.webContents.send("marks", { type: "reset" });
  };
  if (w.webContents.isLoading()) w.webContents.once("did-finish-load", go);
  else go();
}

function hideOverlay() {
  if (overlay && !overlay.isDestroyed()) {
    overlay.webContents.send("marks", { type: "reset" });
    overlay.hide();
  }
}

function toOverlay(msg) {
  if (overlay && !overlay.isDestroyed() && overlay.isVisible()) overlay.webContents.send("marks", msg);
}

// ---------- messages from the Cobuilt tab ----------

const num01 = (n) => typeof n === "number" && Number.isFinite(n) && n >= -0.05 && n <= 1.05;
const cleanName = (s) => (typeof s === "string" ? s.replace(/[\u0000-\u001f]/g, "").slice(0, 40) : "");
const cleanColor = (c) => (COLORS.includes(c) ? c : COLORS[0]);
const cleanId = (s) => (typeof s === "string" ? s.slice(0, 120) : "");

function handle(raw) {
  let m;
  try {
    m = JSON.parse(raw);
  } catch {
    return;
  }
  if (!m || typeof m.type !== "string") return;
  switch (m.type) {
    case "hello":
      return send({ type: "hello", app: "cobuilt-marks", version: app.getVersion(), displays: screen.getAllDisplays().length });
    case "share": {
      share = {
        surface: typeof m.surface === "string" ? m.surface : "",
        w: Number(m.w) || 0,
        h: Number(m.h) || 0,
        name: cleanName(m.name),
      };
      if (share.surface === "monitor" || share.surface === "") {
        showOverlay();
        setStatus(`Showing marks on your screen${share.name ? ` (${share.name}'s call)` : ""}`);
        send({ type: "status", showing: true });
      } else {
        hideOverlay();
        setStatus("Share your entire screen to see marks here");
        send({ type: "status", showing: false, reason: "not-entire-screen" });
      }
      return;
    }
    case "share-stop":
      share = null;
      hideOverlay();
      setStatus("Waiting for a Cobuilt call");
      return;
    case "ptr":
      if (m.off) return toOverlay({ type: "ptr", who: cleanId(m.who), off: true });
      if (!num01(m.x) || !num01(m.y)) return;
      return toOverlay({ type: "ptr", who: cleanId(m.who), name: cleanName(m.name), color: cleanColor(m.c), x: m.x, y: m.y });
    case "ink": {
      if (!Array.isArray(m.pts)) return;
      const pts = m.pts.filter((p) => Array.isArray(p) && p.length === 2 && num01(p[0]) && num01(p[1])).slice(0, 400);
      return toOverlay({
        type: "ink",
        key: `${cleanId(m.who)}:${cleanId(m.id)}`,
        color: cleanColor(m.c),
        pts,
        shape: m.shape === "arrow" || m.shape === "box" ? m.shape : "free",
        replace: Boolean(m.replace),
        done: Boolean(m.done),
      });
    }
    case "ink-clear":
      return toOverlay({ type: "clear" });
    case "ink-undo":
      return toOverlay({ type: "undo", key: `${cleanId(m.who)}:${cleanId(m.id)}` });
  }
}

function send(obj) {
  try {
    if (client && client.readyState === 1) client.send(JSON.stringify(obj));
  } catch {}
}

// ---------- local server (this computer only) ----------

function startServer(i = 0) {
  if (i >= PORTS.length) {
    setStatus("Couldn't start (ports busy). Restart your computer and try again.");
    return;
  }
  const server = http.createServer((req, res) => {
    // A tiny "are you there?" answer for the Cobuilt page, only to Cobuilt.
    const origin = req.headers.origin || "";
    if (ALLOWED_ORIGINS.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Private-Network", "true");
      res.setHeader("Vary", "Origin");
    }
    if (TEST && req.url === "/capture") {
      // tests only: a picture of what the overlay is drawing right now
      if (!overlay || overlay.isDestroyed()) return res.end("");
      overlay.webContents.capturePage().then((img) => {
        res.writeHead(200, { "Content-Type": "image/png" });
        res.end(img.toPNG());
      });
      return;
    }
    if (TEST && req.url === "/state") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ visible: Boolean(overlay && !overlay.isDestroyed() && overlay.isVisible()), status, bounds: overlay && !overlay.isDestroyed() ? overlay.getBounds() : null }));
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "Access-Control-Allow-Methods": "GET", "Access-Control-Allow-Headers": "content-type" });
      return res.end();
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ app: "cobuilt-marks", version: app.getVersion() }));
  });
  const wss = new WebSocketServer({
    server,
    maxPayload: 64 * 1024,
    verifyClient: ({ origin }) => ALLOWED_ORIGINS.has(origin),
  });
  wss.on("connection", (ws) => {
    // The newest Cobuilt tab wins (e.g. after a refresh).
    if (client && client !== ws) {
      try {
        client.close();
      } catch {}
    }
    client = ws;
    setStatus("Connected to Cobuilt");
    ws.on("message", (data) => handle(String(data)));
    ws.on("close", () => {
      if (client === ws) {
        client = null;
        share = null;
        hideOverlay();
        setStatus("Waiting for a Cobuilt call");
      }
    });
  });
  server.once("error", () => startServer(i + 1));
  server.listen(PORTS[i], "127.0.0.1", () => {
    port = PORTS[i];
    if (TEST) console.log(`LISTENING ${port}`);
  });
}

// ---------- tray ----------

function setStatus(s) {
  status = s;
  buildMenu();
}

function buildMenu() {
  if (!tray) return;
  const displays = screen.getAllDisplays();
  const items = [
    { label: "Cobuilt Marks", enabled: false },
    { label: status, enabled: false },
    { type: "separator" },
  ];
  if (displays.length > 1) {
    items.push({
      label: "Show marks on",
      submenu: [
        { label: "The screen I'm sharing (automatic)", type: "radio", checked: pickedDisplayId == null, click: () => pickDisplay(null) },
        ...displays.map((d, i) => ({
          label: `Screen ${i + 1} (${d.size.width}×${d.size.height})${d.id === screen.getPrimaryDisplay().id ? " · main" : ""}`,
          type: "radio",
          checked: pickedDisplayId === d.id,
          click: () => pickDisplay(d.id),
        })),
      ],
    });
  }
  items.push(
    { label: "Show a test mark", click: testMark },
    {
      label: "Start when my computer starts",
      type: "checkbox",
      checked: app.getLoginItemSettings().openAtLogin,
      click: (it) => app.setLoginItemSettings({ openAtLogin: it.checked }),
    },
    { label: "Open Cobuilt", click: () => shell.openExternal("https://cobuilt.app") },
    { type: "separator" },
    { label: "Quit Cobuilt Marks", click: () => app.quit() }
  );
  tray.setContextMenu(Menu.buildFromTemplate(items));
  tray.setToolTip(`Cobuilt Marks: ${status}`);
}

function pickDisplay(id) {
  pickedDisplayId = id;
  const wasVisible = overlay && !overlay.isDestroyed() && overlay.isVisible();
  if (wasVisible) showOverlay();
  buildMenu();
}

function testMark() {
  showOverlay();
  const send = (m) => setTimeout(() => toOverlay(m), 300);
  send({ type: "ptr", who: "test", name: "Test pointer", color: COLORS[0], x: 0.5, y: 0.45 });
  send({ type: "ink", key: "test:1", color: COLORS[1], shape: "box", pts: [[0.4, 0.38], [0.6, 0.56]], replace: true, done: true });
  setTimeout(() => {
    toOverlay({ type: "ptr", who: "test", off: true });
    if (!share) setTimeout(hideOverlay, 7000);
  }, 3000);
}

// ---------- start ----------

app.whenReady().then(() => {
  if (process.platform === "darwin" && app.dock) app.dock.hide();
  const icon = nativeImage.createFromPath(path.join(__dirname, "assets", process.platform === "darwin" ? "trayTemplate.png" : "tray.png"));
  if (process.platform === "darwin") icon.setTemplateImage(true);
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.on("click", () => tray.popUpContextMenu());
  buildMenu();
  startServer();
  screen.on("display-added", buildMenu);
  screen.on("display-removed", () => {
    buildMenu();
    if (overlay && share) showOverlay();
  });
  // First run: tell Cobuilt in the browser that this computer has the app, so it connects
  // when you share (and never asks other people's browsers to look for it).
  const flag = path.join(app.getPath("userData"), "welcomed");
  const fs = require("fs");
  if (!TEST && !fs.existsSync(flag)) {
    try {
      fs.writeFileSync(flag, "1");
    } catch {}
    shell.openExternal("https://cobuilt.app/marks/ready");
    app.setLoginItemSettings({ openAtLogin: true });
  }
});

// Keep running in the tray when windows close.
app.on("window-all-closed", (e) => e.preventDefault());
