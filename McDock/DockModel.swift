import AppKit
import Combine
import ServiceManagement

struct DockWindow {
    var quartzFrame: CGRect
    var title: String
    var minimized: Bool
    var windowNumber: UInt32?
}

struct DockApp: Identifiable {
    let id: String
    let pid: pid_t
    let name: String
    let icon: NSImage
    var isFrontmost: Bool
    let minimizedOnly: Bool
    let windows: [DockWindow]
}

private enum Keys {
    static let iconSize = "iconSize"
    static let magnification = "magnification"
    static let edge = "edge"
    static let hideSystemDock = "hideSystemDock"
    static let showMinimized = "showMinimized"
    static let didFinishSetup = "didFinishSetup"
    static let weHidTheDock = "weHidTheDock"
    static let savedSystemDockAutohide = "savedSystemDockAutohide"
    static let didPromptAccessibility = "didPromptAccessibility"
    static let didPromptCapture = "didPromptCapture"
}

final class DockModel: ObservableObject {
    static let shared = DockModel()

    @Published var iconSize: Double {
        didSet { persist(Keys.iconSize, iconSize); appearanceChanged() }
    }
    @Published var magnification: Double {
        didSet { persist(Keys.magnification, magnification); appearanceChanged() }
    }
    @Published var edgeChoice: String {
        didSet { persist(Keys.edge, edgeChoice); appearanceChanged() }
    }
    @Published var showMinimized: Bool {
        didSet {
            persist(Keys.showMinimized, showMinimized)
            minimizedDirty = true
            scheduleRefresh()
        }
    }
    @Published var hideSystemDock: Bool {
        didSet {
            guard !loading else { return }
            UserDefaults.standard.set(hideSystemDock, forKey: Keys.hideSystemDock)
            applyHidePolicy()
        }
    }
    @Published var launchAtLogin: Bool {
        didSet { updateLoginItem() }
    }

    @Published private(set) var accessibilityTrusted = false
    @Published private(set) var screenCaptureTrusted = false
    @Published private(set) var screenCaptureNeedsRestart = false
    @Published var loginItemError: String?
    @Published private(set) var loginItemNote: String?

    var hasFinishedSetup: Bool {
        defaults.bool(forKey: Keys.didFinishSetup)
    }

    let panels = DockPanelController()

    private let defaults = UserDefaults.standard
    private let watch = AXWatch()
    private var loading = true
    private var started = false
    private var stopped = false
    private var cgWorks = false
    private var requestedScreenCapture = false
    private var minimizedCache: [RawWindow] = []
    private var minimizedDirty = true
    private var lastMinimizedFetch = Date.distantPast
    private var latest: [CGDirectDisplayID: [DockApp]] = [:]
    private var lastSignature = ""
    private var poll: Timer?
    private var refreshItem: DispatchWorkItem?
    private var workspaceObservers: [NSObjectProtocol] = []
    private var appObservers: [NSObjectProtocol] = []

    private init() {
        let storedSize = defaults.object(forKey: Keys.iconSize) as? Double
        iconSize = storedSize ?? 48
        magnification = defaults.object(forKey: Keys.magnification) as? Double ?? 1.25
        edgeChoice = defaults.string(forKey: Keys.edge) ?? "follow"
        showMinimized = defaults.object(forKey: Keys.showMinimized) as? Bool ?? true
        hideSystemDock = defaults.bool(forKey: Keys.hideSystemDock)
        launchAtLogin = false
        loading = false
    }

    func start() {
        guard !started else { return }
        started = true
        if defaults.object(forKey: Keys.iconSize) == nil {
            let size = Double(SystemDock.tileSize())
            defaults.set(size, forKey: Keys.iconSize)
            loading = true
            iconSize = size
            loading = false
        }
        loading = true
        let status = SMAppService.mainApp.status
        launchAtLogin = status == .enabled || status == .requiresApproval
        loading = false
        applyLoginStatus(status)

        panels.onActivate = { [weak self] itemID, pid, display in
            self?.activate(itemID: itemID, pid: pid, on: display)
        }
        panels.onHide = { pid in
            NSRunningApplication(processIdentifier: pid)?.hide()
        }
        panels.onQuit = { pid in
            NSRunningApplication(processIdentifier: pid)?.terminate()
        }
        panels.onReveal = { pid in
            guard let url = NSRunningApplication(processIdentifier: pid)?.bundleURL else { return }
            NSWorkspace.shared.activateFileViewerSelecting([url])
        }
        panels.onMove = { [weak self] itemID, pid, source, destination in
            self?.move(itemID: itemID, pid: pid, from: source, to: destination)
        }

        watch.onWindowsChanged = { [weak self] in self?.scheduleRefresh() }
        watch.onMinimizedChanged = { [weak self] in
            self?.minimizedDirty = true
            self?.scheduleRefresh()
        }

        observeWorkspace()
        let timer = Timer(timeInterval: 0.25, repeats: true) { [weak self] _ in
            self?.refresh()
        }
        RunLoop.main.add(timer, forMode: .common)
        poll = timer

        if noteAccessibilityTrust() {
            // Already allowed. Login used to open Permissions because the first
            // Accessibility read can fail before the session is ready, and any
            // failure was treated as setup still unfinished.
            noteSetupFinished()
            applyHidePolicy()
        } else {
            let attempts = defaults.bool(forKey: Keys.didFinishSetup) ? 4 : 1
            recheckTrustBeforeSetup(attemptsLeft: attempts)
        }
        refresh()
    }

    /// Accessibility is the permission the docks require. Screen Recording is
    /// optional, so a missing or not-yet-applied recording grant does not open
    /// Permissions. Login can answer the Accessibility read late, so an
    /// already finished setup gets a few tries before the form is shown.
    private func recheckTrustBeforeSetup(attemptsLeft: Int) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
            guard let self, !self.stopped else { return }
            if self.noteAccessibilityTrust() {
                self.noteSetupFinished()
                self.applyHidePolicy()
                self.refresh()
                return
            }
            if attemptsLeft > 1 {
                self.recheckTrustBeforeSetup(attemptsLeft: attemptsLeft - 1)
                return
            }
            self.showSetup()
        }
    }

    private func noteSetupFinished() {
        if !defaults.bool(forKey: Keys.didFinishSetup) {
            defaults.set(true, forKey: Keys.didFinishSetup)
        }
    }

    func stop() {
        guard !stopped else { return }
        stopped = true
        poll?.invalidate()
        refreshItem?.cancel()
        watch.stop()
        let workspace = NSWorkspace.shared.notificationCenter
        for token in workspaceObservers {
            workspace.removeObserver(token)
        }
        for token in appObservers {
            NotificationCenter.default.removeObserver(token)
        }
        panels.hideAll()
        restoreSystemDock()
    }

    func showSetup() {
        SetupPresenter.shared.show()
    }

    func showSettings() {
        // The menu item is wired to this method. `showSettingsWindow:` never
        // arrives: an accessory menu-bar app has no main menu to receive it,
        // so the click did nothing. Open the existing Settings view after the
        // menu closes.
        DispatchQueue.main.async {
            SettingsPresenter.shared.show()
        }
    }

    func finishSetup(hideMacDock: Bool) {
        defaults.set(true, forKey: Keys.didFinishSetup)
        hideSystemDock = hideMacDock
        SetupPresenter.shared.close()
        refresh()
    }

    func requestAccessibility() {
        if noteAccessibilityTrust() || AccessibilityClient.prompt() {
            accessibilityTrusted = true
            refresh()
            return
        }
        if defaults.bool(forKey: Keys.didPromptAccessibility) {
            openPrivacy("Privacy_Accessibility")
        }
        defaults.set(true, forKey: Keys.didPromptAccessibility)
    }

    func requestScreenCapture() {
        let before = CGPreflightScreenCaptureAccess()
        requestedScreenCapture = true
        let granted = CGRequestScreenCaptureAccess()
        if granted && !before {
            screenCaptureNeedsRestart = true
        } else if !granted && defaults.bool(forKey: Keys.didPromptCapture) {
            openPrivacy("Privacy_ScreenCapture")
        }
        defaults.set(true, forKey: Keys.didPromptCapture)
        refresh()
    }

    func relaunch() {
        let url = Bundle.main.bundleURL
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.createsNewApplicationInstance = true
        NSWorkspace.shared.openApplication(at: url, configuration: configuration) { _, _ in
            DispatchQueue.main.async {
                NSApp.terminate(nil)
            }
        }
    }

    func resolvedEdge() -> DockEdge {
        switch edgeChoice {
        case DockEdge.left.rawValue:
            return .left
        case DockEdge.right.rawValue:
            return .right
        case DockEdge.bottom.rawValue:
            return .bottom
        default:
            return SystemDock.edge()
        }
    }

    private func scheduleRefresh() {
        refreshItem?.cancel()
        let item = DispatchWorkItem { [weak self] in
            self?.refresh()
        }
        refreshItem = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05, execute: item)
    }

    private func refresh() {
        if !Thread.isMainThread {
            DispatchQueue.main.async { [weak self] in self?.refresh() }
            return
        }
        guard started, !stopped else { return }

        if !accessibilityTrusted {
            noteAccessibilityTrust()
        }
        let capture = CGPreflightScreenCaptureAccess()
        if screenCaptureTrusted != capture { screenCaptureTrusted = capture }
        guard accessibilityTrusted else {
            panels.hideAll()
            latest = [:]
            lastSignature = ""
            return
        }

        if minimizedDirty || Date().timeIntervalSince(lastMinimizedFetch) > 1 {
            minimizedCache = showMinimized ? WindowLister.minimizedWindows() : []
            lastMinimizedFetch = Date()
            minimizedDirty = false
        }

        let onScreen = WindowLister.onScreenWindows()
        let visible: [RawWindow]
        let zOrdered: Bool
        if !onScreen.isEmpty {
            cgWorks = true
            if screenCaptureNeedsRestart { screenCaptureNeedsRestart = false }
            visible = onScreen
            zOrdered = true
        } else {
            cgWorks = false
            visible = WindowLister.accessibilityWindows(includeMinimized: false)
            zOrdered = false
        }
        if requestedScreenCapture && capture && !cgWorks && otherAppIsFrontmost {
            if !screenCaptureNeedsRestart { screenCaptureNeedsRestart = true }
        }

        let grouped = group(visible + minimizedCache, zOrdered: zOrdered)
        let signature = Self.signature(grouped)
        let changed = signature != lastSignature
        if changed {
            lastSignature = signature
            latest = grouped
        }
        panels.sync(
            docks: latest,
            appearance: appearance,
            screens: NSScreen.screens,
            force: changed
        )
        watch.sync(pids: WindowLister.regularApps().map(\.processIdentifier))
    }

    private var otherAppIsFrontmost: Bool {
        guard let front = NSWorkspace.shared.frontmostApplication else { return false }
        return front.processIdentifier != getpid() && front.activationPolicy == .regular
    }

    private var appearance: DockAppearance {
        DockAppearance(
            iconSize: CGFloat(iconSize),
            magnification: CGFloat(magnification),
            edge: resolvedEdge()
        )
    }

    private func appearanceChanged() {
        guard !loading, started else { return }
        panels.sync(docks: latest, appearance: appearance, screens: NSScreen.screens, force: true)
    }

    private func group(_ windows: [RawWindow], zOrdered: Bool) -> [CGDirectDisplayID: [DockApp]] {
        let displays = WindowLister.displayBounds()
        struct Collected {
            var pid: pid_t
            var name: String
            var icon: NSImage
            var windows: [(rank: Int, window: RawWindow)] = []
        }
        var buckets: [CGDirectDisplayID: [String: Collected]] = [:]
        let frontPID = NSWorkspace.shared.frontmostApplication?.processIdentifier

        for (rank, window) in windows.enumerated() {
            guard let app = NSRunningApplication(processIdentifier: window.pid) else { continue }
            if isFinderDesktop(window, displays: displays) { continue }
            guard let displayID = WindowPlacement.displayID(containingCenterOf: window.quartzFrame, displays: displays) else {
                continue
            }
            let key = window.bundleID ?? "pid:\(window.pid)"
            var map = buckets[displayID] ?? [:]
            var bucket = map[key] ?? Collected(
                pid: window.pid,
                name: app.localizedName ?? window.bundleID ?? "App",
                icon: icon(for: app)
            )
            bucket.windows.append((rank, window))
            map[key] = bucket
            buckets[displayID] = map
        }

        var result: [CGDirectDisplayID: [DockApp]] = [:]
        for display in displays {
            let map = buckets[display.id] ?? [:]
            struct Item {
                var app: DockApp
                var rank: Int
            }
            var items: [Item] = []
            let orderedApps = map.sorted {
                $0.value.name.localizedCaseInsensitiveCompare($1.value.name) == .orderedAscending
            }
            for (key, bucket) in orderedApps {
                let ordered = bucket.windows.sorted { lhs, rhs in
                    let byTitle = lhs.window.title.localizedCaseInsensitiveCompare(rhs.window.title)
                    if byTitle != .orderedSame { return byTitle == .orderedAscending }
                    return lhs.rank < rhs.rank
                }
                let multiple = ordered.count > 1
                var usedNames = Set<String>()
                for (offset, entry) in ordered.enumerated() {
                    let window = entry.window
                    let id: String
                    let name: String
                    if multiple {
                        if let number = window.windowNumber {
                            id = "\(key)#\(number)"
                        } else {
                            id = "\(key)#\(offset)"
                        }
                        let title = window.title.trimmingCharacters(in: .whitespacesAndNewlines)
                        let proposed = title.isEmpty ? "\(bucket.name) \(offset + 1)" : title
                        name = uniqueLabel(proposed, used: &usedNames)
                    } else {
                        id = key
                        name = bucket.name
                    }
                    items.append(Item(
                        app: DockApp(
                            id: id,
                            pid: bucket.pid,
                            name: name,
                            icon: bucket.icon,
                            isFrontmost: false,
                            minimizedOnly: window.minimized,
                            windows: [DockWindow(
                                quartzFrame: window.quartzFrame,
                                title: window.title,
                                minimized: window.minimized,
                                windowNumber: window.windowNumber
                            )]
                        ),
                        rank: entry.rank
                    ))
                }
            }
            let frontRank = zOrdered
                ? items.filter { !$0.app.minimizedOnly }.map(\.rank).min()
                : nil
            var markedFront = false
            result[display.id] = items.map { item in
                var app = item.app
                if zOrdered, let frontRank {
                    app.isFrontmost = item.rank == frontRank
                } else if !markedFront, app.pid == frontPID, !app.minimizedOnly {
                    app.isFrontmost = true
                    markedFront = true
                }
                return app
            }
        }
        return result
    }

    private func uniqueLabel(_ proposed: String, used: inout Set<String>) -> String {
        if used.insert(proposed).inserted { return proposed }
        var suffix = 2
        while true {
            let candidate = "\(proposed) \(suffix)"
            if used.insert(candidate).inserted { return candidate }
            suffix += 1
        }
    }

    private func isFinderDesktop(_ window: RawWindow, displays: [DisplayBounds]) -> Bool {
        guard window.bundleID == "com.apple.finder" else { return false }
        let title = window.title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard title.isEmpty || title == "Desktop" else { return false }
        guard let display = displays.first(where: {
            WindowPlacement.displayID(containingCenterOf: window.quartzFrame, displays: displays) == $0.id
        }) else {
            return false
        }
        let displayArea = display.quartz.width * display.quartz.height
        let windowArea = window.quartzFrame.width * window.quartzFrame.height
        return displayArea > 1 && windowArea / displayArea > 0.9
    }

    private func activate(itemID: String, pid: pid_t, on display: CGDirectDisplayID) {
        let displays = WindowLister.displayBounds()
        let wanted = (latest[display]?.first { $0.id == itemID }?.windows ?? []).filter { window in
            WindowPlacement.displayID(containingCenterOf: window.quartzFrame, displays: displays) == display
        }
        guard !wanted.isEmpty else { return }
        let matches = matchedWindows(
            on: display,
            wanted: wanted,
            among: AccessibilityClient.windows(for: pid),
            displays: displays
        )
        guard !matches.isEmpty else { return }
        for window in matches {
            if window.minimized {
                AccessibilityClient.setMinimized(window.element, false)
            }
            AccessibilityClient.raise(window.element, in: pid)
        }
    }

    private func move(itemID: String, pid: pid_t, from source: CGDirectDisplayID, to destination: CGDirectDisplayID) {
        guard source != destination else { return }
        guard accessibilityTrusted || noteAccessibilityTrust() else {
            showSetup()
            return
        }
        let displays = WindowLister.displayBounds()
        guard let sourceBounds = displays.first(where: { $0.id == source }),
              let destinationBounds = displays.first(where: { $0.id == destination }) else {
            return
        }
        let wanted = (latest[source]?.first { $0.id == itemID }?.windows ?? []).filter { window in
            WindowPlacement.displayID(containingCenterOf: window.quartzFrame, displays: displays) == source
        }
        let matches = matchedWindows(
            on: source,
            wanted: wanted,
            among: AccessibilityClient.windows(for: pid),
            displays: displays
        )
        for window in matches {
            let placed = WindowPlacement.moved(
                window.quartzFrame,
                from: sourceBounds.quartz,
                to: destinationBounds.quartz
            )
            AccessibilityClient.move(window.element, to: placed.frame, resize: placed.resized)
        }
        AccessibilityClient.focus(pid: pid)
        minimizedDirty = true
        scheduleRefresh()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            self?.refresh()
        }
    }

    /// The dock item's frames come from the on-screen list, which is what put
    /// the icon on this display. Pair each of those windows with its own
    /// Accessibility element. Never substitute a window whose frame is on
    /// another display: that is the center Chrome window coming forward when
    /// the right dock is clicked.
    private func matchedWindows(
        on display: CGDirectDisplayID,
        wanted: [DockWindow],
        among windows: [AXWindow],
        displays: [DisplayBounds]
    ) -> [AXWindow] {
        var remaining = windows
        var matched: [AXWindow] = []
        for target in wanted {
            if let number = target.windowNumber,
               let index = remaining.firstIndex(where: { AccessibilityClient.windowID(of: $0.element) == number }) {
                matched.append(remaining.remove(at: index))
                continue
            }
            let title = target.title.trimmingCharacters(in: .whitespacesAndNewlines)
            if !title.isEmpty {
                let titled = remaining.indices.filter { remaining[$0].title == title }
                if titled.count == 1 {
                    matched.append(remaining.remove(at: titled[0]))
                    continue
                }
            }
            if let index = closestIndex(to: target, on: display, in: remaining, displays: displays) {
                matched.append(remaining.remove(at: index))
            }
        }
        return matched
    }

    private func closestIndex(
        to target: DockWindow,
        on display: CGDirectDisplayID,
        in windows: [AXWindow],
        displays: [DisplayBounds]
    ) -> Int? {
        var best: (index: Int, distance: CGFloat)?
        for (index, window) in windows.enumerated() {
            guard WindowPlacement.displayID(containingCenterOf: window.quartzFrame, displays: displays) == display else {
                continue
            }
            let dx = window.quartzFrame.midX - target.quartzFrame.midX
            let dy = window.quartzFrame.midY - target.quartzFrame.midY
            let dw = window.quartzFrame.width - target.quartzFrame.width
            let dh = window.quartzFrame.height - target.quartzFrame.height
            var distance = (dx * dx) + (dy * dy) + (dw * dw) + (dh * dh)
            if window.minimized != target.minimized { distance += 1_000_000 }
            if !target.title.isEmpty, window.title == target.title { distance *= 0.25 }
            if best == nil || distance < best!.distance {
                best = (index, distance)
            }
        }
        return best?.index
    }

    private func applyHidePolicy() {
        if hideSystemDock {
            if !defaults.bool(forKey: Keys.weHidTheDock) {
                defaults.set(SystemDock.autohide(), forKey: Keys.savedSystemDockAutohide)
                defaults.set(true, forKey: Keys.weHidTheDock)
            }
            SystemDock.setAutohide(true)
        } else if defaults.bool(forKey: Keys.weHidTheDock) {
            SystemDock.setAutohide(defaults.bool(forKey: Keys.savedSystemDockAutohide))
            defaults.set(false, forKey: Keys.weHidTheDock)
        }
    }

    private func restoreSystemDock() {
        guard defaults.bool(forKey: Keys.weHidTheDock) else { return }
        SystemDock.setAutohide(defaults.bool(forKey: Keys.savedSystemDockAutohide))
        defaults.set(false, forKey: Keys.weHidTheDock)
    }

    private func updateLoginItem() {
        guard !loading else { return }
        do {
            if launchAtLogin {
                try SMAppService.mainApp.register()
            } else {
                try SMAppService.mainApp.unregister()
            }
            if loginItemError != nil { loginItemError = nil }
            let status = SMAppService.mainApp.status
            applyLoginStatus(status)
            if launchAtLogin && status == .requiresApproval {
                openLoginItems()
            }
        } catch {
            loginItemError = error.localizedDescription
            loading = true
            launchAtLogin = SMAppService.mainApp.status == .enabled
            loading = false
            applyLoginStatus(SMAppService.mainApp.status)
        }
    }

    private func applyLoginStatus(_ status: SMAppService.Status) {
        switch status {
        case .requiresApproval:
            loginItemNote = "Allow McDock in System Settings → General → Login Items."
        case .notFound:
            loginItemNote = "Move McDock to the Applications folder, then turn Open at login on again."
        default:
            loginItemNote = nil
        }
    }

    private func openLoginItems() {
        let urls = [
            "x-apple.systempreferences:com.apple.LoginItems-Settings.extension",
            "x-apple.systempreferences:com.apple.preference.users?LoginItems",
        ]
        for text in urls {
            if let url = URL(string: text), NSWorkspace.shared.open(url) {
                return
            }
        }
    }

    private func observeWorkspace() {
        let center = NSWorkspace.shared.notificationCenter
        let names: [Notification.Name] = [
            NSWorkspace.didLaunchApplicationNotification,
            NSWorkspace.didTerminateApplicationNotification,
            NSWorkspace.didHideApplicationNotification,
            NSWorkspace.didUnhideApplicationNotification,
            NSWorkspace.didActivateApplicationNotification,
        ]
        for name in names {
            let token = center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                self?.minimizedDirty = true
                self?.scheduleRefresh()
            }
            workspaceObservers.append(token)
        }
        let screens = NotificationCenter.default.addObserver(
            forName: NSApplication.didChangeScreenParametersNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.lastSignature = ""
            self?.refresh()
        }
        appObservers.append(screens)
    }

    private func persist(_ key: String, _ value: Any) {
        guard !loading else { return }
        defaults.set(value, forKey: key)
    }

    private func icon(for app: NSRunningApplication) -> NSImage {
        if let icon = app.icon { return icon }
        if let url = app.bundleURL {
            return NSWorkspace.shared.icon(forFile: url.path)
        }
        return NSImage(systemSymbolName: "app.fill", accessibilityDescription: app.localizedName) ?? NSImage()
    }

    @discardableResult
    private func noteAccessibilityTrust() -> Bool {
        guard AccessibilityClient.readTrust() else { return false }
        if !accessibilityTrusted { accessibilityTrusted = true }
        return true
    }

    private func openPrivacy(_ anchor: String) {
        let urls = [
            "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?\(anchor)",
            "x-apple.systempreferences:com.apple.preference.security?\(anchor)",
        ]
        for text in urls {
            if let url = URL(string: text), NSWorkspace.shared.open(url) {
                return
            }
        }
    }

    private static func signature(_ docks: [CGDirectDisplayID: [DockApp]]) -> String {
        docks.keys.sorted().map { id in
            let apps = docks[id] ?? []
            let body = apps.map { app in
                "\(app.id):\(app.isFrontmost ? 1 : 0):\(app.minimizedOnly ? 1 : 0):\(app.windows.count)"
            }.joined(separator: ",")
            return "\(id)[\(body)]"
        }.joined(separator: "|")
    }
}

struct DockAppearance: Equatable {
    var iconSize: CGFloat
    var magnification: CGFloat
    var edge: DockEdge
}
