// Cobuilt Marks: while you share your screen in a Cobuilt call, the pointers, arrows and drawings
// people make on your screen show up right on your real desktop, on top of every app.
//
// How it works: this app listens only on this computer (127.0.0.1). The Cobuilt tab you're sharing
// from connects to it and passes on the marks it already receives. A see-through window covers the
// screen you're sharing and draws them. That window never takes clicks (they go to the app below)
// and is hidden from screen sharing, so your guests don't see the marks twice.
//
// Draw mode (1.5): the person sharing can draw on their own screen too. A shortcut (or the tray, or
// a button in Cobuilt) puts a second see-through window on top that DOES take the mouse and shows
// the tools; what you draw goes to the marks window (so you see it) and to Cobuilt (so everyone in
// the call sees it). Esc, Done, clicking another app, the share ending or a minute without drawing
// gives the mouse back.
"use strict";

const { app, BrowserWindow, Tray, Menu, screen, nativeImage, shell, globalShortcut, ipcMain } = require("electron");
const path = require("path");
const http = require("http");
const { WebSocketServer } = require("ws");
const control = require("./control");
const updates = require("./updates");

const PORTS = [47811, 47812, 47813, 47814, 47815];
const ALLOWED_ORIGINS = new Set([
  "https://cobuilt.app",
  "https://www.cobuilt.app",
  "https://matan-meet.vercel.app",
]);
const TEST = process.env.COBUILT_MARKS_TEST === "1";
if (TEST) ALLOWED_ORIGINS.add("http://localhost:3100");
// Our windows are kept out of screen shares. Tests turn that off to see them, unless they check it.
const HIDE = !TEST || process.env.COBUILT_MARKS_HIDE === "1";

const COLORS = ["#34d399", "#f472b6", "#60a5fa", "#fbbf24", "#a78bfa", "#f87171", "#22d3ee"];

let tray = null;
let overlay = null;
let overlayDisplayId = null;
let port = null;
let client = null; // the Cobuilt tab that is sharing (one at a time)
let share = null; // { surface, w, h, name }
let status = "Waiting for a Cobuilt call";
let pickedDisplayId = null; // chosen in the tray when the computer has several screens
let drawWin = null; // draw mode's window (takes the mouse, shows the tools)
let drawing = false;
let drawStartedAt = 0;
let drawTimer = null;
let drawKeyOn = false;
let myColor = null; // the sharer's pen color (Cobuilt tells us theirs; the toolbar can change it)
const DRAW_KEY = "Alt+Shift+D";
const DRAW_LABEL = process.platform === "darwin" ? "⌥⇧D" : "Alt+Shift+D";
const keysSeen = {}; // tests only
const DRAW_IDLE = Number(process.env.COBUILT_MARKS_DRAW_IDLE) || 60000; // no drawing for this long: mouse back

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
  // Keep the marks out of the screen share itself, so guests don't see them twice. (Before the
  // click-through below: older Windows versions refuse it on a click-through window.)
  if (HIDE) overlay.setContentProtection(true);
  overlay.setIgnoreMouseEvents(true); // clicks go straight through to your apps
  overlay.setAlwaysOnTop(true, "screen-saver");
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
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

// ---------- draw mode: the person sharing draws on their own screen ----------

const entireScreen = () => Boolean(share && (share.surface === "monitor" || share.surface === ""));

function ensureDrawWin() {
  const d = displayForShare();
  if (drawWin && !drawWin.isDestroyed()) {
    drawWin.setBounds(d.bounds);
    return drawWin;
  }
  drawWin = new BrowserWindow({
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
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    focusable: true, // it has to take the mouse and the Esc key
    acceptFirstMouse: true, // Mac: the first click draws instead of only waking the window
    enableLargerThanScreen: true,
    webPreferences: { preload: path.join(__dirname, "draw-preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  drawWin.setAlwaysOnTop(true, "screen-saver");
  drawWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // The tools are only for you: guests see your lines through Cobuilt, not this window.
  if (HIDE) drawWin.setContentProtection(true);
  drawWin.setBounds(d.bounds);
  drawWin.loadFile(path.join(__dirname, "draw.html"));
  // Clicking another app (or switching to it) means "back to work": give the mouse back.
  drawWin.on("blur", () => {
    if (drawing && Date.now() - drawStartedAt > 800 && process.env.COBUILT_MARKS_KEEP_ON_BLUR !== "1") stopDraw();
  });
  drawWin.on("closed", () => {
    drawWin = null;
    if (drawing) stopDraw();
  });
  return drawWin;
}

function armDrawTimer() {
  clearTimeout(drawTimer);
  drawTimer = setTimeout(stopDraw, DRAW_IDLE);
}

function startDraw(color) {
  if (drawing) return true;
  // Only while an entire screen is shared, and not while someone controls the computer.
  if (!entireScreen() || control.active()) return false;
  if (!overlay || overlay.isDestroyed()) showOverlay();
  if (COLORS.includes(color)) myColor = color;
  drawing = true;
  drawStartedAt = Date.now();
  const w = ensureDrawWin();
  const go = () => {
    if (!drawing) return;
    w.webContents.send("draw", { type: "start", color: myColor || COLORS[0] });
    w.show();
    w.focus();
  };
  if (w.webContents.isLoading()) w.webContents.once("did-finish-load", go);
  else go();
  armDrawTimer();
  // Esc works even if the drawing window didn't get the keyboard (a Mac doesn't always give it).
  try {
    globalShortcut.register("Escape", stopDraw);
  } catch {}
  setStatus(`Drawing on your screen (Esc or ${DRAW_LABEL} to stop)`);
  send({ type: "draw", on: true });
  return true;
}

function stopDraw() {
  if (!drawing) return;
  drawing = false;
  clearTimeout(drawTimer);
  try {
    globalShortcut.unregister("Escape");
  } catch {}
  if (drawWin && !drawWin.isDestroyed()) drawWin.hide();
  send({ type: "draw", on: false });
  if (share) setStatus(`Showing marks on your screen${share.name ? ` (${share.name}'s call)` : ""}`);
  else buildMenu();
}

const toggleDraw = () => (drawing ? stopDraw() : startDraw());

// The shortcut is only taken while an entire screen is being shared (it would otherwise take
// Alt+Shift+D away from every other app all day).
function setDrawKey(on) {
  if (on === drawKeyOn) return;
  try {
    if (on) drawKeyOn = globalShortcut.register(DRAW_KEY, toggleDraw);
    else {
      globalShortcut.unregister(DRAW_KEY);
      drawKeyOn = false;
    }
  } catch {
    drawKeyOn = false;
  }
}

// Strokes and toolbar clicks from the draw window: show them on the marks overlay (so the sharer
// sees them, and they fade like everyone else's) and pass them to Cobuilt for the people in the call.
ipcMain.on("draw", (e, m) => {
  if (!drawing || !drawWin || drawWin.isDestroyed() || e.sender !== drawWin.webContents || !m || typeof m.type !== "string") return;
  armDrawTimer();
  if (m.type === "ink") {
    if (!Array.isArray(m.pts)) return;
    const pts = m.pts.filter((p) => Array.isArray(p) && p.length === 2 && num01(p[0]) && num01(p[1])).slice(0, 400);
    const id = cleanId(m.id).replace(/[^a-z0-9]/gi, "").slice(0, 24);
    if (!id) return;
    const shape = m.shape === "arrow" || m.shape === "box" ? m.shape : "free";
    const c = cleanColor(m.c || myColor);
    myColor = c;
    const ink = { color: c, pts, shape, replace: Boolean(m.replace), done: Boolean(m.done) };
    toOverlay({ type: "ink", key: `me:${id}`, ...ink });
    send({ type: "my-ink", id, pts, shape, replace: ink.replace, done: ink.done, c });
  } else if (m.type === "undo") {
    const id = cleanId(m.id).replace(/[^a-z0-9]/gi, "").slice(0, 24);
    toOverlay({ type: "undo", key: `me:${id}` });
    send({ type: "my-undo", id });
  } else if (m.type === "clear") {
    toOverlay({ type: "clear" });
    send({ type: "my-clear" });
  } else if (m.type === "color") myColor = cleanColor(m.c);
  else if (m.type === "stop") stopDraw();
});

// ---------- remote control banner (top of the shared screen, hidden from the share) ----------

let banner = null;
const STOP_KEY = "Shift+Escape";

let asking = null; // { who, name } waiting for Allow / Deny on the banner

function showBanner(name, mode = "on", who = "") {
  const d = displayForShare();
  const w = 440;
  const h = 60;
  if (!banner || banner.isDestroyed()) {
    banner = new BrowserWindow({
      width: w,
      height: h,
      transparent: true,
      backgroundColor: "#00000000",
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      focusable: true,
      show: false,
      webPreferences: { preload: path.join(__dirname, "banner-preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    banner.setAlwaysOnTop(true, "screen-saver");
    banner.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // Only you see it: the person in control doesn't see a Stop button they could click.
    if (HIDE) banner.setContentProtection(true);
    banner.loadFile(path.join(__dirname, "banner.html"));
    banner.on("closed", () => (banner = null));
  }
  banner.setBounds({ x: Math.round(d.bounds.x + (d.bounds.width - w) / 2), y: d.bounds.y + 8, width: w, height: h });
  const go = () => {
    banner.webContents.send("banner", { name, mode, who });
    banner.showInactive();
  };
  if (banner.webContents.isLoading()) banner.webContents.once("did-finish-load", go);
  else go();
}

function hideBanner() {
  if (banner && !banner.isDestroyed()) banner.hide();
}

ipcMain.on("rc-stop-click", () => stopControl(true));
ipcMain.on("rc-answer-click", (_e, a) => {
  if (!asking || !a || a.who !== asking.who) return;
  const allow = Boolean(a.allow);
  asking = null;
  if (!allow && !control.active()) hideBanner();
  send({ type: "rc-answer", who: a.who, allow });
});

function stopControl(byMe) {
  if (!control.active()) return;
  const c = control.who();
  if (c) toOverlay({ type: "ptr", who: `rc:${c.who}`, off: true });
  control.stop();
  hideBanner();
  try {
    globalShortcut.unregister(STOP_KEY);
  } catch {}
  if (byMe) send({ type: "rc-stopped" });
  if (share) setStatus(`Showing marks on your screen${share.name ? ` (${share.name}'s call)` : ""}`);
  else buildMenu();
}

function startControl(m) {
  if (!share || !(share.surface === "monitor" || share.surface === "")) {
    return send({ type: "rc-error", reason: "not-entire-screen" });
  }
  const name = cleanName(m.name) || "Someone";
  stopDraw(); // someone else is about to move the mouse
  const r = control.start({ who: cleanId(m.who), name, viewerMac: Boolean(m.mac), display: displayForShare() });
  if (!r.ok) return send({ type: "rc-error", reason: r.reason });
  asking = null;
  showBanner(name, "on");
  try {
    globalShortcut.register(STOP_KEY, () => stopControl(true));
  } catch {}
  setStatus(`${name} is controlling your screen`);
  send({ type: "rc-on" });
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
      return send({
        type: "hello",
        app: "cobuilt-marks",
        version: app.getVersion(),
        displays: screen.getAllDisplays().length,
        update: updates.state.available || null,
        draw: DRAW_LABEL, // this version lets the sharer draw on their own screen (the shortcut's name)
      });
    case "share": {
      share = {
        surface: typeof m.surface === "string" ? m.surface : "",
        w: Number(m.w) || 0,
        h: Number(m.h) || 0,
        name: cleanName(m.name),
      };
      if (COLORS.includes(m.c)) myColor = m.c;
      if (share.surface === "monitor" || share.surface === "") {
        control.setDisplay(displayForShare());
        showOverlay();
        setDrawKey(true);
        if (!drawing) setStatus(`Showing marks on your screen${share.name ? ` (${share.name}'s call)` : ""}`);
        send({ type: "status", showing: true });
      } else {
        stopControl(true);
        stopDraw();
        setDrawKey(false);
        hideOverlay();
        setStatus("Share your entire screen to see marks here");
        send({ type: "status", showing: false, reason: "not-entire-screen" });
      }
      return;
    }
    case "share-stop":
      stopControl(false);
      stopDraw();
      setDrawKey(false);
      asking = null;
      hideBanner();
      share = null;
      hideOverlay();
      setStatus("Waiting for a Cobuilt call");
      return;
    // The sharer pressed "Draw on my screen" in Cobuilt (same as the shortcut or the tray).
    case "draw-start":
      if (!startDraw(m.c)) send({ type: "draw", on: false, reason: !entireScreen() ? "not-entire-screen" : "controlled" });
      return;
    case "draw-stop":
      return stopDraw();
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
    // Remote control. The Cobuilt tab only sends these after the sharer clicked "Allow".
    case "rc-start":
      return startControl(m);
    case "rc": {
      control.event(m.ev);
      // A name tag follows the mouse on your screen, so you can see who is moving it.
      const e = m.ev || {};
      const c = control.who();
      if (c && (e.t === "m" || e.t === "d") && num01(e.x) && num01(e.y)) {
        toOverlay({ type: "ptr", who: `rc:${c.who}`, name: `${c.name} (in control)`, color: "#38bdf8", x: e.x, y: e.y });
      }
      return;
    }
    case "rc-stop":
      return stopControl(false);
    case "rc-ask": // someone asked; the sharer answers right on their screen
      if (!share || control.active()) return;
      asking = { who: cleanId(m.who), name: cleanName(m.name) || "Someone" };
      return showBanner(asking.name, "ask", asking.who);
    case "rc-ask-cancel":
      if (asking && asking.who === cleanId(m.who)) {
        asking = null;
        if (!control.active()) hideBanner();
      }
      return;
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
    if (TEST && req.url && req.url.startsWith("/click-")) {
      // tests only: press a banner button
      const b = req.url.slice(7);
      if (b === "allow" || b === "deny") ipcMain.emit("rc-answer-click", {}, { who: asking ? asking.who : "", allow: b === "allow" });
      if (b === "stop") stopControl(true);
      return res.end("ok");
    }
    if (TEST && req.url && req.url.startsWith("/draw-")) {
      // tests only: draw mode without a real mouse or keyboard
      const [what, arg = ""] = req.url.slice(6).split("?");
      const wc = drawWin && !drawWin.isDestroyed() ? drawWin.webContents : null;
      const mouse = (type, x, y) => wc.sendInputEvent({ type, x, y, button: "left", clickCount: 1, ...(type === "mouseMove" ? { modifiers: ["leftButtonDown"] } : {}) });
      if (what === "capture" && wc) {
        return void wc.capturePage().then((img) => {
          res.writeHead(200, { "Content-Type": "image/png" });
          res.end(img.toPNG());
        });
      }
      if (what === "rect" && wc) {
        const [wx, wy] = drawWin.getPosition();
        return void wc
          .executeJavaScript(`(() => { const r = document.querySelector(${JSON.stringify(decodeURIComponent(arg))}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`)
          .then((r) => res.end(JSON.stringify({ x: wx + r.x, y: wy + r.y })))
          .catch(() => res.end("null"));
      }
      if (what === "toggle") toggleDraw();
      else if (what === "stroke" && wc) {
        // press at 30%,40% of the window, drag to 60%,70%, let go
        const [w, h] = drawWin.getContentSize();
        mouse("mouseDown", Math.round(w * 0.3), Math.round(h * 0.4));
        for (let i = 1; i <= 6; i++) setTimeout(() => mouse("mouseMove", Math.round(w * (0.3 + 0.05 * i)), Math.round(h * (0.4 + 0.05 * i))), i * 30);
        setTimeout(() => mouse("mouseUp", Math.round(w * 0.6), Math.round(h * 0.7)), 260);
      } else if (what === "click" && wc) wc.executeJavaScript(`document.querySelector(${JSON.stringify(decodeURIComponent(arg))}).click()`).catch(() => {});
      else if (what === "key" && wc) {
        wc.sendInputEvent({ type: "keyDown", keyCode: arg || "Escape" });
        wc.sendInputEvent({ type: "keyUp", keyCode: arg || "Escape" });
      }
      return res.end("ok");
    }
    if (TEST && req.url && req.url.startsWith("/keys?")) {
      // tests only: which shortcuts does this computer let an app take, and do they fire?
      const out = {};
      for (const k of decodeURIComponent(req.url.slice(6)).split(",")) {
        try {
          out[k] = globalShortcut.register(k, () => (keysSeen[k] = (keysSeen[k] || 0) + 1));
        } catch (e) {
          out[k] = String(e.message || e);
        }
      }
      return res.end(JSON.stringify(out));
    }
    if (TEST && req.url === "/keys-off") {
      for (const k of Object.keys(keysSeen)) delete keysSeen[k];
      globalShortcut.unregisterAll();
      return res.end("ok");
    }
    if (TEST && req.url === "/state") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(
        JSON.stringify({
          visible: Boolean(overlay && !overlay.isDestroyed() && overlay.isVisible()),
          status,
          bounds: overlay && !overlay.isDestroyed() ? overlay.getBounds() : null,
          control: control.active(),
          banner: Boolean(banner && !banner.isDestroyed() && banner.isVisible()),
          drawing,
          drawWin: Boolean(drawWin && !drawWin.isDestroyed() && drawWin.isVisible()),
          drawFocused: Boolean(drawWin && !drawWin.isDestroyed() && drawWin.isFocused()),
          drawBounds: drawWin && !drawWin.isDestroyed() ? drawWin.getBounds() : null,
          drawKey: drawKeyOn,
          hide: HIDE,
          gpu: app.getGPUFeatureStatus().gpu_compositing,
          electron: process.versions.electron,
          displays: screen.getAllDisplays().map((d) => ({ bounds: d.bounds, scale: d.scaleFactor })),
          asking: asking ? asking.name : null,
          input: control.testLog.slice(-60),
          keysSeen,
        })
      );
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
        stopControl(false);
        stopDraw();
        setDrawKey(false);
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
  if (control.active()) {
    items.push({ label: `Stop remote control (${process.platform === "darwin" ? "⇧⎋" : "Shift+Esc"})`, click: () => stopControl(true) }, { type: "separator" });
  } else if (entireScreen()) {
    items.push({ label: drawing ? "Stop drawing (Esc)" : `Draw on my screen (${DRAW_LABEL})`, click: toggleDraw }, { type: "separator" });
  }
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
    ...(updates.state.available
      ? [
          {
            label: updates.state.ready
              ? `Restart to update (${updates.state.available})`
              : process.platform === "win32"
              ? `Downloading update ${updates.state.available}…`
              : `Update available (${updates.state.available}): download`,
            enabled: process.platform !== "win32" || updates.state.ready,
            click: () => {
              if (!updates.apply(Boolean(share) || control.active())) setStatus("Update will install after your share ends");
            },
          },
          { type: "separator" },
        ]
      : []),
    { label: "Show a test mark", click: testMark },
    // If Cobuilt in your browser doesn't find this app (its first page opened in a different browser),
    // open this in the browser you use for Cobuilt calls.
    { label: "Connect Cobuilt in my browser…", click: () => shell.openExternal("https://cobuilt.app/marks/ready") },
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
  stopDraw();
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
  if (process.env.COBUILT_MARKS_SELFTEST === "1") {
    // Build check: print whether remote control's input module loads here, then quit.
    const r = control.selfTest();
    console.log(`SELFTEST ${JSON.stringify(r)}`);
    if (process.env.COBUILT_MARKS_SELFTEST_OUT) {
      try {
        require("fs").writeFileSync(process.env.COBUILT_MARKS_SELFTEST_OUT, JSON.stringify(r));
      } catch {}
    }
    app.exit(r.loaded ? 0 : 1);
    return;
  }
  if (process.platform === "darwin" && app.dock) app.dock.hide();
  const icon = nativeImage.createFromPath(path.join(__dirname, "assets", process.platform === "darwin" ? "trayTemplate.png" : "tray.png"));
  if (process.platform === "darwin") icon.setTemplateImage(true);
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.on("click", () => tray.popUpContextMenu());
  buildMenu();
  startServer();
  updates.start(buildMenu);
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

app.on("will-quit", () => {
  try {
    control.stop();
    globalShortcut.unregisterAll();
  } catch {}
});

// Keep running in the tray when windows close.
app.on("window-all-closed", (e) => e.preventDefault());
