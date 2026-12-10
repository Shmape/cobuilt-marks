"use strict";
// Draws the marks people make on your shared screen: pointers (with a short trail and their name),
// freehand lines, arrows and boxes. Same look and timing as inside Cobuilt.
const HOLD = 5000, SHAPE_HOLD = 7000, FADE = 1000, TRAIL_MS = 450;
const canvas = document.getElementById("c");
const ctx = canvas.getContext("2d");
const pointers = {}; // who -> {x,y,name,color,ts,trail:[[x,y,t]]}
let strokes = {}; // key -> {color, pts, shape, doneAt}
let raf = 0;

function size() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  kick();
}
window.addEventListener("resize", size);

function kick() {
  if (!raf) raf = requestAnimationFrame(draw);
}

function arrowHead(x1, y1, x2, y2, w) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const L = Math.max(14, w * 4);
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - L * Math.cos(a - 0.45), y2 - L * Math.sin(a - 0.45));
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - L * Math.cos(a + 0.45), y2 - L * Math.sin(a + 0.45));
  ctx.stroke();
}

function draw() {
  raf = 0;
  const W = window.innerWidth, H = window.innerHeight, now = Date.now();
  ctx.clearRect(0, 0, W, H);
  let busy = false;
  const lw = Math.max(4, Math.round(Math.min(W, H) / 220));

  for (const [k, s] of Object.entries(strokes)) {
    let alpha = 1;
    if (s.doneAt) {
      const hold = s.shape === "free" ? HOLD : SHAPE_HOLD;
      const age = now - s.doneAt;
      if (age > hold + FADE) { delete strokes[k]; continue; }
      if (age > hold) alpha = 1 - (age - hold) / FADE;
    }
    busy = true;
    if (!s.pts.length) continue;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = lw;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.shadowColor = "rgba(0,0,0,0.35)";
    ctx.shadowBlur = 4;
    const P = s.pts.map((p) => [p[0] * W, p[1] * H]);
    if (s.shape === "box" && P.length >= 2) {
      const a = P[0], b = P[P.length - 1];
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]), 6)
        : ctx.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
      ctx.stroke();
    } else if (s.shape === "arrow" && P.length >= 2) {
      const a = P[0], b = P[P.length - 1];
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.stroke();
      arrowHead(a[0], a[1], b[0], b[1], lw);
    } else {
      ctx.beginPath();
      ctx.moveTo(P[0][0], P[0][1]);
      for (let i = 1; i < P.length; i++) ctx.lineTo(P[i][0], P[i][1]);
      if (P.length === 1) ctx.lineTo(P[0][0] + 0.1, P[0][1]);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;

  for (const [who, p] of Object.entries(pointers)) {
    if (now - p.ts > 4000) { delete pointers[who]; continue; }
    busy = true;
    p.trail = p.trail.filter((t) => now - t[2] < TRAIL_MS);
    for (let i = 1; i < p.trail.length; i++) {
      const a = p.trail[i - 1], b = p.trail[i];
      ctx.globalAlpha = (1 - (now - b[2]) / TRAIL_MS) * 0.6;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = lw * 1.4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(a[0] * W, a[1] * H);
      ctx.lineTo(b[0] * W, b[1] * H);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const x = p.x * W, y = p.y * H;
    ctx.fillStyle = p.color;
    ctx.shadowColor = p.color;
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.arc(x, y, lw * 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "white";
    ctx.lineWidth = 2;
    ctx.stroke();
    if (p.name) {
      ctx.font = "600 13px -apple-system, Segoe UI, Roboto, sans-serif";
      const tw = ctx.measureText(p.name).width;
      ctx.fillStyle = "rgba(9,9,11,0.85)";
      const bx = x + 14, by = y + 10;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(bx, by, tw + 14, 22, 11) : ctx.rect(bx, by, tw + 14, 22);
      ctx.fill();
      ctx.fillStyle = p.color;
      ctx.fillText(p.name, bx + 7, by + 15);
    }
  }
  if (busy) kick();
}

window.marks.on((m) => {
  if (m.type === "reset") { strokes = {}; for (const k of Object.keys(pointers)) delete pointers[k]; }
  else if (m.type === "ptr") {
    if (m.off) delete pointers[m.who];
    else {
      const prev = pointers[m.who];
      const trail = [...((prev && prev.trail) || []), [m.x, m.y, Date.now()]].slice(-30);
      pointers[m.who] = { x: m.x, y: m.y, name: m.name, color: m.color, ts: Date.now(), trail };
    }
  } else if (m.type === "ink") {
    const s = strokes[m.key] || { color: m.color, pts: [], shape: m.shape, doneAt: null };
    s.color = m.color;
    s.shape = m.shape;
    if (m.replace) s.pts = m.pts; else s.pts.push(...m.pts);
    if (m.done) s.doneAt = Date.now();
    strokes[m.key] = s;
  } else if (m.type === "clear") strokes = {};
  else if (m.type === "undo") delete strokes[m.key];
  kick();
});
size();
