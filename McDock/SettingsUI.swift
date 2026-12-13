import AppKit
import SwiftUI

struct MenuContent: View {
    @ObservedObject private var model = DockModel.shared

    var body: some View {
        Button("Settings…") { model.showSettings() }
        Button("Permissions…") { model.showSetup() }
        Divider()
        Toggle("Hide the macOS Dock", isOn: $model.hideSystemDock)
        Divider()
        Button("Quit McDock") { NSApp.terminate(nil) }
    }
}

struct SettingsView: View {
    @ObservedObject private var model = DockModel.shared

    var body: some View {
        Form {
            LabeledContent("Icon size") {
                Slider(value: $model.iconSize, in: 32...80, step: 2)
                    .frame(width: 220)
            }
            LabeledContent("Magnification") {
                HStack {
                    Slider(value: $model.magnification, in: 1...1.6, step: 0.05)
                    Text(model.magnification <= 1.01 ? "Off" : "\(Int((model.magnification - 1) * 100))%")
                        .monospacedDigit()
                        .frame(width: 44, alignment: .trailing)
                }
                .frame(width: 260)
            }
            Picker("Position", selection: $model.edgeChoice) {
                Text("Same as the macOS Dock").tag("follow")
                Text("Bottom").tag("bottom")
                Text("Left").tag("left")
                Text("Right").tag("right")
            }
            Toggle("Show minimized windows on the display they came from", isOn: $model.showMinimized)
            Toggle("Hide the macOS Dock while this app is running", isOn: $model.hideSystemDock)
            Toggle("Open at login", isOn: $model.launchAtLogin)
            if let loginItemError = model.loginItemError {
                Text(loginItemError)
                    .font(.callout)
                    .foregroundStyle(.red)
            }
            Text("Quitting from the menu bar icon puts the macOS Dock back the way it was.")
                .font(.callout)
                .foregroundStyle(.secondary)
        }
        .padding(20)
        .frame(width: 540)
    }
}

struct SetupView: View {
    @ObservedObject private var model = DockModel.shared
    @State private var hideMacDock = true

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("McDock")
                .font(.title2.weight(.semibold))
            Text("Each display gets a dock that lists only the apps with a window on that display. Drag a window to another monitor and its icon follows. Drag an icon onto another dock and the windows on this display move with it.")
                .fixedSize(horizontal: false, vertical: true)

            permissionRow(
                title: "Accessibility",
                detail: "Required, to see windows and to move them. Start stays off until this is allowed for McDock.",
                granted: model.accessibilityTrusted,
                actionTitle: model.accessibilityTrusted ? "Allowed" : "Allow",
                enabled: !model.accessibilityTrusted,
                action: model.requestAccessibility
            )
            if !model.accessibilityTrusted {
                Text("The Per-Screen Dock switch is the previous app. Turning it on does not start McDock. Remove that row with the minus button if it is still listed, allow McDock, then quit and reopen if Start stays off.")
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            permissionRow(
                title: "Screen Recording",
                detail: "So the icon follows a window while you are still dragging it. macOS applies this after you quit and reopen.",
                granted: model.screenCaptureTrusted && !model.screenCaptureNeedsRestart,
                actionTitle: model.screenCaptureTrusted ? "Allowed" : "Allow",
                enabled: !model.screenCaptureTrusted,
                action: model.requestScreenCapture
            )
            if model.screenCaptureNeedsRestart {
                Text("Screen Recording is allowed. Quit and reopen McDock so the icons can follow a window as you drag it.")
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }

            Toggle("Hide the macOS Dock while this app is running", isOn: $hideMacDock)
            Text("Your previous Dock setting is restored when you quit.")
                .font(.callout)
                .foregroundStyle(.secondary)

            HStack {
                Spacer()
                if model.screenCaptureNeedsRestart {
                    Button("Quit and Reopen") { model.relaunch() }
                }
                Button("Start") { model.finishSetup(hideMacDock: hideMacDock) }
                    .keyboardShortcut(.defaultAction)
                    .disabled(!model.accessibilityTrusted)
            }
        }
        .padding(24)
        .frame(width: 480)
        .onAppear {
            if model.hasFinishedSetup {
                hideMacDock = model.hideSystemDock
            }
        }
    }

    private func permissionRow(
        title: String,
        detail: String,
        granted: Bool,
        actionTitle: String,
        enabled: Bool,
        action: @escaping () -> Void
    ) -> some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.headline)
                Text(detail)
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 12)
            Button(actionTitle, action: action)
                .disabled(!enabled)
        }
    }
}

final class SetupPresenter {
    static let shared = SetupPresenter()

    private var window: NSWindow?

    func show() {
        NSApp.activate()
        if window == nil {
            let host = NSHostingController(rootView: SetupView())
            let window = NSWindow(contentViewController: host)
            window.title = "McDock"
            window.styleMask = [.titled, .closable]
            window.isReleasedWhenClosed = false
            window.setContentSize(NSSize(width: 480, height: 560))
            self.window = window
        }
        window?.center()
        window?.makeKeyAndOrderFront(nil)
    }

    func close() {
        window?.orderOut(nil)
    }
}
