# McDock

A menu-bar app for an iMac with more than one display. Each screen gets its own dock, and that dock lists only the apps that have a window there.

Drag a window onto another monitor and its icon leaves the old dock and shows up on the new one. Drag an icon from one dock to another and the windows that were on the first display move to the second.

macOS itself keeps a single Dock. This app draws its own.

## Run it

Open `../McDock.xcodeproj` in Xcode and press Run. The app needs macOS 14 or later.

Or, from this folder:

```bash
./build.sh
open McDock.app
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

Launch at login works best after you move `McDock.app` to `/Applications`.

Start stays off until Accessibility is allowed for McDock. The old Per-Screen Dock switch does not grant this app. In System Settings, Privacy & Security, Accessibility, remove the Per-Screen Dock row with the minus button if it is still there, then allow McDock. Quit and reopen if Start stays off after that. Screen Recording is separate: after allowing it, quit and reopen so icons can follow a window while you drag. A rebuild changes the ad-hoc signature, so those permissions may need to be removed and allowed again.
