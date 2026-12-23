// Does the browser's AAC encoder shift the sound? A 1 kHz beep is put at exactly 1.000 s, encoded with
// WebCodecs, written to an MP4 and decoded again with ffmpeg. Also: which H.264 settings work here.
import { chromium } from "playwright-core";
import http from "http"; import fs from "fs"; import { execFileSync } from "child_process"; import ffmpeg from "ffmpeg-static";
const bundle = fs.readFileSync("node_modules/mediabunny/dist/bundles/mediabunny.cjs", "utf8");
const srv = http.createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end("<!doctype html><title>probe</title>"); }).listen(47990);
const b = await chromium.launch({ channel: "chrome", headless: false, args: ["--no-first-run"] });
const page = await (await b.newContext()).newPage(); await page.goto("http://localhost:47990/");
await page.evaluate((src) => { const module = { exports: {} }; new Function("module", "exports", src)(module, module.exports); window.MB = module.exports.Output ? module.exports : window.Mediabunny; }, bundle);
const res = await page.evaluate(async () => {
  const out = { ua: navigator.userAgent };
  const { Output, Mp4OutputFormat, BufferTarget, EncodedAudioPacketSource, EncodedPacket } = window.MB;
  for (const bitrate of [256000, 192000, 128000]) { const c = { codec: "mp4a.40.2", sampleRate: 48000, numberOfChannels: 2, bitrate }; out["aac" + bitrate] = await AudioEncoder.isConfigSupported(c).then((r) => r.supported, (e) => String(e)); }
  for (const [w, h, codec] of [[1920, 1080, "avc1.640028"], [3840, 2160, "avc1.640033"], [1080, 1920, "avc1.640028"], [1280, 720, "avc1.640028"]]) for (const hardwareAcceleration of ["prefer-hardware", "no-preference"]) out[`h264 ${w}x${h} ${hardwareAcceleration}`] = await VideoEncoder.isConfigSupported({ codec, width: w, height: h, bitrate: 12e6, framerate: 30, hardwareAcceleration, latencyMode: "quality", avc: { format: "avc" } }).then((r) => r.supported, (e) => String(e));
  if (!out.aac256000 && !out.aac192000 && !out.aac128000) return out;
  const o = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const src = new EncodedAudioPacketSource("aac"); o.addAudioTrack(src); await o.start();
  let chain = Promise.resolve(); const ts = [];
  const enc = new AudioEncoder({ output: (c, m) => { ts.push([c.timestamp, c.duration, c.byteLength]); const p = EncodedPacket.fromEncodedChunk(c); chain = chain.then(() => src.add(p, m)); }, error: (e) => (out.err = e.message) });
  enc.configure({ codec: "mp4a.40.2", sampleRate: 48000, numberOfChannels: 2, bitrate: out.aac256000 ? 256000 : 128000 });
  const N = 1024, total = 48000 * 3;
  for (let at = 0; at < total; at += N) {
    const d = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) { const t = (at + i) / 48000; const v = t >= 1 && t < 1.1 ? 0.6 * Math.sin(2 * Math.PI * 1000 * t) : 0; d[i] = v; d[N + i] = v; }
    const a = new AudioData({ format: "f32-planar", sampleRate: 48000, numberOfFrames: N, numberOfChannels: 2, timestamp: Math.round((at * 1e6) / 48000), data: d }); enc.encode(a); a.close();
  }
  await enc.flush(); await chain; await o.finalize();
  out.first = ts.slice(0, 5); out.last = ts.slice(-2); out.count = ts.length;
  const u = new Uint8Array(o.target.buffer); let s = ""; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); out.mp4 = btoa(s);
  return out;
});
if (res.mp4) {
  fs.writeFileSync("probe.mp4", Buffer.from(res.mp4, "base64")); delete res.mp4;
  const pcm = execFileSync(ffmpeg, ["-v", "error", "-i", "probe.mp4", "-ac", "1", "-ar", "48000", "-f", "s16le", "-"], { maxBuffer: 1e8 });
  const x = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2); let on = -1; for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > 3000) { on = i; break; }
  res.beepAt = on / 48000; res.lateMs = Math.round((on / 48000 - 1) * 10000) / 10;
}
console.log("PROBE " + JSON.stringify(res));
await b.close(); srv.close();
