import AppKit
import ObjectiveC
import SwiftUI

@main
struct McDockApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate

    var body: some Scene {
        // This window has to exist before Settings. MenuBarExtra has no SwiftUI
        // view that can open the Settings scene, so this one holds openSettings.
        Window("McDock", id: "settings-host") {
            SettingsHost()
        }
        .defaultSize(width: 1, height: 1)
        .windowResizability(.contentSize)
        .windowStyle(.hiddenTitleBar)

        MenuBarExtra("McDock", systemImage: "dock.rectangle") {
            MenuContent()
        }
        Settings {
            SettingsView()
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        GlassSettingsWindow.allowKey()
        NSApp.setActivationPolicy(.accessory)
        DockModel.shared.start()
        // The hidden settings window can flip a menu-bar app to regular after
        // launch. Put it back unless Settings is actually opening.
        for delay in [0.0, 0.2, 0.6] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                guard !SettingsSession.shared.isOpen else { return }
                if NSApp.activationPolicy() != .accessory {
                    NSApp.setActivationPolicy(.accessory)
                }
            }
        }
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        guard NSEvent.pressedMouseButtons == 0 else { return }
        if AccessibilityClient.shouldRestoreHandoff {
            AccessibilityClient.reapplyHandoff()
            return
        }
        guard !SettingsSession.shared.isOpen else { return }
        if NSApp.activationPolicy() != .accessory {
            NSApp.setActivationPolicy(.accessory)
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        DockModel.shared.stop()
    }
}

/// The Settings scene window on newer macOS is a glass window whose
/// `canBecomeKeyWindow` returns false, so `makeKeyWindow` does nothing.
/// The hidden settings host is the same kind of window and must still refuse
/// key, or a dock click leaves McDock frontmost.
private enum GlassSettingsWindow {
    static func allowKey() {
        let names = ["_NSGlassEffectWindow", "AppKit._NSGlassEffectWindow"]
        let selector = NSSelectorFromString("canBecomeKeyWindow")
        let implementation = unsafeBitCast(
            mcdockGlassCanBecomeKey as @convention(c) (AnyObject, Selector) -> Int8,
            to: IMP.self
        )
        for name in names {
            guard let cls: AnyClass = NSClassFromString(name),
                  let method = class_getInstanceMethod(cls, selector) else {
                continue
            }
            if let superclass = class_getSuperclass(cls),
               class_getInstanceMethod(superclass, selector) == method {
                class_addMethod(cls, selector, implementation, "c@:")
            } else {
                method_setImplementation(method, implementation)
            }
            return
        }
    }
}

private func mcdockGlassCanBecomeKey(_ object: AnyObject, _ cmd: Selector) -> Int8 {
    _ = cmd
    guard let window = object as? NSWindow else { return 1 }
    if window.identifier?.rawValue == "settings-host" || window.alphaValue == 0 {
        return 0
    }
    return 1
}
