// Does the browser's own MediaRecorder (MP4) keep picture and sound together, and does pause() leave a clean cut?
// A canvas flashes white and a beep sounds for 0.1 s every second. a.mp4 = 11 s in one go, b.mp4 = 5.3 s, a 2.5 s pause, 5 s.
import { chromium } from "playwright-core";
import http from "http"; import fs from "fs";
const srv = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end("<!doctype html><title>probe</title>"); }).listen(47991);
const b = await chromium.launch({ channel: "chrome", headless: false, args: ["--no-first-run", "--autoplay-policy=no-user-gesture-required"] });
const page = await (await b.newContext()).newPage(); await page.goto("http://localhost:47991/");
const res = await page.evaluate(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const ctx = new AudioContext({ sampleRate: 48000 }); await ctx.resume(); const out = ctx.createMediaStreamDestination(); const g = ctx.createGain(); g.gain.value = 0; g.connect(out);
  const o = ctx.createOscillator(); o.frequency.value = 1000; o.connect(g); o.start(); const n = ctx.createOscillator(); n.frequency.value = 220; const ng = ctx.createGain(); ng.gain.value = 0.01; n.connect(ng); ng.connect(out); n.start();
  const t0 = Math.ceil(ctx.currentTime + 1); for (let k = 0; k < 120; k++) { g.gain.setValueAtTime(0.5, t0 + k); g.gain.setValueAtTime(0, t0 + k + 0.1); }
  const cv = document.createElement("canvas"); cv.width = 1280; cv.height = 720; const x = cv.getContext("2d", { alpha: false }); const s = cv.captureStream(0); const tr = s.getVideoTracks()[0]; let c = 0;
  const w = new Worker(URL.createObjectURL(new Blob(["setInterval(()=>postMessage(0),1000/30)"])));
  w.onmessage = () => { const t = ctx.currentTime - t0; const flash = t >= 0 && t % 1 < 0.1; c++; x.fillStyle = flash ? "#fff" : "#204060"; x.fillRect(0, 0, 1280, 720); const u = 40; for (let i = 0; i < 16; i++) { x.fillStyle = (c >> i) & 1 ? "#fff" : "#000"; x.fillRect(i * 2 * u, 0, 2 * u, 2 * u); } tr.requestFrame(); };
  const type = ["video/mp4;codecs=avc1.640034,mp4a.40.2", "video/mp4;codecs=avc1.640033,mp4a.40.2", "video/mp4;codecs=avc1,mp4a.40.2", "video/mp4;codecs=avc1,opus"].find((t) => MediaRecorder.isTypeSupported(t));
  const one = async (pause) => {
    const parts = []; const rec = new MediaRecorder(new MediaStream([tr, out.stream.getAudioTracks()[0]]), { mimeType: type, videoBitsPerSecond: 6e6, audioBitsPerSecond: 256000 });
    rec.ondataavailable = (e) => e.data.size && parts.push(e.data); const done = new Promise((r) => (rec.onstop = r)); const at = ctx.currentTime - t0; rec.start(2000);
    if (pause) { await wait(5300); rec.pause(); await wait(2500); rec.resume(); await wait(5000); } else await wait(11000);
    rec.stop(); await done; const u8 = new Uint8Array(await new Blob(parts).arrayBuffer()); let str = ""; for (let i = 0; i < u8.length; i += 32768) str += String.fromCharCode(...u8.subarray(i, i + 32768)); return { at, mime: rec.mimeType, b64: btoa(str) };
  };
  await wait(1500); const a = await one(false); await wait(500); const b = await one(true); return { ua: navigator.userAgent, type, a, b };
});
fs.mkdirSync("out", { recursive: true }); for (const k of ["a", "b"]) { fs.writeFileSync(`out/${k}.mp4`, Buffer.from(res[k].b64, "base64")); delete res[k].b64; }
console.log("PROBE " + JSON.stringify(res)); await b.close(); srv.close();
