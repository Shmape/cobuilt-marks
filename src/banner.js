"use strict";
// Two looks: "X wants to control your screen [Deny] [Allow]" and "X is controlling your screen [Stop]".
let who = "";
window.banner.on((m) => {
  if (!m) return;
  const asking = m.mode === "ask";
  who = m.who || "";
  document.getElementById("ask").hidden = !asking;
  document.getElementById("on").hidden = asking;
  const name = m.name || "Someone";
  document.getElementById(asking ? "q" : "t").textContent = asking ? `${name} wants to control your screen` : `${name} is controlling your screen`;
});
document.getElementById("s").addEventListener("click", () => window.banner.stop());
document.getElementById("yes").addEventListener("click", () => window.banner.answer(who, true));
document.getElementById("no").addEventListener("click", () => window.banner.answer(who, false));
