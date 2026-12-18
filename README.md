# Quick Apps

Quick Apps is a draggable, always-on-top launcher for Windows desktop applications.

## Install

Run `Quick-Apps-Setup-1.0.0-x64.exe` on a 64-bit Windows PC, then open **Quick Apps** from the Start menu. The installer is unsigned.

## Use

- Select **Add app** to pick a Start menu app or browse to an `.exe` or `.lnk` file.
- Click an app to launch it or switch to its open window. Right-click it or select its **…** button to open, switch, close, remove, or edit its properties. **Remove** removes the launcher entry.
- Select **Appearance** to choose Light or Dark, set an accent color, adjust window opacity, or switch between Liquid glass and Normal.
- Drag the title bar to move the launcher. The app list and appearance settings are saved per Windows user.

Quick Apps matches running desktop windows by executable path and sends a standard close request, so the target app can prompt to save work. Windows can limit control of elevated apps. Store apps that do not expose a desktop executable shortcut are outside the installed-app picker. On Windows 11 22H2 and later, Liquid glass can use Windows acrylic at full window opacity. The glass styling is also available when acrylic is unavailable.

## Develop on Windows

Install Node.js 22.12 or later and a current Go toolchain. From the project directory:

```powershell
npm ci
npm run build:helper
npm start
```

Run `npm run check` for JavaScript syntax checks. Run `npm run dist:win` to build the x64 Windows installer in `dist/`. The installer can also be cross-built from x64 Linux.
