"use strict";
// Draw mode: the person sharing draws on their own screen. This see-through window only takes the
// mouse and shows the tools. The lines themselves are drawn by the marks overlay underneath (so
// they stay and fade like everyone else's), and Cobuilt sends them to the people in the call.
const COLORS = ["#34d399", "#f472b6", "#60a5fa", "#fbbf24", "#a78bfa", "#f87171", "#22d3ee"];
const pad = document.getElementById("pad");
const bar = document.getElementById("bar");
const colors = document.getElementById("colors");
let tool = "free";
let color = COLORS[0];
let cur = null; // the stroke being drawn: { id, shape, start, end, pending }
let last = 0;
const mine = []; // my stroke ids, newest last (for Undo)
const r4 = (n) => Math.round(Math.min(1, Math.max(0, n)) * 10000) / 10000;
const at = (e) => [r4(e.clientX / window.innerWidth), r4(e.clientY / window.innerHeight)];

function setColor(c) {
  color = COLORS.includes(c) ? c : COLORS[0];
  document.documentElement.style.setProperty("--c", color);
  for (const b of colors.children) b.classList.toggle("sel", b.dataset.c === color);
}
for (const c of COLORS) {
  const b = document.createElement("button");
  b.className = "dot";
  b.dataset.c = c;
  b.style.background = c;
  b.title = "Color";
  b.addEventListener("click", () => {
    setColor(c);
    window.draw.send({ type: "color", c });
  });
  colors.appendChild(b);
}
function setTool(t) {
  tool = t;
  for (const x of bar.querySelectorAll("[data-tool]")) x.classList.toggle("on", x.dataset.tool === t);
}
for (const b of bar.querySelectorAll("[data-tool]")) b.addEventListener("click", () => setTool(b.dataset.tool));

function flush(done) {
  if (!cur) return;
  const free = cur.shape === "free";
  if (free && !cur.pending.length && !done) return;
  // freehand: only the new points; arrow / box: from where you pressed to where the mouse is now
  window.draw.send({ type: "ink", id: cur.id, shape: cur.shape, pts: free ? cur.pending.splice(0) : [cur.start, cur.end], replace: !free, done, c: color });
  last = Date.now();
}
pad.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || cur) return;
  pad.setPointerCapture(e.pointerId);
  const p = at(e);
  cur = { id: Math.random().toString(36).slice(2, 10), shape: tool, start: p, end: p, pending: [p] };
  flush(false);
});
pad.addEventListener("pointermove", (e) => {
  if (!cur) return;
  if (cur.shape === "free") {
    // every position the mouse passed through since the last frame (smoother lines with fast mice)
    const all = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const m of all.length ? all : [e]) cur.pending.push(at(m));
  } else cur.end = at(e);
  if (Date.now() - last > 40) flush(false);
});
function end() {
  if (!cur) return;
  flush(true);
  mine.push(cur.id);
  if (mine.length > 40) mine.shift();
  cur = null;
}
pad.addEventListener("pointerup", end);
pad.addEventListener("pointercancel", end);

document.getElementById("undo").addEventListener("click", () => {
  const id = mine.pop();
  if (id) window.draw.send({ type: "undo", id });
});
document.getElementById("clear").addEventListener("click", () => {
  mine.length = 0;
  window.draw.send({ type: "clear" });
});
document.getElementById("done").addEventListener("click", () => window.draw.send({ type: "stop" }));
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") window.draw.send({ type: "stop" });
  else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") document.getElementById("undo").click();
});
window.draw.on((m) => {
  if (m.type === "start") {
    cur = null;
    setColor(m.color);
    setTool("free");
  }
});
setColor(color);
