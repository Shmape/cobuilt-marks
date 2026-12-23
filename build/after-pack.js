// Seals the finished Mac app with a free "ad hoc" signature (no Apple account). Without it, a Mac
// with an Apple chip calls the downloaded app "damaged" and offers no way to open it. With it, macOS
// only says it doesn't know the maker, and System Settings has the "Open Anyway" button.
"use strict";
const { execFileSync } = require("child_process");
const path = require("path");
const UNIVERSAL = 4; // builder-util's Arch.universal: the app for both kinds of Mac, put together last

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "darwin" || context.arch !== UNIVERSAL) return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const run = (...args) => execFileSync("codesign", args, { stdio: "inherit" });
  run("--force", "--deep", "--sign", "-", app);
  run("--verify", "--deep", "--strict", app);
  console.log("  • signed ad hoc  file=" + app);
};
