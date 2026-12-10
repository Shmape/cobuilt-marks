# Cobuilt Marks

A tiny free helper for [Cobuilt](https://cobuilt.app) video calls. While you share your **entire screen**, the pointers, arrows, boxes and drawings people make on your screen show up right on your real desktop, on top of every app (like Zoom's annotations).

**Download and install steps:** https://cobuilt.app/marks

## How it works
- Runs in your menu bar / system tray and starts with your computer.
- Listens only on this computer (`127.0.0.1`, ports 47811–47815) and only accepts connections from cobuilt.app. Nothing is sent anywhere.
- The Cobuilt tab you're sharing from passes on the marks it already receives. A see-through window covers the screen you're sharing and draws them. It never takes your clicks, and it's hidden from screen sharing so your guests don't see the marks twice.

## Build
```
npm install
npm start            # run it
npm run dist:mac     # Cobuilt-Marks-Mac.dmg (universal)
npm run dist:win     # Cobuilt-Marks-Windows-Setup.exe
```
Releases are built by GitHub Actions on every `v*` tag. The apps are not code-signed yet, so the first launch shows a one-time warning (Mac: System Settings → Privacy & Security → Open Anyway; Windows: More info → Run anyway).

MIT license.
