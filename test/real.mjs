// Cobuilt Marks on a real computer: the real app, a real mouse and keyboard, and real Chrome sharing
// the real screen. GitHub runs it on a Mac and on a Windows PC before every release (build.yml).
// Don't run it on your own computer while you work: it moves the mouse and types.
//
//   APP_BIN=<the built app> node test/real.mjs      (without APP_BIN: runs from the source)
import { spawn, execFileSync } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAC = process.platform === "darwin";
const OUT = path.resolve(process.env.OUT || "real-test");
const APP = "http://127.0.0.1:47811";
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function step(name, good, extra = "", note = false) {
  results.push({ name, ok: Boolean(good), note, extra: String(extra) });
  console.log(`${good ? "ok  " : note ? "note" : "NO  "} ${name}${extra !== "" ? `  [${extra}]` : ""}`);
}
async function group(name, fn) {
  console.log(`\n== ${name}`);
  try {
    await fn();
  } catch (e) {
    step(`${name}: ran to the end`, false, (e && e.stack) || e);
  }
}

// ---------- real mouse and keyboard ----------
const lib = require(path.join(ROOT, "node_modules", "@nut-tree-fork", MAC ? "libnut-darwin" : "libnut-win32", "build", "Release", "libnut.node"));
const mac = MAC ? require(path.join(ROOT, "src", "mac-input.js")).load() : null;
if (MAC && !mac) throw new Error("build the Mac input piece first: npm run native:mac");
if (!MAC) {
  lib.setMouseDelay(0);
  lib.setKeyboardDelay(0);
}
const R = Math.round;
const CODE = { d: "KeyD", s: "KeyS", escape: "Escape", tab: "Tab", alt: "AltLeft", shift: "ShiftLeft", cmd: "MetaLeft", control: "ControlLeft" };
const mouse = {
  move: (x, y) => (mac ? mac.move({ x: R(x), y: R(y) }) : lib.moveMouse(R(x), R(y))),
  down: (x, y) => (mac ? mac.down("left", { x: R(x), y: R(y) }) : lib.mouseToggle("down", "left")),
  up: (x, y) => (mac ? mac.up("left", { x: R(x), y: R(y) }) : lib.mouseToggle("up", "left")),
};
const toggle = (k, down, mods) => (mac ? mac.key(CODE[k], down) : lib.keyToggle(k, down ? "down" : "up", ...(mods ? [mods] : [])));
async function move(x, y) {
  mouse.move(x, y);
  await sleep(40);
}
async function click(x, y) {
  await move(x, y);
  mouse.down(x, y);
  await sleep(50);
  mouse.up(x, y);
  await sleep(180);
}
async function drag(x1, y1, x2, y2, n = 24) {
  await move(x1, y1);
  mouse.down(x1, y1);
  await sleep(40);
  for (let i = 1; i <= n; i++) {
    mouse.move(x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n);
    await sleep(14);
  }
  await sleep(40);
  mouse.up(x2, y2);
  await sleep(200);
}
async function press(key, mods = []) {
  for (const m of mods) toggle(m, true);
  toggle(key, true, mods);
  await sleep(50);
  toggle(key, false, mods);
  for (const m of [...mods].reverse()) toggle(m, false);
  await sleep(120);
}

// ---------- the app ----------
let app = null;
async function startApp(env) {
  const bin = process.env.APP_BIN || require("electron");
  const args = [...(process.env.APP_BIN ? [] : [ROOT]), ...(process.env.APP_ARGS || "").split(" ").filter(Boolean)];
  const log = fs.openSync(path.join(OUT, `app-${env.COBUILT_MARKS_HIDE === "1" ? "hidden" : "visible"}.log`), "w");
  app = spawn(bin, args, { cwd: ROOT, env: { ...process.env, COBUILT_MARKS_TEST: "1", COBUILT_MARKS_INPUT: "1", ...env }, stdio: ["ignore", log, log] });
  app.on("exit", (code, signal) => {
    if (app && app.stopping) return;
    console.log(`!!   the app closed by itself (code ${code}, signal ${signal})`);
    crashReport();
  });
  for (let i = 0; i < 80; i++) {
    try {
      return await state();
    } catch {
      await sleep(250);
    }
  }
  throw new Error("the app did not start");
}
async function stopApp() {
  if (!app) return;
  const done = new Promise((r) => (app.exitCode !== null || app.signalCode ? r() : app.once("exit", r)));
  app.stopping = true;
  app.kill();
  await Promise.race([done, sleep(4000)]);
  app = null;
  await sleep(500);
}
// Mac: the newest crash report, if macOS wrote one
function crashReport() {
  if (!MAC) return;
  setTimeout(() => {
    try {
      const dir = path.join(process.env.HOME, "Library/Logs/DiagnosticReports");
      const f = fs.readdirSync(dir).filter((x) => x.endsWith(".ips")).map((x) => path.join(dir, x)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
      if (!f) return console.log("     no crash report");
      const j = JSON.parse(fs.readFileSync(f, "utf8").split("\n").slice(1).join("\n"));
      const t = j.threads.find((x) => x.triggered) || j.threads[0];
      console.log(`     ${path.basename(f)}: ${JSON.stringify(j.exception)} ${JSON.stringify(j.termination || {})} ${JSON.stringify(j.asi || {})}`);
      for (const fr of t.frames.slice(0, 28)) console.log(`       ${(j.usedImages[fr.imageIndex] || {}).name || "?"} ${fr.symbol || ""}`);
      fs.copyFileSync(f, path.join(OUT, path.basename(f)));
    } catch (e) {
      console.log(`     crash report: ${e.message}`);
    }
  }, 2500);
}
// Windows only: which of the app's windows Windows leaves out of screen pictures (17 = left out, 0 = not).
function windowsInfo(when) {
  if (MAC || !app) return;
  try {
    const out = execFileSync("powershell", ["-NoProfile", "-File", path.join(ROOT, "test", "windows.ps1"), String(app.pid)], { encoding: "utf8" });
    console.log(`     ${when}: ${out.trim().split(/\r?\n/).join("\n     ")}`);
  } catch (e) {
    console.log(`     ${when}: ${e.message}`);
  }
}
const state = async () => (await fetch(`${APP}/state`)).json();
async function until(want, ms = 4000) {
  const t = Date.now();
  let s = await state();
  while (!want(s) && Date.now() - t < ms) {
    await sleep(80);
    s = await state();
  }
  return s;
}
const button = async (sel) => (await fetch(`${APP}/draw-rect?${encodeURIComponent(sel)}`)).json();
const bothWays = async (want) => {
  // the shortcut, pressed on the real keyboard
  await press("d", ["alt", "shift"]);
  const s = await until((x) => x.drawing === want && x.drawWin === want);
  return { s, how: s.drawing === want ? "keys" : "did not react" };
};

// ---------- the browser of the person sharing ----------
const server = http.createServer((q, r) => (r.writeHead(200, { "Content-Type": "text/html" }), r.end(fs.readFileSync(path.join(ROOT, "test", "page.html")))));
await new Promise((r) => server.listen(3100, "localhost", r));
const FEATURES = process.env.CHROME_FEATURES || "";
const browser = await chromium.launch({
  channel: "chrome",
  headless: false,
  args: ["--auto-select-desktop-capture-source=" + (process.env.SCREEN_NAME || "Entire screen"), "--start-maximized", "--window-position=0,0", "--no-first-run", `--disable-features=${process.env.PICKER === "system" ? "" : "UseSCContentSharingPicker,"}Translate`, ...(FEATURES ? [`--enable-features=${FEATURES}`] : [])],
});
const ctx = await browser.newContext({ viewport: null });
const page = await ctx.newPage();
await page.goto("http://localhost:3100/");
await page.bringToFront();
console.log(`${process.platform} ${process.arch}, Chrome ${browser.version()}, screen ${JSON.stringify(lib.getScreenSize())}`);
const say = (m) => page.evaluate((x) => window.say(x), m);
const got = (from = 0) => page.evaluate((n) => window.got.slice(n), from);
const count = () => page.evaluate(() => window.got.length);
const hits = () => page.evaluate(() => Number(document.getElementById("hit").textContent));
let shot = 0;
async function grab(name) {
  const g = await page.evaluate(() => window.grab());
  fs.writeFileSync(path.join(OUT, `${String(++shot).padStart(2, "0")}-${name}.jpg`), Buffer.from(g.jpg, "base64"));
  delete g.jpg;
  return g;
}
// where a thing on the page is on the real screen
async function place(sel) {
  return page.evaluate((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    const o = window.at;
    return { x: r.x + r.width / 2 + o.sx - o.cx, y: r.y + r.height / 2 + o.sy - o.cy, l: r.x + o.sx - o.cx, r: r.right + o.sx - o.cx };
  }, sel);
}
async function share() {
  await page.evaluate(() => (window.shared = null));
  await page.click("#share");
  await page.waitForFunction(() => window.shared, null, { timeout: 15000 });
  return page.evaluate(() => window.shared);
}
const near = (a, b, t) => Math.abs(a - b) <= t;
const seenIn = (p) => p.mid + p.edge + p.top; // pen-colored dots where our windows are (the Dock has colors of its own)
const pageLog = async () => page.evaluate(() => window.log.splice(0).join(" | "));

// ================= 1. windows visible to screenshots, so we can see what the person sees =================
await group("The app on this computer", async () => {
  const s0 = await startApp({ COBUILT_MARKS_HIDE: "0" });
  await page.evaluate(() => window.connect());
  await say({ type: "hello" });
  await sleep(300);
  const hello = (await got()).find((m) => m.type === "hello");
  step("the app starts and answers Cobuilt", hello, hello && `version ${hello.version}, shortcut ${hello.draw}`);
  const { width: W, height: H } = lib.getScreenSize();
  await move(W * 0.4, H * 0.6);
  await move(W * 0.4 + 5, H * 0.6 + 5);
  await sleep(200);
  const seen = await page.evaluate(() => window.at);
  step("the test's mouse is real (the page sees it move)", seen, JSON.stringify(seen));
  const sh = await share();
  step("Chrome shares the entire screen", sh.surface === "monitor", JSON.stringify(sh));
  await say({ type: "share", ...sh, name: "Hostie", c: "#f472b6" });
  const t0 = Date.now();
  const s = await until((x) => x.visible && x.drawKey, 25000);
  console.log(`     marks window up after ${Date.now() - t0} ms, Electron ${s.electron}, drawn by: ${s.gpu}`);
  const d = s.displays[0].bounds;
  step("marks window is up and covers the whole screen (menu bar too)", s.visible && s.bounds && s.bounds.x === d.x && s.bounds.y === d.y && s.bounds.width === d.width && s.bounds.height === d.height, `${JSON.stringify(s.bounds)} of ${JSON.stringify(s.displays)}`);
  step("the draw shortcut is taken while sharing", s.drawKey, s0.drawKey ? "was taken before sharing too" : "");
});

let W, H;
await group("Drawing with the real mouse and keyboard", async () => {
  ({ width: W, height: H } = lib.getScreenSize());
  const b = await place("#hit");
  await click(b.x, b.y);
  const h1 = await hits();
  step("clicks still reach the app below while marks are showing", h1 === 1, h1);
  const clean = await grab("before");
  step("no pen color on the screen before drawing", seenIn(clean.pens.pink) < 60, JSON.stringify(clean.pens.pink));

  let n = await count();
  let { s, how } = await bothWays(true);
  step("Alt+Shift+D on the keyboard starts drawing", s.drawing && s.drawWin && how === "keys", how);
  await sleep(900);
  s = await state();
  step("drawing stays on (nothing else takes over)", s.drawing && s.drawWin, JSON.stringify({ focused: s.drawFocused }));
  step("the tools have the keyboard", s.drawFocused, "", true);
  const d = s.displays[0].bounds;
  step("the drawing window covers the whole screen", s.drawBounds && s.drawBounds.x === d.x && s.drawBounds.y === d.y && s.drawBounds.width === d.width && s.drawBounds.height === d.height, JSON.stringify(s.drawBounds));

  n = await count();
  await drag(W * 0.3, H * 0.45, W * 0.6, H * 0.75);
  let ink = (await got(n)).filter((m) => m.type === "my-ink");
  let pts = ink.flatMap((m) => m.pts);
  const a = pts[0], z = pts[pts.length - 1];
  step("the first drag draws right away; the line goes to Cobuilt where the mouse was", ink.length >= 2 && ink.at(-1).done && near(a[0], 0.3, 0.012) && near(a[1], 0.45, 0.012) && near(z[0], 0.6, 0.012) && near(z[1], 0.75, 0.012), `${ink.length} messages, ${pts.length} points, ${JSON.stringify(a)} to ${JSON.stringify(z)}`);
  const g = await grab("line");
  const bx = g.pens.pink.box;
  step("the person sees the line under the mouse, on the real screen", g.pens.pink.mid > 400 && bx && near(bx[0], 0.3, 0.02) && near(bx[1], 0.45, 0.02) && near(bx[2], 0.6, 0.02) && near(bx[3], 0.75, 0.02), JSON.stringify(g.pens.pink));
  step("the colored edge shows drawing is on", g.pens.pink.edge > H * 0.8, g.pens.pink.edge);

  await click(b.x, b.y);
  step("while drawing, clicks do NOT reach the app below", (await hits()) === h1, await hits());

  const arrow = await button("[data-tool='arrow']"), blue = await button("#colors button:nth-child(3)");
  await click(arrow.x, arrow.y);
  await click(blue.x, blue.y);
  n = await count();
  await drag(W * 0.65, H * 0.7, W * 0.8, H * 0.5);
  ink = (await got(n)).filter((m) => m.type === "my-ink");
  step("the toolbar works with the mouse (Arrow, blue)", ink.length && ink.every((m) => m.shape === "arrow" && m.c === "#60a5fa") && ink.at(-1).done, JSON.stringify(ink.at(-1) || null));
  const g2 = await grab("arrow");
  step("the blue arrow is on the screen", g2.pens.blue.mid > 200, JSON.stringify(g2.pens.blue));

  await press("escape");
  s = await until((x) => !x.drawing);
  step("Esc on the keyboard stops drawing", !s.drawing && !s.drawWin, JSON.stringify({ drawing: s.drawing, focused: s.drawFocused }));
  if (s.drawing) {
    const done = await button("#done");
    await click(done.x, done.y);
    s = await until((x) => !x.drawing);
    step("Done stops drawing", !s.drawing);
  }
  await click(b.x, b.y);
  step("after that the mouse works in the app below again", (await hits()) === h1 + 1, await hits());

  ({ s, how } = await bothWays(true));
  const on = s.drawing;
  ({ s, how } = await bothWays(false));
  step("the shortcut turns it on and off again", on && !s.drawing, how);

});

await group("Full-screen window (a separate Space on a Mac)", async () => {
  const cdp = await ctx.newCDPSession(page);
  const { windowId } = await cdp.send("Browser.getWindowForTarget");
  await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "fullscreen" } });
  await sleep(4000);
  const { s } = await bothWays(true);
  await sleep(1200);
  const focused = (await state()).drawFocused;
  let n = await count();
  await drag(W * 0.3, H * 0.5, W * 0.5, H * 0.65);
  const ink = (await got(n)).filter((m) => m.type === "my-ink");
  const pts = ink.flatMap((m) => m.pts);
  n = await count();
  await drag(W * 0.6, H * 0.5, W * 0.8, H * 0.65);
  const pts2 = (await got(n)).filter((m) => m.type === "my-ink").flatMap((m) => m.pts);
  const g = await grab("fullscreen");
  step("drawing works on top of a full-screen window", s.drawing && pts.length > 2 && pts2.length > 5 && (g.pens.pink.mid > 200 || g.pens.blue.mid > 200), `${pts.length} points, second line ${pts2.length} points, keyboard ${focused}, ${JSON.stringify(g.pens.pink)}`);
  await press("escape");
  const e = await until((x) => !x.drawing);
  if (e.drawing) await bothWays(false);
  await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "normal" } });
  await sleep(1500);
  await cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "maximized" } });
  await sleep(1000);
  await page.bringToFront();
});

await group("Remote control with the real mouse and keyboard", async () => {
  await move(W * 0.4, H * 0.6);
  await move(W * 0.4 + 6, H * 0.6 + 6);
  await sleep(200);
  await pageLog();
  let n = await count();
  // the other person has the other kind of computer, so their Ctrl has to become Cmd (or back)
  await say({ type: "rc-start", who: "bob", name: "Bob", mac: !MAC });
  let s = await until((x) => x.control && x.banner);
  step("control starts after Allow", s.control && s.banner, JSON.stringify((await got(n)).filter((m) => m.type.startsWith("rc"))));
  if (!s.control) return;
  await grab("control-banner");
  const ev = async (e, wait = 60) => {
    await say({ type: "rc", ev: e });
    await sleep(wait);
  };
  const to = (p) => ({ x: p.x / W, y: p.y / H });
  const tap = async (p) => {
    await ev({ t: "m", ...to(p) });
    await ev({ t: "d", b: 0, ...to(p) });
    await ev({ t: "u", b: 0, ...to(p) }, 200);
  };
  const h0 = await hits();
  await tap(await place("#hit"));
  step("a click from the other person lands on the right button", (await hits()) === h0 + 1, `${h0} -> ${await hits()}`);
  await tap(await place("#txt"));
  const key = async (code, wait = 25) => {
    await ev({ t: "k", code, d: true }, 25);
    await ev({ t: "k", code, d: false }, wait);
  };
  const withKey = async (mod, code) => {
    await ev({ t: "k", code: mod, d: true }, 25);
    await key(code);
    await ev({ t: "k", code: mod, d: false }, 150);
  };
  for (const c of ["KeyH", "KeyE", "KeyL", "KeyL", "KeyO"]) await key(c);
  await withKey("ShiftLeft", "Digit1");
  await withKey("ShiftLeft", "KeyA");
  await key("KeyB", 200);
  const typed = await page.inputValue("#txt");
  step("typing works, with Shift, and Shift lets go", typed === "hello!Ab", JSON.stringify(typed));
  await ev({ t: "paste", text: " pasted" }, 700);
  const pasted = await page.inputValue("#txt");
  step("paste brings their text over", pasted === "hello!Ab pasted", JSON.stringify(pasted));
  await withKey(MAC ? "ControlLeft" : "MetaLeft", "KeyA");
  await key("KeyX", 200);
  const replaced = await page.inputValue("#txt");
  step("their select-all shortcut works here (Ctrl/Cmd swapped)", replaced === "x", JSON.stringify(replaced));
  await key("Backspace", 100);
  await key("KeyA");
  await key("NumpadAdd");
  await key("Numpad5");
  await key("ArrowLeft");
  await key("Delete");
  await key("Escape", 200);
  const pad = await page.inputValue("#txt");
  step("Backspace, number pad, arrows, Delete and Esc work", pad === "a+", `${JSON.stringify(pad)} ${await pageLog()}`);
  const w = await place("#words");
  await ev({ t: "m", x: (w.l + 3) / W, y: w.y / H });
  await ev({ t: "d", b: 0, x: (w.l + 3) / W, y: w.y / H });
  for (let i = 1; i <= 8; i++) await ev({ t: "m", x: (w.l + ((w.r - w.l) * i) / 9) / W, y: w.y / H }, 30);
  await ev({ t: "u", b: 0, x: (w.l + ((w.r - w.l) * 8) / 9) / W, y: w.y / H }, 200);
  const sel = await page.evaluate(() => String(getSelection()));
  step("dragging selects text", sel.length > 8, `${JSON.stringify(sel)} ${await pageLog()}`);
  // double-click picks a word; Shift+click stretches the selection
  const spot = (k) => ({ x: (w.l + (w.r - w.l) * k) / W, y: w.y / H });
  for (let i = 0; i < 2; i++) {
    await ev({ t: "d", b: 0, ...spot(0.35) }, 40);
    await ev({ t: "u", b: 0, ...spot(0.35) }, 60);
  }
  await sleep(150);
  const word = (await page.evaluate(() => String(getSelection()))).trim();
  step("double-click picks a word", word === "these", `${JSON.stringify(word)} ${await pageLog()}`);
  await sleep(600);
  await ev({ t: "d", b: 0, ...spot(0.01) }, 40);
  await ev({ t: "u", b: 0, ...spot(0.01) }, 600);
  await ev({ t: "k", code: "ShiftLeft", d: true }, 40);
  await ev({ t: "d", b: 0, ...spot(0.6) }, 40);
  await ev({ t: "u", b: 0, ...spot(0.6) }, 60);
  await ev({ t: "k", code: "ShiftLeft", d: false }, 150);
  const stretch = await page.evaluate(() => String(getSelection()));
  step("Shift+click stretches the selection", stretch.length > 8, `${JSON.stringify(stretch)} ${await pageLog()}`);
  await ev({ t: "m", ...to(await place("#list")) }, 150);
  for (let i = 0; i < 4; i++) await ev({ t: "w", dx: 0, dy: 120 }, 80);
  await sleep(500);
  const top = await page.evaluate(() => document.getElementById("list").scrollTop);
  step("scrolling works, in the right direction", top > 0, top);
  n = await count();
  await press("escape", ["shift"]);
  s = await until((x) => !x.control);
  step("Shift+Esc on this computer's keyboard stops it", !s.control && !s.banner && (await got(n)).some((m) => m.type === "rc-stopped"), await pageLog());
  if (s.control) await fetch(`${APP}/click-stop`);
  await sleep(200);
  const h2 = await hits();
  await tap(await place("#hit"));
  step("after that their clicks do nothing", (await hits()) === h2, await hits());
});
if (process.env.TRY_KEYS)
  await group("Which stop shortcuts this computer allows", async () => {
    await fetch(`${APP}/keys-off`);
    const tries = { "Shift+Escape": ["escape", ["shift"]], "Alt+Escape": ["escape", ["alt"]], "Control+Escape": ["escape", ["control"]], "Alt+Shift+Escape": ["escape", ["alt", "shift"]], "Control+Shift+Escape": ["escape", ["control", "shift"]], Escape: ["escape", []], "Alt+Shift+S": ["s", ["alt", "shift"]], "Alt+Shift+D": ["d", ["alt", "shift"]] };
    const reg = await (await fetch(`${APP}/keys?${encodeURIComponent(Object.keys(tries).join(","))}`)).json();
    for (const [k, [key, mods]] of Object.entries(tries)) {
      const before = (await state()).keysSeen[k] || 0;
      await press(key, mods);
      await sleep(400);
      step(`${k}: taken ${reg[k]}`, ((await state()).keysSeen[k] || 0) > before, await pageLog(), true);
    }
    await fetch(`${APP}/keys-off`);
  });
await group("Switching to another app while drawing", async () => {
  await say({ type: "share-stop" });
  await say({ type: "share", ...(await page.evaluate(() => window.shared)), name: "Hostie", c: "#f472b6" });
  await until((x) => x.visible && x.drawKey);
  await bothWays(true);
  await sleep(1200);
  await press("tab", [MAC ? "cmd" : "alt"]);
  const s = await until((x) => !x.drawing, 2000);
  await sleep(300);
  step(`${MAC ? "Cmd" : "Alt"}+Tab to another app gives the mouse back`, !s.drawing, "", true);
  if (s.drawing) await press("escape");
  await until((x) => !x.drawing);
  await page.bringToFront();
  await sleep(500);
  step("the app is still running", (await state()).visible);
});
await page.evaluate(() => window.hangUp());
await sleep(300);
await stopApp();

// ================= 2. as people get it: our windows hidden from the shared screen =================
await group("What the people in the call get (windows hidden from the share)", async () => {
  const s1 = await startApp({ COBUILT_MARKS_HIDE: "1" });
  console.log(`     Electron ${s1.electron}, windows hidden: ${s1.hide}, drawn by: ${s1.gpu}`);
  await page.evaluate(() => ((window.got.length = 0), window.connect()));
  await say({ type: "hello" });
  const sh = await share();
  await say({ type: "share", ...sh, name: "Hostie", c: "#f472b6" });
  await until((x) => x.visible && x.drawKey, 25000);
  await say({ type: "ink", who: "ann", id: "a1", c: "#fbbf24", shape: "box", pts: [[0.3, 0.45], [0.6, 0.75]], replace: true, done: true });
  await sleep(500);
  let g = await grab("call-1-marks");
  windowsInfo("marks showing");
  step("other people's marks on your screen are not in the shared picture", g.pens.amber.mid < 60, JSON.stringify(g.pens.amber));
  await bothWays(true);
  await sleep(500);
  let n = await count();
  await drag(W * 0.3, H * 0.45, W * 0.6, H * 0.75);
  let ink = (await got(n)).filter((m) => m.type === "my-ink");
  g = await grab("call-2-drawing");
  windowsInfo("drawing");
  step("your tools and lines are not in the shared picture", ink.length > 1 && seenIn(g.pens.pink) < 60, `${ink.length} messages, ${JSON.stringify(g.pens.pink)}`);
  await press("escape");
  let s = await until((x) => !x.drawing);
  if (s.drawing) await bothWays(false);
  await sleep(400);
  await bothWays(true);
  await sleep(500);
  n = await count();
  await drag(W * 0.35, H * 0.5, W * 0.55, H * 0.7);
  ink = (await got(n)).filter((m) => m.type === "my-ink");
  g = await grab("call-3-second-time");
  windowsInfo("drawing again");
  step("still hidden the second time you draw", ink.length > 1 && seenIn(g.pens.pink) < 60, `${ink.length} messages, ${JSON.stringify(g.pens.pink)}`);
  await press("escape");
  s = await until((x) => !x.drawing);
  if (s.drawing) await bothWays(false);
  // share stops and starts again: the marks window was hidden and shown
  await say({ type: "share-stop" });
  await until((x) => !x.visible);
  await say({ type: "share", ...sh, name: "Hostie", c: "#f472b6" });
  await until((x) => x.visible);
  await say({ type: "ink", who: "ann", id: "a2", c: "#fbbf24", shape: "box", pts: [[0.3, 0.45], [0.6, 0.75]], replace: true, done: true });
  await sleep(500);
  g = await grab("call-4-second-share");
  windowsInfo("second share");
  step("still hidden on the second share", g.pens.amber.mid < 60, JSON.stringify(g.pens.amber));
});
await stopApp();

// ---------- the desktop itself, for a look at anything unexpected (system pop-ups and so on) ----------
try {
  const f = path.join(OUT, "99-desktop.jpg");
  if (MAC) execFileSync("screencapture", ["-x", "-t", "jpg", f]);
} catch {}

await browser.close().catch(() => {});
server.close();
const bad = results.filter((r) => !r.ok && !r.note);
fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 1));
console.log(`\n${results.filter((r) => r.ok).length} ok, ${bad.length} failed, ${results.filter((r) => !r.ok && r.note).length} noted`);
process.exit(bad.length ? 1 : 0);
