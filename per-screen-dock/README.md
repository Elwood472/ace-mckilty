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

Or build a disk image you can drag into Applications. This signs the app on your Mac. It does not need a paid Apple Developer account:

```bash
./make-dmg.sh
open McDock.dmg
```

The first window asks for two permissions:

- **Accessibility**, so it can see which windows are on each display, bring one forward, and move windows when you drag an icon.
- **Screen Recording**, so an icon can follow a window while you are still dragging it. After you allow it, quit and reopen the app. Without this, the icon updates when you let go of the window.

Turn on **Hide the macOS Dock while this app is running** if you do not want two docks stacked on one screen. Quitting from the menu-bar icon puts the macOS Dock back the way it was.

## Using it

- Click an icon to bring that window forward. An app with one window on a display has one icon. An app with several windows on that display has one icon per window, named with the window title.
- Option-click, or right-click and choose Hide, to hide the app. Command-click reveals it in Finder. Right-click and choose Quit to quit it.
- Drag an icon onto another display’s dock to move that window. Windows already on a third display stay where they are.
- Minimized windows stay on the dock of the display they came from. Click the dimmed icon to open one there.
- The menu-bar icon’s Settings… item opens Settings, where you can change icon size, magnification, which edge the docks sit on, and open at login.

Open at login is the **Open at login** switch in the menu-bar menu and in Settings. It registers McDock with `SMAppService` after the app is in `/Applications`. If the switch does not stick, allow McDock in System Settings → General → Login Items.

Start enables when Accessibility is already allowed for McDock. Screen Recording does not control that button. After allowing Screen Recording, quit and reopen so an icon can follow a window while you drag.
