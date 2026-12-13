# Per-Screen Dock

A menu-bar app for an iMac with more than one display. Each screen gets its own dock, and that dock lists only the apps that have a window there.

Drag a window onto another monitor and its icon leaves the old dock and shows up on the new one. Drag an icon from one dock to another and the windows that were on the first display move to the second.

macOS itself keeps a single Dock. This app draws its own.

## Run it

Open `../PerScreenDock.xcodeproj` in Xcode and press Run. The app needs macOS 14 or later.

Or, from this folder:

```bash
./build.sh
open PerScreenDock.app
```

The first window asks for two permissions:

- **Accessibility**, so it can see which windows are on each display, bring one forward, and move windows when you drag an icon.
- **Screen Recording**, so an icon can follow a window while you are still dragging it. After you allow it, quit and reopen the app. Without this, the icon updates when you let go of the window.

Turn on **Hide the macOS Dock while this app is running** if you do not want two docks stacked on one screen. Quitting from the menu-bar icon puts the macOS Dock back the way it was.

## Using it

- Click an icon to bring that app’s window on this display forward. Click again to cycle its windows on this display.
- Option-click, or right-click and choose Hide, to hide the app. Command-click reveals it in Finder. Right-click and choose Quit to quit it.
- Drag an icon onto another display’s dock to move the windows that are on this display. Windows already on a third display stay where they are.
- Minimized windows stay on the dock of the display they came from. Click the dimmed icon to open one there.
- The menu-bar icon opens Settings, where you can change icon size, magnification, and which edge the docks sit on.

Launch at login works best after you move `PerScreenDock.app` to `/Applications`.

If a rebuild makes the app stop seeing windows, open System Settings, Privacy & Security, and turn Accessibility and Screen Recording off and on again for Per-Screen Dock. macOS ties those permissions to the app’s signature, and a local rebuild changes it.
