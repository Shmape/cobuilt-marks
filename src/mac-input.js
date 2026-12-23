// Mac mouse and keyboard, on top of the small native piece in native/mac-input.c.
// Keys come as browser key codes ("KeyA", "ShiftLeft"), the same names Cobuilt sends.
"use strict";

const path = require("path");

const SHIFT = 0x20002, CONTROL = 0x40001, OPTION = 0x80020, COMMAND = 0x100008;
const MOD_FLAG = {
  ShiftLeft: SHIFT, ShiftRight: 0x20004, ControlLeft: CONTROL, ControlRight: 0x42000,
  AltLeft: OPTION, AltRight: 0x80040, MetaLeft: COMMAND, MetaRight: 0x100010,
};
// Apple's numbers for each key (HIToolbox/Events.h)
const VK = {
  KeyA: 0x00, KeyS: 0x01, KeyD: 0x02, KeyF: 0x03, KeyH: 0x04, KeyG: 0x05, KeyZ: 0x06, KeyX: 0x07, KeyC: 0x08, KeyV: 0x09,
  IntlBackslash: 0x0a, KeyB: 0x0b, KeyQ: 0x0c, KeyW: 0x0d, KeyE: 0x0e, KeyR: 0x0f, KeyY: 0x10, KeyT: 0x11,
  Digit1: 0x12, Digit2: 0x13, Digit3: 0x14, Digit4: 0x15, Digit6: 0x16, Digit5: 0x17, Equal: 0x18, Digit9: 0x19, Digit7: 0x1a,
  Minus: 0x1b, Digit8: 0x1c, Digit0: 0x1d, BracketRight: 0x1e, KeyO: 0x1f, KeyU: 0x20, BracketLeft: 0x21, KeyI: 0x22, KeyP: 0x23,
  Enter: 0x24, KeyL: 0x25, KeyJ: 0x26, Quote: 0x27, KeyK: 0x28, Semicolon: 0x29, Backslash: 0x2a, Comma: 0x2b, Slash: 0x2c,
  KeyN: 0x2d, KeyM: 0x2e, Period: 0x2f, Tab: 0x30, Space: 0x31, Backquote: 0x32, Backspace: 0x33, Escape: 0x35,
  MetaRight: 0x36, MetaLeft: 0x37, ShiftLeft: 0x38, AltLeft: 0x3a, ControlLeft: 0x3b, ShiftRight: 0x3c, AltRight: 0x3d, ControlRight: 0x3e,
  NumpadDecimal: 0x41, NumpadMultiply: 0x43, NumpadAdd: 0x45, NumpadDivide: 0x4b, NumpadEnter: 0x4c, NumpadSubtract: 0x4e, NumpadEqual: 0x51,
  Numpad0: 0x52, Numpad1: 0x53, Numpad2: 0x54, Numpad3: 0x55, Numpad4: 0x56, Numpad5: 0x57, Numpad6: 0x58, Numpad7: 0x59, Numpad8: 0x5b, Numpad9: 0x5c,
  F5: 0x60, F6: 0x61, F7: 0x62, F3: 0x63, F8: 0x64, F9: 0x65, F11: 0x67, F10: 0x6d, F12: 0x6f, F4: 0x76, F2: 0x78, F1: 0x7a,
  Insert: 0x72, Home: 0x73, PageUp: 0x74, Delete: 0x75, End: 0x77, PageDown: 0x79,
  ArrowLeft: 0x7b, ArrowRight: 0x7c, ArrowDown: 0x7d, ArrowUp: 0x7e,
};
// event numbers: [down, up, dragged, button]
const BUTTON = { left: [1, 2, 6, 0], right: [3, 4, 7, 1], middle: [25, 26, 27, 2] };
const MOVED = 5;

/** null when the native piece isn't there (running from the source without building it). */
function load() {
  let native = null;
  // in the built app it sits beside the app's code; when run from the source, in src/native
  for (const dir of [process.resourcesPath, path.join(__dirname, "native")]) {
    try {
      if (dir && !native) native = require(path.join(dir, "mac-input.node"));
    } catch {}
  }
  if (!native) return null;
  const mods = new Set(); // Shift, Cmd… held right now
  const keys = new Set();
  let button = null; // the mouse button held right now
  let click = { t: 0, x: 0, y: 0, b: "", n: 0 };
  const flags = () => [...mods].reduce((a, k) => a | MOD_FLAG[k], 0);
  const io = {
    move(p) {
      if (button) native.mouse(BUTTON[button][2], p.x, p.y, BUTTON[button][3], click.n, flags());
      else native.mouse(MOVED, p.x, p.y, 0, 0, flags());
    },
    down(b, p) {
      const now = Date.now();
      const again = click.b === b && now - click.t < 500 && Math.abs(click.x - p.x) <= 5 && Math.abs(click.y - p.y) <= 5;
      click = { t: now, x: p.x, y: p.y, b, n: again ? Math.min(3, click.n + 1) : 1 }; // 2 = double-click
      button = b;
      native.mouse(BUTTON[b][0], p.x, p.y, BUTTON[b][3], click.n, flags());
    },
    up(b, p) {
      native.mouse(BUTTON[b][1], p.x, p.y, BUTTON[b][3], click.n || 1, flags());
      if (button === b) button = null;
    },
    scroll(dx, dy) {
      native.scroll(dx, dy, flags());
    },
    /** false = this Mac has no such key */
    key(code, isDown) {
      if (!(code in VK)) return false;
      if (MOD_FLAG[code]) {
        if (isDown) mods.add(code);
        else mods.delete(code);
      } else if (isDown) keys.add(code);
      else keys.delete(code);
      native.key(VK[code], isDown ? 1 : 0, flags());
      return true;
    },
    where: () => native.where(),
    held: () => ({ mods: [...mods], keys: [...keys], button }),
    /** let go of everything, so nothing stays stuck */
    release() {
      if (button) {
        const p = native.where();
        io.up(button, p);
      }
      for (const k of [...keys]) io.key(k, false);
      for (const k of [...mods]) io.key(k, false);
    },
  };
  return io;
}

module.exports = { load, VK };
