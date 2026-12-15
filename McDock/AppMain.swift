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
    }

    func applicationWillTerminate(_ notification: Notification) {
        DockModel.shared.stop()
    }
}

/// The Settings scene window on newer macOS is a glass window whose
/// `canBecomeKeyWindow` returns false, so `makeKeyWindow` does nothing.
private enum GlassSettingsWindow {
    static func allowKey() {
        let names = ["_NSGlassEffectWindow", "AppKit._NSGlassEffectWindow"]
        for name in names {
            guard let cls = NSClassFromString(name),
                  let method = class_getInstanceMethod(cls, NSSelectorFromString("canBecomeKeyWindow")) else {
                continue
            }
            let block: @convention(block) (AnyObject) -> Bool = { _ in true }
            method_setImplementation(method, imp_implementationWithBlock(block))
            return
        }
    }
}
