import AppKit
import SwiftUI

@main
struct PerScreenDockApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate

    var body: some Scene {
        MenuBarExtra("Per-Screen Dock", systemImage: "dock.rectangle") {
            MenuContent()
        }
        Settings {
            SettingsView()
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        DockModel.shared.start()
    }

    func applicationWillTerminate(_ notification: Notification) {
        DockModel.shared.stop()
    }
}
