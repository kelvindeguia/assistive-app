# Quick Apps

Quick Apps is a draggable, always-on-top app wheel for Windows desktop applications.

## Install

Run [Quick-Apps-Setup-1.5.1-x64.exe](installers/Quick-Apps-Setup-1.5.1-x64.exe) on a 64-bit Windows PC, then open **Quick Apps** from the Start menu. The installer is unsigned.

## Use

- Select **Add app** to search your Windows Start menu, including registered Microsoft Store and Windows apps. Choose **Browse for an executable** to select an `.exe` or `.lnk` directly. The app icon is previewed before you save.
- Click an app to launch it or switch to its open window. Right-click it or select its **…** button to open, switch, close, remove, or edit its properties. **Remove** removes the launcher entry.
- Select **Appearance** to choose Light or Dark, set an accent color, adjust window opacity, or switch between Liquid glass and Normal.
- Right-click an app, open **Properties**, and choose an image to replace its icon. **Use default** restores the Windows icon. The custom image is saved with the entry.
- Use the center controls to add an app, open the searchable app list, or change appearance. The hub arrows show the next or previous group of eight apps.
- Select **Add app → Add website** to pin a web address to the wheel. Quick Apps opens it in your default browser. Edit the address, name, or icon in **Properties**.
- Select the lightning button in the hub for screenshots, screen recording, screen lock, volume up or down, mute, play or pause, and next track. Audio controls use Windows system volume and your active media player.
- Screen capture minimizes the wheel. On Windows 11, select the area in Snipping Tool. On Windows 10, **Screen record** opens Xbox Game Bar, where you can start recording a supported app. Restore Quick Apps from the taskbar when you are done.
- Drag the grip above **Quick Apps** to move the wheel. The app list and appearance settings are saved per Windows user.
- In **Appearance**, choose **Circle**, **Square**, or **Flower** under **Launcher shape**. Each flower petal holds an app, website, or quick action.
- Leave **Collapse to a ball when idle** enabled to shrink the launcher when the pointer leaves. Hover over the ball to expand it. Under **Idle behavior → Ball position**, choose **Lower left** to dock it above the taskbar on the display you’re using. It expands up and to the right, then returns to the corner when idle. With the keyboard, focus the ball and press Enter.
- In **Appearance**, set **Idle opacity** as low as 20%. Leave **Full opacity on hover** on to restore full visibility while the pointer is over the wheel. Use **Hover animation** to pick Slow, Normal, or Fast. Turn off **Full opacity on hover** to use the same opacity all the time.
- Use **Wheel size** to set the diameter from 320 to 560 px. The new size applies when you return to the wheel.

Quick Apps matches running windows by executable path or Windows app ID and sends a standard close request, so the target app can prompt to save work. Windows can limit control of elevated apps. The Liquid glass material uses a translucent wheel surface with a tinted highlight.

## Develop on Windows

Install Node.js 22.12 or later and a current Go toolchain. From the project directory:

```powershell
npm ci
npm run build:helper
npm start
```

Run `npm run check` for JavaScript syntax checks. Run `npm run dist:win` to build the x64 Windows installer in `dist/`. The installer can also be cross-built from x64 Linux.
