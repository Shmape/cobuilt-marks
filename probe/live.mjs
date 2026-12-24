// Records with a made-up camera (a flash and a beep every second) on a live page, on a real computer, and keeps the files.
import { chromium } from "playwright-core";
import fs from "fs";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FLASHBEEP = ({ w, h, fps, modes, every = 2, late = 0, label = "" }) => { // a flash and a beep every 2 s: a shift of a whole second shows
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  let made = null;
  window.__cam = { w, h, fps, on: true };
  const make = () => {
    if (made) return made;
    const ctx = new AudioContext({ sampleRate: 48000 });
    const out = ctx.createMediaStreamDestination();
    const g = ctx.createGain(); g.gain.value = 0; g.connect(out);
    const o = ctx.createOscillator(); o.frequency.value = 1000; o.connect(g); o.start();
    const n = ctx.createOscillator(); n.frequency.value = 220; const ng = ctx.createGain(); ng.gain.value = 0.01; n.connect(ng); ng.connect(out); n.start();
    const t0 = Math.ceil(ctx.currentTime + 1);
    for (let k = 0; k < 7200; k += every) { g.gain.setValueAtTime(0.5, t0 + k); g.gain.setValueAtTime(0, t0 + k + 0.1); }
    const src = `let t,k=0,z=0,per=0;const tick=()=>{postMessage(0);k++;t=setTimeout(tick,Math.max(0,z+(k+1)*per-performance.now()))};onmessage=e=>{clearTimeout(t);per=1000/e.data;k=0;z=performance.now();t=setTimeout(tick,per)}`;
    const timer = new Worker(URL.createObjectURL(new Blob([src])));
    made = { ctx, out, t0, timer, count: 0, draws: [] };
    timer.onmessage = () => { const c = ctx.currentTime - t0; const flash = c >= 0 && c % every < 0.1; made.count++; made.draws.forEach((d) => d(made.count, flash)); };
    timer.postMessage(fps);
    window.__made = made;
    return made;
  };
  const camera = (c) => {
    const m = make();
    // a camera with several modes (e.g. 1080p at only 15 pictures a second): the biggest one that fits the request
    let mode = { w: window.__cam.w, h: window.__cam.h, fps: window.__cam.fps };
    if (modes) { const x = c && c.height; const want = typeof x === "number" ? x : x ? x.ideal || x.exact || x.max || 720 : 720; mode = [...modes].sort((a, b) => b.h - a.h).find((k) => k.h <= want) || modes[modes.length - 1]; (window.__asked = window.__asked || []).push([want, mode.h, mode.fps]); }
    const every = Math.max(1, Math.round(fps / mode.fps)); let tick = 0;
    const cv = document.createElement("canvas"); cv.width = mode.w; cv.height = mode.h;
    const x = cv.getContext("2d", { alpha: false });
    const s = cv.captureStream(0); const tr = s.getVideoTracks()[0];
    const draw = (n, flash) => {
      if (tick++ % every) return;
      if (late) setTimeout(() => paint(n, flash), late); else paint(n, flash);
    };
    const paint = (n, flash) => { // (late: a camera hands over its picture later than a microphone its sound)
      const W = cv.width, H = cv.height, u = W / 32;
      x.fillStyle = flash ? "#fff" : "#204060"; x.fillRect(0, 0, W, H);
      for (let b = 0; b < 16; b++) { x.fillStyle = (n >> b) & 1 ? "#fff" : "#000"; x.fillRect(b * 2 * u, 0, 2 * u, 2 * u); }
      x.fillStyle = "#e08040"; x.fillRect((n * 7) % W, H * 0.6, W / 10, H / 8);
      if (tr.readyState === "live") tr.requestFrame();
    };
    m.draws.push(draw);
    const stop = tr.stop.bind(tr); tr.stop = () => { m.draws = m.draws.filter((d) => d !== draw); stop(); };
    if (label) Object.defineProperty(tr, "label", { get: () => label });
    const st = tr.getSettings.bind(tr); tr.getSettings = () => ({ ...st(), width: cv.width, height: cv.height, frameRate: mode.fps, deviceId: "flash" });
    return tr;
  };
  navigator.mediaDevices.getUserMedia = async (c) => {
    if (window.__realGum) return gum(c);
    const m = make(); await m.ctx.resume();
    const s = new MediaStream();
    if (c.video) s.addTrack(camera(c.video === true ? null : c.video));
    if (c.audio) s.addTrack(m.out.stream.getAudioTracks()[0].clone());
    return s;
  };
};
// The encoder stands still (a busy computer): plan = [[from, to], …] in ms since its first picture (the 3-2-1 begins with one).
const SHIM = (plan) => `;(() => { const Real = self.VideoEncoder; const plan = ${JSON.stringify(plan)}; let t0 = 0;
  self.VideoEncoder = class extends Real {
    constructor(i) { super(i); this.__q = []; this.__t = setInterval(() => this.__go(), 4); }
    get encodeQueueSize() { return this.__q.length + super.encodeQueueSize; }
    encode(f, o) { t0 ||= performance.now(); this.__q.push([f.clone(), o]); this.__go(); }
    __go() { const t = performance.now() - t0; if (plan.some((p) => t >= p[0] && t < p[1])) return; let did = false; while (this.__q.length && super.encodeQueueSize < 5) { const [f, o] = this.__q.shift(); try { super.encode(f, o); } catch {} f.close(); did = true; } if (did) this.dispatchEvent(new Event("dequeue")); }
    async flush() { while (this.__q.length) await new Promise((r) => setTimeout(r, 5)); return super.flush(); }
    close() { clearInterval(this.__t); this.__q.splice(0).forEach(([f]) => f.close()); super.close(); } };
})();\n`;
const S = process.env.SITE || "https://cobuilt.app"; const errs = [];
const b = await chromium.launch({ channel: "chrome", headless: false, args: ["--no-first-run", "--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream"] });
const run = async (name, cam, go, rate, stall, browser = b) => {
  const began = Date.now(); const ctx = await browser.newContext({ permissions: ["camera", "microphone"], viewport: { width: 1280, height: 720 } });
  if (rate) await ctx.addInitScript((v) => { localStorage.setItem("cobuilt_rec_rate", v); localStorage.setItem("cobuilt_short_rate", v); }, String(rate));
  await ctx.addInitScript(() => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("T", { create: true }); });
  await ctx.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const c = document.createElement("canvas"); c.width = 1280; c.height = 720; let k = 0;
      const draw = () => { const x = c.getContext("2d"), W = c.width, H = c.height; x.fillStyle = "#f4f4f5"; x.fillRect(0, 0, W, H); x.fillStyle = "#18181b"; x.font = "60px sans-serif"; x.fillText("My window " + k++, 120, 200); [["#ff0000", 0, 0], ["#00ff00", W - 40, 0], ["#0000ff", 0, H - 40], ["#ffff00", W - 40, H - 40]].forEach(([col, px, py]) => { x.fillStyle = col; x.fillRect(px, py, 40, 40); }); };
      draw(); const t = setInterval(draw, 100); const s = c.captureStream(10); const tr = s.getVideoTracks()[0]; const stop = tr.stop.bind(tr); tr.stop = () => { clearInterval(t); stop(); };
      window.__screen = { resize: (w, h) => { c.width = w; c.height = h; draw(); } };
      return s;
    };
  });
  if (stall) await ctx.route(/_next\/static\/.*\.js/, async (r) => { try { const a = await r.fetch(); let body = await a.text(); if (body.includes("this computer can't make H.264 video at this size")) { body = SHIM(stall) + body; console.log(name, "the encoder will stand still"); } await r.fulfill({ response: a, body }); } catch { await r.abort().catch(() => {}); } }); // (a page that is closed meanwhile)
  if (cam) await ctx.addInitScript(FLASHBEEP, cam); const p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(name + ": " + e.message.slice(0, 200)));
  try { await Promise.race([go(p), sleep(150000).then(() => { throw new Error("more than 150 s"); })]); } catch (e) { errs.push(name + " FAILED " + String(e).slice(0, 300)); await p.screenshot({ path: `out/${name}.png` }).catch(() => {}); }
  let files = []; try { files = await Promise.race([sleep(60000).then(() => { throw new Error("no answer for 60 s"); }), p.evaluate(async () => { const out = []; const walk = async (d) => { for await (const [n, h] of d.entries()) { if (h.kind === "directory") await walk(h); else { const u = new Uint8Array(await (await h.getFile()).arrayBuffer()); let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); out.push([n, btoa(s)]); } } }; await walk(await navigator.storage.getDirectory()); return out; })]); } catch (e) { errs.push(name + " FILES " + String(e).slice(0, 200)); console.log(name, "the tab is gone, no files:", String(e).slice(0, 120)); }
  for (const [n, d] of files) { fs.writeFileSync(`out/${name}__${n.replace(/[^\w.-]+/g, "_")}`, Buffer.from(d, "base64")); console.log(name, n, Math.round(d.length * 0.75 / 1024) + " KB"); }
  await ctx.unrouteAll({ behavior: "ignoreErrors" }).catch(() => {}); await Promise.race([ctx.close().catch(() => {}), sleep(20000)]); console.log(name, "took", Math.round((Date.now() - began) / 1000), "s");
};
process.on("unhandledRejection", (e) => errs.push("later: " + String(e).slice(0, 200)));
fs.mkdirSync("out", { recursive: true });
const until = (p, page, x, ms = 20000) => p.waitForSelector(`[data-${page}-page][data-phase='${x}']`, { timeout: ms });
const short = (wait = 2500) => async (p) => {
  await p.goto(`${S}/shorts`); await p.waitForSelector("[data-short-record]:not([disabled])", { timeout: 30000 }); await sleep(wait);
  const go = async (b, s) => { await p.locator(b).click(); await until(p, "shorts", "rec"); await sleep(s * 1000); }; const pause = async () => { await p.locator("[data-short-pause]").click(); await p.waitForSelector("[data-short-continue]:not([disabled])", { timeout: 20000 }); };
  await go("[data-short-record]", 5); await pause(); await go("[data-short-continue]", 4); await pause(); await p.locator("[data-short-undo]").click(); await p.waitForSelector("[data-short-redo]"); await go("[data-short-continue]", 5);
  await p.locator("[data-short-stop]").click(); await p.waitForSelector("[data-short-keep]", { timeout: 60000 }); console.log("length", await p.locator("[data-short-length]").innerText(), "| a second:", await p.evaluate(() => localStorage.getItem("cobuilt_short_rate") || "30"), "| couldn't keep up:", (await p.locator("[data-short-lost]").count()) ? (await p.locator("[data-short-lost]").first().innerText()).replace(/\n/g, " ") : "no note"); await p.locator("[data-short-keep]").click(); await p.waitForSelector("[data-short-saved]");
};
const self = (engine, wait = 2500) => async (p) => {
  await p.goto(`${S}/record${engine}`); await p.waitForSelector("[data-rec-start]:not([disabled])", { timeout: 30000 }); await sleep(wait);
  console.log("version", await p.evaluate(async () => (await (await fetch("/version.json", { cache: "no-store" })).json()).v), "| a second:", await p.evaluate(() => localStorage.getItem("cobuilt_rec_rate") || "30"));
  const go = async (b, s) => { await p.locator(b).click(); await until(p, "record", "rec"); await sleep(s * 1000); }; const pause = async () => { await p.locator("[data-rec-pause]").click(); await until(p, "record", "paused"); await sleep(500); };
  await go("[data-rec-start]", 5); await pause(); await go("[data-rec-continue]", 4); await pause(); if (await p.locator("[data-rec-undo]").count()) { console.log("undo:", await p.locator("[data-rec-undo]").innerText()); await p.locator("[data-rec-undo]").click(); await sleep(300); } else console.log("no undo here"); await go("[data-rec-continue]", 5);
  const t = Date.now(); await p.locator("[data-rec-stop]").click(); await p.waitForSelector("[data-rec-saved]", { timeout: 90000 }); console.log("stop took", Date.now() - t, "ms");
};
const hair = (page, want, secs) => async (p) => {
  const k = page === "record" ? "rec" : "short";
  await p.goto(`${S}/${page}`); await p.waitForSelector(`[data-${k}-${page === "record" ? "start" : "record"}]:not([disabled])`, { timeout: 30000 }); await sleep(700); await p.locator(`[data-${k}-setup]`).click();
  const t0 = Date.now(); let got = null;
  while (Date.now() - t0 < 40000) { got = await p.locator(`[data-${k}-rhythm]`).getAttribute(`data-${k}-file-rate`); if (got === want) break; await sleep(250); }
  console.log("camera found:", got, "(wanted", want + ")", "after", ((Date.now() - t0) / 1000).toFixed(1), "s |", (await p.locator(`[data-${k}-rhythm]`).innerText()).replace(/\n/g, " "));
  if (page === "record") {
    await p.locator("[data-rec-start]").click(); await until(p, "record", "rec"); await sleep(secs * 1000);
    await p.locator("[data-rec-stop]").click(); await p.waitForSelector("[data-rec-saved]", { timeout: 90000 });
    console.log("couldn't keep up:", (await p.locator("[data-rec-lost]").count()) ? (await p.locator("[data-rec-lost]").first().innerText()).replace(/\n/g, " ") : "no note");
  } else {
    await p.locator("[data-short-record]").click(); await until(p, "shorts", "rec"); await sleep(secs * 1000);
    await p.locator("[data-short-stop]").click(); await p.waitForSelector("[data-short-keep]", { timeout: 60000 });
    console.log("couldn't keep up:", (await p.locator("[data-short-lost]").count()) ? (await p.locator("[data-short-lost]").first().innerText()).replace(/\n/g, " ") : "no note");
    await p.locator("[data-short-keep]").click(); await p.waitForSelector("[data-short-saved]");
  }
};
const plain = (secs) => async (p) => {
  await p.goto(`${S}/record`); await p.waitForSelector("[data-rec-start]:not([disabled])", { timeout: 30000 }); await sleep(1500);
  await p.locator("[data-rec-start]").click(); await until(p, "record", "rec"); await sleep(secs * 1000);
  await p.locator("[data-rec-stop]").click(); await p.waitForSelector("[data-rec-saved]", { timeout: 90000 });
  console.log("couldn't keep up:", (await p.locator("[data-rec-lost]").count()) ? (await p.locator("[data-rec-lost]").first().innerText()).replace(/\n/g, " ") : "no note");
};
const screen = (engine) => async (p) => {
  await p.goto(`${S}/record${engine}`); await p.waitForSelector("[data-rec-start]:not([disabled])", { timeout: 30000 }); await sleep(1500);
  console.log("version", await p.evaluate(async () => (await (await fetch("/version.json", { cache: "no-store" })).json()).v));
  await p.locator("[data-rec-screen-toggle]").click(); await p.waitForSelector("[data-rec-screen]", { timeout: 15000 }); await sleep(1500);
  await p.locator("[data-rec-start]").click(); await until(p, "record", "rec"); await sleep(6000);
  await p.evaluate(() => window.__screen.resize(1200, 720)); await sleep(6000);
  await p.locator("[data-rec-stop]").click(); await p.waitForSelector("[data-rec-saved]", { timeout: 90000 });
  let said = ""; for (let i = 0; i < 40 && !said; i++) { said = await p.evaluate(() => document.querySelector("[data-rec-check]")?.textContent || ""); await sleep(500); }
  console.log("after Stop:", said || "(nothing said)");
};
const OBS = { late: 79, label: "OBSBOT Tiny 2 StreamCamera" };
await run("selfscreen", { w: 1280, h: 720, fps: 30 }, screen(""));                      // a shared window that gets narrower: one size, the whole window, no picture left out
await run("late1080", { w: 1920, h: 1080, fps: 30, ...OBS }, self(""));                 // a camera that is 79 ms late, known by its name: picture and sound together
await run("shortlate", { w: 1920, h: 1080, fps: 30, ...OBS }, short());
await run("stall1080", { w: 1920, h: 1080, fps: 30 }, plain(14), 0, [[5000, 5800], [9000, 9300]]); // the encoder stands still for 0.8 and 0.3 s: no picture lost, all in order
await run("stall4k", { w: 3840, h: 2160, fps: 30 }, plain(14), 0, [[5000, 5800], [9000, 9300]]);
const dev = await chromium.launch({ channel: "chrome", headless: false, args: ["--no-first-run", "--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream=fps=30"] });
await run("stalldevice", null, plain(14), 0, [[5000, 5800], [9000, 9300]], dev); // the same with Chrome's own test camera: its pictures are only lent
await dev.close();
await run("hair30", { w: 1920, h: 1080, fps: 30000 / 1001 }, hair("record", "29.97", 40)); // a camera at 29.97: the file runs at 29.97, nothing repeated in 40 s
await run("short1080", { w: 1920, h: 1080, fps: 30 }, short());
await run("shortquick", { w: 1920, h: 1080, fps: 30 }, short(300)); // Record pressed right after the page opened
await run("self1080", { w: 1920, h: 1080, fps: 30 }, self(""));
await run("selfquick", { w: 1920, h: 1080, fps: 30 }, self("", 300));
await run("self24", { w: 1920, h: 1080, fps: 24 }, self(""), 24); // 24 pictures a second, from a camera that makes 24
await run("self4k", { w: 3840, h: 2160, fps: 30 }, self(""));
await run("short4k", { w: 3840, h: 2160, fps: 30 }, short());
await b.close();
// The voice changer for anonymous guests, with a recording as the microphone (LibriSpeech, openslr.org/12, CC BY 4.0).
const v = await chromium.launch({ channel: "chrome", headless: false, args: ["--no-first-run", "--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${process.cwd()}/voice.wav`] });
for (const voice of ["deep", "robot"]) {
  const ctx = await v.newContext({ permissions: ["microphone"] }); await ctx.addInitScript(() => { const c = URL.createObjectURL; URL.createObjectURL = (x) => { if (x instanceof Blob && /^audio/.test(x.type)) window.__blob = x; return c.call(URL, x); }; });
  const p = await ctx.newPage(); p.on("pageerror", (e) => errs.push("voice: " + e.message.slice(0, 200)));
  try {
    await p.goto(`${S}/room/voice-check-${Date.now().toString(36)}?anon=1`); await p.waitForSelector("[data-anon-option]", { timeout: 30000 }); await sleep(1500); await p.locator(`[data-anon-voice=${voice}]`).click(); await p.locator("[data-anon-try]").click(); await p.waitForSelector("[data-anon-audio]", { timeout: 20000 });
    const d = await p.evaluate(async () => { const u = new Uint8Array(await window.__blob.arrayBuffer()); let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); }); fs.writeFileSync(`out/voice_${voice}.webm`, Buffer.from(d, "base64")); console.log("voice", voice, Math.round(d.length * 0.75 / 1024) + " KB");
  } catch (e) { errs.push("voice FAILED " + String(e).slice(0, 300)); await p.screenshot({ path: `out/voice_${voice}.png` }).catch(() => {}); }
  await ctx.close();
}
console.log("messages:", errs.join(" | ") || "none"); await v.close();
