// Remote control: someone in the call moves the mouse, clicks, scrolls and types on this computer,
// only after the person sharing clicked "Allow" in Cobuilt, and only until either side stops it.
//
// Windows input goes through libnut (the native part of nut.js; prebuilt, no compiler needed).
// Mac input goes through our own small piece (mac-input.js, native/mac-input.c), because libnut
// leaves Shift / Cmd / Ctrl stuck down on a Mac. macOS asks once for Accessibility permission
// (System Settings > Privacy & Security > Accessibility > Cobuilt Marks).
"use strict";

const path = require("path");
const { screen, systemPreferences, clipboard } = require("electron");

// Tests write down what would be done instead of doing it, unless they run on a real computer.
const TEST = process.env.COBUILT_MARKS_TEST === "1" && process.env.COBUILT_MARKS_INPUT !== "1";
const IS_MAC = process.platform === "darwin";

// ---------- native input ----------

let lib = null;
let mac = null; // our own Mac input (null on Windows and in tests that only write things down)
let libError = "";
const testLog = []; // tests: what we would have done

function loadLib() {
  if (lib || libError) return lib;
  if (TEST) {
    const rec = (name) => (...args) => {
      testLog.push([name, ...args]);
      if (testLog.length > 500) testLog.shift();
    };
    lib = {
      moveMouse: rec("move"),
      dragMouse: rec("drag"),
      mouseToggle: rec("button"),
      scrollMouse: rec("scroll"),
      keyToggle: rec("key"),
      setMouseDelay: () => {},
      setKeyboardDelay: () => {},
    };
    return lib;
  }
  if (IS_MAC) {
    mac = require("./mac-input").load();
    if (mac) return (lib = {});
  }
  try {
    const pkg = IS_MAC ? "@nut-tree-fork/libnut-darwin" : "@nut-tree-fork/libnut-win32";
    const dir = path.dirname(require.resolve(`${pkg}/package.json`)).replace("app.asar", "app.asar.unpacked");
    lib = require(path.join(dir, "build", "Release", "libnut.node"));
    lib.setMouseDelay(0);
    lib.setKeyboardDelay(0);
  } catch (e) {
    libError = String((e && e.message) || e);
  }
  return lib;
}

// ---------- keys (browser KeyboardEvent.code -> libnut key name) ----------

const CODE_TO_KEY = {
  Enter: "enter", NumpadEnter: "enter", Backspace: "backspace", Tab: "tab", Escape: "escape", Space: "space",
  Delete: "delete", Insert: "insert", Home: "home", End: "end", PageUp: "pageup", PageDown: "pagedown",
  ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
  Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";", Quote: "'",
  Comma: ",", Period: ".", Slash: "/", Backquote: "`",
  NumpadAdd: "add", NumpadSubtract: "subtract", NumpadMultiply: "multiply", NumpadDivide: "divide", NumpadDecimal: ".",
  // The input module calls the Cmd / Windows key "cmd" ("command" is an error there: until 1.5 no
  // Cmd shortcut and no paste reached a Mac).
  ShiftLeft: "shift", ShiftRight: "shift", ControlLeft: "control", ControlRight: "control",
  AltLeft: "alt", AltRight: "alt", MetaLeft: "cmd", MetaRight: "cmd",
};
const MODS = new Set(["shift", "control", "alt", "cmd"]);

function keyName(code) {
  if (typeof code !== "string" || code.length > 20) return null;
  if (CODE_TO_KEY[code]) return CODE_TO_KEY[code];
  let m = /^Key([A-Z])$/.exec(code);
  if (m) return m[1].toLowerCase();
  m = /^Digit([0-9])$/.exec(code);
  if (m) return m[1];
  m = /^Numpad([0-9])$/.exec(code);
  if (m) return m[1]; // the plain digit: number-pad keys do something else here when Num Lock is off
  m = /^F([1-9]|1[0-2])$/.exec(code);
  if (m) return `f${m[1]}`;
  return null;
}

// ---------- session ----------

let session = null; // { who, name, viewerMac, display, held: Set<string>, buttons: Set<string> }

function canControl() {
  if (TEST) return { ok: true };
  if (!loadLib()) return { ok: false, reason: "unsupported", detail: libError };
  if (IS_MAC && !systemPreferences.isTrustedAccessibilityClient(false)) {
    systemPreferences.isTrustedAccessibilityClient(true); // shows macOS's own "allow" prompt
    return { ok: false, reason: "permission" };
  }
  return { ok: true };
}

function start({ who, name, viewerMac, display }) {
  const check = canControl();
  if (!check.ok) return check;
  loadLib();
  stop(); // one controller at a time
  session = { who, name, viewerMac: Boolean(viewerMac), display, held: new Set(), buttons: new Set() };
  return { ok: true };
}

// Let go of everything the controller was holding, so no key or button stays stuck.
function releaseAll() {
  if (!session || !lib) return;
  if (mac) {
    mac.release();
    session.buttons.clear();
    session.held.clear();
    return;
  }
  for (const b of session.buttons) {
    try {
      lib.mouseToggle("up", b);
    } catch {}
  }
  for (const k of session.held) {
    try {
      lib.keyToggle(k, "up");
    } catch {}
  }
  session.buttons.clear();
  session.held.clear();
}

function stop() {
  releaseAll();
  session = null;
}

const active = () => Boolean(session);
const who = () => session && { who: session.who, name: session.name };

function setDisplay(display) {
  if (session) session.display = display;
}

// 0..1 of the shared screen -> this computer's mouse coordinates
function toScreen(x, y) {
  const b = session.display.bounds;
  const p = { x: Math.round(b.x + Math.min(1, Math.max(0, x)) * (b.width - 1)), y: Math.round(b.y + Math.min(1, Math.max(0, y)) * (b.height - 1)) };
  // Windows: the mouse works in real pixels; Electron gives screen sizes in scaled units.
  if (process.platform === "win32" && screen.dipToScreenPoint) return screen.dipToScreenPoint(p);
  return p;
}

const fin = (n) => typeof n === "number" && Number.isFinite(n);

// Move the mouse. On a Mac, moving while a button is held must be sent as a DRAG, or apps never see
// it (selecting text, dragging files or windows, moving sliders did nothing before 1.4).
function moveTo(p) {
  const held = session && session.buttons.size ? [...session.buttons][0] : null;
  if (IS_MAC && held && lib.dragMouse) {
    try {
      if (held === "left") lib.dragMouse(p.x, p.y);
      else lib.dragMouse(p.x, p.y, held);
      return;
    } catch {
      // older input module: fall back to a plain move
    }
  }
  lib.moveMouse(p.x, p.y);
}
const BTN = { 0: "left", 1: "middle", 2: "right" };

// The other person's Ctrl shortcuts become Cmd shortcuts on a Mac (and back), like Zoom does.
function mapMod(k) {
  if (!session || session.viewerMac === IS_MAC) return k;
  if (k === "control") return "cmd";
  if (k === "cmd") return "control";
  return k;
}

// The same events on a Mac, through our own input piece.
const SWAP = { ControlLeft: "MetaLeft", ControlRight: "MetaRight", MetaLeft: "ControlLeft", MetaRight: "ControlRight" };
function macEvent(ev) {
  switch (ev.t) {
    case "m":
      if (fin(ev.x) && fin(ev.y)) mac.move(toScreen(ev.x, ev.y));
      return;
    case "d":
    case "u": {
      const b = BTN[ev.b];
      if (!b) return;
      const p = fin(ev.x) && fin(ev.y) ? toScreen(ev.x, ev.y) : mac.where();
      if (ev.t === "d") mac.down(b, p);
      else mac.up(b, p);
      return;
    }
    case "w": {
      if (!fin(ev.dx) || !fin(ev.dy)) return;
      const c = (n) => Math.max(-600, Math.min(600, Math.round(n)));
      mac.scroll(c(-ev.dx), c(-ev.dy));
      return;
    }
    case "k":
      if (typeof ev.code !== "string" || ev.code.length > 20) return;
      // someone on Windows presses Ctrl+C: here that is Cmd+C
      mac.key(session.viewerMac ? ev.code : SWAP[ev.code] || ev.code, Boolean(ev.d));
      return;
    case "paste": {
      if (typeof ev.text !== "string" || !ev.text || ev.text.length > 20000) return;
      clipboard.writeText(ev.text);
      const holding = mac.held().mods.some((k) => k.startsWith("Meta"));
      if (!holding) mac.key("MetaLeft", true);
      mac.key("KeyV", true);
      mac.key("KeyV", false);
      if (!holding) mac.key("MetaLeft", false);
      return;
    }
    case "release":
      releaseAll();
      return;
  }
}

function event(ev) {
  if (!session || !lib || !ev || typeof ev.t !== "string") return;
  try {
    if (mac) return macEvent(ev);
    switch (ev.t) {
      case "m": // move
        if (!fin(ev.x) || !fin(ev.y)) return;
        moveTo(toScreen(ev.x, ev.y));
        return;
      case "d": // button down / up (with where)
      case "u": {
        const b = BTN[ev.b];
        if (!b) return;
        if (fin(ev.x) && fin(ev.y)) moveTo(toScreen(ev.x, ev.y));
        if (ev.t === "d") {
          lib.mouseToggle("down", b);
          session.buttons.add(b);
        } else {
          lib.mouseToggle("up", b);
          session.buttons.delete(b);
        }
        return;
      }
      case "w": {
        // wheel: browser deltas are "down/right is positive"; the OS wants "up is positive"
        if (!fin(ev.dx) || !fin(ev.dy)) return;
        const c = (n) => Math.max(-600, Math.min(600, Math.round(n)));
        lib.scrollMouse(c(-ev.dx), c(-ev.dy));
        return;
      }
      case "k": {
        let k = keyName(ev.code);
        if (!k) return;
        k = mapMod(k);
        const down = Boolean(ev.d);
        if (MODS.has(k)) {
          lib.keyToggle(k, down ? "down" : "up");
          if (down) session.held.add(k);
          else session.held.delete(k);
          return;
        }
        const mods = [...session.held].filter((x) => MODS.has(x));
        lib.keyToggle(k, down ? "down" : "up", mods);
        if (down) session.held.add(k);
        else session.held.delete(k);
        return;
      }
      case "paste": {
        // The other person pasted: put their text on this computer's clipboard, then Cmd/Ctrl+V.
        if (typeof ev.text !== "string" || !ev.text || ev.text.length > 20000) return;
        if (TEST) testLog.push(["clipboard", ev.text]);
        else clipboard.writeText(ev.text);
        const paste = [IS_MAC ? "cmd" : "control"];
        lib.keyToggle("v", "down", paste);
        lib.keyToggle("v", "up", paste);
        return;
      }
      case "release":
        releaseAll();
        return;
    }
  } catch {
    // a key this computer doesn't have, etc.: skip it
  }
}

// Startup check used by the build: can this computer's copy load the input module?
function selfTest() {
  const l = loadLib();
  let mouse = null;
  try {
    mouse = mac ? mac.where() : l && l.getMousePos ? l.getMousePos() : null;
  } catch (e) {
    mouse = String(e);
  }
  return { loaded: Boolean(l), mac: Boolean(mac), error: libError, mouse };
}

module.exports = { start, stop, event, active, who, setDisplay, keyName, testLog, selfTest };
