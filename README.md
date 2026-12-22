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

## Remote control (1.1)

Someone in the call clicks **Request control** on your shared screen. You click **Allow** (on the
banner at the top of your real screen, or in Cobuilt), and their mouse, clicks, scrolling and typing
happen on your computer. Take it back any time: **Stop** on the banner, **Shift+Esc**, the tray menu,
or Stop in Cobuilt. It only works while you share your **entire screen**, and only for the person you
allowed. Their Ctrl shortcuts become Cmd on a Mac (and back).

On a Mac, the first time, macOS asks to allow Cobuilt Marks under System Settings → Privacy &
Security → Accessibility. Input is sent with libnut (the prebuilt native part of nut.js).

## 1.2
- A "Name (in control)" tag follows the mouse on your screen while someone controls it.
- Paste: when the person in control presses Cmd/Ctrl+V, their copied text is pasted on your computer (it goes on your clipboard).
- The build checks that remote control's input module loads on Mac and Windows before publishing.

## 1.3: updates
- Windows: new versions download by themselves and install the next time the app restarts (tray: "Restart to update").
- Mac: the tray shows "Update available" (and a notification) that opens the download page; macOS only lets signed apps replace themselves.
- Cobuilt shows an "Update" link next to "Marks show on your screen" when the app is older than the newest release.

## 1.4
- Mac: dragging works while someone controls your screen (selecting text, dragging files, windows and sliders). Before, a held button only moved the pointer.
- Tray: "Connect Cobuilt in my browser…" opens the page that tells your browser this computer has the app (for when the first-run page opened in a different browser than the one you use for calls).

## 1.5: draw on your own screen
- While you share your entire screen, press **Option+Shift+D** (Mac) or **Alt+Shift+D** (Windows), or click the Cobuilt icon near the clock → **Draw on my screen**, or **Draw on it** in Cobuilt. Pen, arrow, box, colors, Undo, Clear.
- You draw right on your real screen, on top of any app, and everyone in the call sees it on your shared screen. The lines fade after a few seconds, like everyone else's.
- Your mouse comes back with **Esc**, **Done**, the shortcut again, clicking another app, when the share ends, or after a minute without drawing.
- The shortcut is only taken while you share your entire screen.
- How it works: a second see-through window takes the mouse and shows the tools (hidden from the share, like the marks window). Your strokes go to the marks window, and through the Cobuilt tab to the call.
