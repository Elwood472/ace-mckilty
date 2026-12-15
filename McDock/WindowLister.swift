import AppKit
import ApplicationServices

@_silgen_name("_AXUIElementGetWindow")
private func copyWindowID(_ element: AXUIElement, _ identifier: UnsafeMutablePointer<CGWindowID>) -> AXError

struct RawWindow {
    var pid: pid_t
    var bundleID: String?
    var title: String
    var quartzFrame: CGRect
    var minimized: Bool
    var windowNumber: UInt32? = nil
}

struct AXWindow {
    var element: AXUIElement
    var quartzFrame: CGRect
    var title: String
    var minimized: Bool
}

enum WindowLister {
    static func displayBounds() -> [DisplayBounds] {
        NSScreen.screens.compactMap { screen in
            let id = screen.displayID
            guard id != 0 else { return nil }
            return DisplayBounds(id: id, quartz: CGDisplayBounds(id))
        }
    }

    /// Windows currently on screen, front to back.
    ///
    /// Screen Recording is not required for bounds and owning pids. It only
    /// fills in window titles. `CGPreflightScreenCaptureAccess()` stays false
    /// for the ad-hoc app in /Applications even when that switch is on, and
    /// returning there dropped every window. The Xcode Debug app passed the
    /// preflight, so the same list showed icons.
    static func onScreenWindows() -> [RawWindow] {
        guard let info = CGWindowListCopyWindowInfo(
            [.optionOnScreenOnly, .excludeDesktopElements],
            kCGNullWindowID
        ) else {
            return []
        }
        let list = dictionaries(in: info)

        var windows: [RawWindow] = []
        for entry in list {
            let layer = Int(number(entry[kCGWindowLayer as String]) ?? 0)
            guard layer == 0 else { continue }
            let alpha = number(entry[kCGWindowAlpha as String]) ?? 1
            guard alpha > 0.01 else { continue }
            guard let pid = pid(entry[kCGWindowOwnerPID as String]), pid != getpid() else { continue }
            guard let frame = quartzBounds(entry[kCGWindowBounds as String]) else { continue }
            guard frame.width >= 24, frame.height >= 24 else { continue }
            guard let app = NSRunningApplication(processIdentifier: pid),
                  app.activationPolicy == .regular,
                  !app.isHidden else { continue }
            let title = entry[kCGWindowName as String] as? String ?? ""
            let rawNumber = (entry[kCGWindowNumber as String] as? NSNumber)?.uint32Value
            windows.append(RawWindow(
                pid: pid,
                bundleID: app.bundleIdentifier,
                title: title,
                quartzFrame: frame,
                minimized: false,
                windowNumber: rawNumber == 0 ? nil : rawNumber
            ))
        }
        return windows
    }

    static func accessibilityWindows(includeMinimized: Bool) -> [RawWindow] {
        var windows: [RawWindow] = []
        for app in regularApps() where !app.isHidden {
            for window in AccessibilityClient.windows(for: app.processIdentifier) {
                if window.minimized && !includeMinimized { continue }
                guard window.quartzFrame.width >= 24, window.quartzFrame.height >= 24 else { continue }
                windows.append(RawWindow(
                    pid: app.processIdentifier,
                    bundleID: app.bundleIdentifier,
                    title: window.title,
                    quartzFrame: window.quartzFrame,
                    minimized: window.minimized
                ))
            }
        }
        return windows
    }

    static func minimizedWindows() -> [RawWindow] {
        var windows: [RawWindow] = []
        for app in regularApps() where !app.isHidden {
            for window in AccessibilityClient.windows(for: app.processIdentifier) where window.minimized {
                guard window.quartzFrame.width >= 24, window.quartzFrame.height >= 24 else { continue }
                windows.append(RawWindow(
                    pid: app.processIdentifier,
                    bundleID: app.bundleIdentifier,
                    title: window.title,
                    quartzFrame: window.quartzFrame,
                    minimized: true
                ))
            }
        }
        return windows
    }

    static func regularApps() -> [NSRunningApplication] {
        NSWorkspace.shared.runningApplications.filter { app in
            app.processIdentifier != getpid() && app.activationPolicy == .regular
        }
    }

    private static func number(_ value: Any?) -> Double? {
        if let number = value as? NSNumber { return number.doubleValue }
        if let number = value as? Double { return number }
        if let number = value as? Int { return Double(number) }
        return nil
    }

    private static func pid(_ value: Any?) -> pid_t? {
        if let number = value as? NSNumber { return number.int32Value }
        if let number = value as? Int32 { return number }
        if let number = value as? Int { return pid_t(number) }
        return nil
    }

    private static func quartzBounds(_ value: Any?) -> CGRect? {
        let dict: [String: Any]
        if let bridged = value as? [String: Any] {
            dict = bridged
        } else if let bridged = value as? NSDictionary {
            var copied: [String: Any] = [:]
            for (key, entry) in bridged {
                if let key = key as? String { copied[key] = entry }
            }
            dict = copied
        } else {
            return nil
        }
        func cg(_ key: String) -> CGFloat? {
            if let number = dict[key] as? NSNumber { return CGFloat(number.doubleValue) }
            if let number = dict[key] as? Double { return CGFloat(number) }
            if let number = dict[key] as? Int { return CGFloat(number) }
            return nil
        }
        guard let x = cg("X"), let y = cg("Y"), let width = cg("Width"), let height = cg("Height") else {
            return nil
        }
        return CGRect(x: x, y: y, width: width, height: height)
    }

    /// The Swift bridge to `[[String: Any]]` is what the Xcode run uses. When
    /// that cast comes back empty for a non-empty CoreFoundation array, walk
    /// the array so the installed app still sees those windows.
    private static func dictionaries(in info: CFArray) -> [[String: Any]] {
        if let bridged = info as? [[String: Any]], !bridged.isEmpty {
            return bridged
        }
        let array = info as NSArray
        guard array.count > 0 else { return [] }
        var entries: [[String: Any]] = []
        entries.reserveCapacity(array.count)
        for case let entry as NSDictionary in array {
            var copied: [String: Any] = [:]
            for (key, value) in entry {
                if let key = key as? String {
                    copied[key] = value
                }
            }
            if !copied.isEmpty {
                entries.append(copied)
            }
        }
        return entries
    }
}

enum AccessibilityClient {
    /// True when System Settings has Accessibility allowed for this app.
    ///
    /// `AXIsProcessTrusted()` can stay false for a menu-bar app after the
    /// permission is already allowed. A successful system-wide read counts too.
    static func readTrust() -> Bool {
        if AXIsProcessTrusted() { return true }
        let system = AXUIElementCreateSystemWide()
        var value: CFTypeRef?
        let error = AXUIElementCopyAttributeValue(system, kAXFocusedApplicationAttribute as CFString, &value)
        return error == .success || error == .noValue
    }

    @discardableResult
    static func prompt() -> Bool {
        let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        let options = [key: true] as CFDictionary
        return readTrust() || AXIsProcessTrustedWithOptions(options)
    }

    static func windows(for pid: pid_t) -> [AXWindow] {
        let application = AXUIElementCreateApplication(pid)
        _ = AXUIElementSetMessagingTimeout(application, 0.25)
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(application, kAXWindowsAttribute as CFString, &value) == .success,
              let value else {
            return []
        }
        return elements(in: value).compactMap { element in
            guard string(element, kAXRoleAttribute) == (kAXWindowRole as String) else { return nil }
            guard let frame = frame(of: element) else { return nil }
            return AXWindow(
                element: element,
                quartzFrame: frame,
                title: string(element, kAXTitleAttribute),
                minimized: bool(element, kAXMinimizedAttribute)
            )
        }
    }

    static func raise(_ element: AXUIElement) {
        AXUIElementPerformAction(element, kAXRaiseAction as CFString)
        setBool(element, kAXMainAttribute, true)
    }

    /// The window number from the on-screen list. Chrome's Accessibility frame
    /// can describe a different display than the one the window is actually on.
    static func windowID(of element: AXUIElement) -> CGWindowID? {
        var identifier = CGWindowID(0)
        guard copyWindowID(element, &identifier) == .success, identifier != 0 else { return nil }
        return identifier
    }

    /// Raises this one window and makes its app key. The app is activated once
    /// from this click, and the follow-up only raises this element. Unhiding
    /// would order every window of the app forward.
    static func raise(_ element: AXUIElement, in pid: pid_t) {
        raiseOne(element, pid: pid)
    }

    static func focus(pid: pid_t) {
        let application = AXUIElementCreateApplication(pid)
        setBool(application, kAXFrontmostAttribute, true)
        activateOnce(pid)
    }

    /// The dock item already knows the on-screen window id. Focus that window
    /// when its Accessibility element was not paired on the first try.
    static func focus(pid: pid_t, windowID knownWindowID: CGWindowID) {
        guard let element = windows(for: pid).first(where: { windowID(of: $0.element) == knownWindowID })?.element else {
            return
        }
        raiseOne(element, pid: pid)
    }

    static var shouldRestoreHandoff: Bool {
        handedOffElement != nil && Date() < handoffUntil
    }

    static func endHandoff() {
        handoffUntil = .distantPast
        focusGeneration += 1
    }

    static func reapplyHandoff() {
        guard !reapplying, shouldRestoreHandoff, let handedOffElement, let handedOffPID else { return }
        reapplying = true
        raiseOnly(handedOffElement, of: AXUIElementCreateApplication(handedOffPID))
        reapplying = false
    }

    private static func raiseOne(_ element: AXUIElement, pid: pid_t) {
        focusGeneration += 1
        let generation = focusGeneration
        handedOffPID = pid
        handedOffElement = element
        handoffUntil = Date().addingTimeInterval(0.45)
        let application = AXUIElementCreateApplication(pid)
        raiseOnly(element, of: application)
        setBool(application, kAXFrontmostAttribute, true)
        activateOnce(pid)
        for delay in [0.0, 0.12] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                guard generation == focusGeneration else { return }
                // Raise this element only. A second activation orders the
                // app's other windows forward.
                AXUIElementSetAttributeValue(application, kAXFocusedWindowAttribute as CFString, element)
                AXUIElementPerformAction(element, kAXRaiseAction as CFString)
                setBool(element, kAXMainAttribute, true)
            }
        }
    }

    /// One user-initiated activation, with no unhide. Unhiding orders every
    /// window of the app forward. `activate(from:)` is ignored unless the app
    /// that received the click is frontmost, so this becomes active, yields,
    /// and then activates the clicked app once.
    private static func activateOnce(_ pid: pid_t) {
        guard !activating else { return }
        guard let running = NSRunningApplication(processIdentifier: pid), !running.isTerminated else { return }
        activating = true
        resignSettingsHost()
        let wasAccessory = NSApp.activationPolicy() == .accessory
        if !NSApp.isActive {
            if wasAccessory, !SettingsSession.shared.isOpen {
                NSApp.setActivationPolicy(.regular)
            }
            NSApp.activate(options: [.activateIgnoringOtherApps])
            resignSettingsHost()
        }
        if NSApp.isActive {
            NSApp.yieldActivation(to: running)
        }
        _ = running.activate(from: NSRunningApplication.current, options: [])
        activating = false
        guard wasAccessory, !SettingsSession.shared.isOpen else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            guard !SettingsSession.shared.isOpen, !activating else { return }
            if NSApp.activationPolicy() != .accessory {
                NSApp.setActivationPolicy(.accessory)
            }
        }
    }

    private static func resignSettingsHost() {
        for window in NSApp.windows where window.identifier?.rawValue == "settings-host" && window.isKeyWindow {
            window.resignKey()
        }
    }

    /// Raises this element and makes it the focused window. Does not unhide
    /// the app and does not activate it. Frontmost is not set here: that
    /// asks the app to order every window forward.
    private static func raiseOnly(_ element: AXUIElement, of application: AXUIElement) {
        AXUIElementSetAttributeValue(application, kAXFocusedWindowAttribute as CFString, element)
        AXUIElementPerformAction(element, kAXRaiseAction as CFString)
        setBool(element, kAXMainAttribute, true)
    }

    private static var handedOffPID: pid_t?
    private static var handedOffElement: AXUIElement?
    private static var handoffUntil = Date.distantPast
    private static var focusGeneration = 0
    private static var reapplying = false
    private static var activating = false

    static func setMinimized(_ element: AXUIElement, _ minimized: Bool) {
        setBool(element, kAXMinimizedAttribute, minimized)
    }

    static func move(_ element: AXUIElement, to frame: CGRect, resize: Bool) {
        if bool(element, "AXFullScreen") {
            setBool(element, "AXFullScreen", false)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
                write(element, frame: frame, resize: true)
                setMinimized(element, false)
                raise(element)
            }
            return
        }
        if bool(element, kAXMinimizedAttribute) {
            setMinimized(element, false)
        }
        write(element, frame: frame, resize: resize)
    }

    private static func write(_ element: AXUIElement, frame: CGRect, resize: Bool) {
        if resize {
            var size = frame.size
            if let value = AXValueCreate(.cgSize, &size) {
                AXUIElementSetAttributeValue(element, kAXSizeAttribute as CFString, value)
            }
        }
        var origin = frame.origin
        if let value = AXValueCreate(.cgPoint, &origin) {
            AXUIElementSetAttributeValue(element, kAXPositionAttribute as CFString, value)
        }
        if resize {
            var size = frame.size
            if let value = AXValueCreate(.cgSize, &size) {
                AXUIElementSetAttributeValue(element, kAXSizeAttribute as CFString, value)
            }
        }
    }

    private static func frame(of element: AXUIElement) -> CGRect? {
        guard let origin = point(element, kAXPositionAttribute),
              let size = size(element, kAXSizeAttribute) else {
            return nil
        }
        return CGRect(origin: origin, size: size)
    }

    private static func point(_ element: AXUIElement, _ attribute: String) -> CGPoint? {
        guard let value = axValue(element, attribute) else { return nil }
        var point = CGPoint.zero
        guard AXValueGetValue(value, .cgPoint, &point) else { return nil }
        return point
    }

    private static func size(_ element: AXUIElement, _ attribute: String) -> CGSize? {
        guard let value = axValue(element, attribute) else { return nil }
        var size = CGSize.zero
        guard AXValueGetValue(value, .cgSize, &size) else { return nil }
        return size
    }

    private static func elements(in raw: CFTypeRef) -> [AXUIElement] {
        if let bridged = raw as? [AXUIElement], !bridged.isEmpty {
            return bridged
        }
        guard CFGetTypeID(raw) == CFArrayGetTypeID() else { return [] }
        let array = unsafeBitCast(raw, to: CFArray.self)
        let count = CFArrayGetCount(array)
        var elements: [AXUIElement] = []
        elements.reserveCapacity(count)
        for index in 0..<count {
            guard let pointer = CFArrayGetValueAtIndex(array, index) else { continue }
            elements.append(Unmanaged<AXUIElement>.fromOpaque(pointer).takeUnretainedValue())
        }
        return elements
    }

    private static func axValue(_ element: AXUIElement, _ attribute: String) -> AXValue? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success,
              let value else {
            return nil
        }
        guard CFGetTypeID(value) == AXValueGetTypeID() else { return nil }
        return (value as! AXValue)
    }

    private static func string(_ element: AXUIElement, _ attribute: String) -> String {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success else {
            return ""
        }
        return value as? String ?? ""
    }

    private static func bool(_ element: AXUIElement, _ attribute: String) -> Bool {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success else {
            return false
        }
        if let number = value as? NSNumber { return number.boolValue }
        return (value as? Bool) ?? false
    }

    private static func setBool(_ element: AXUIElement, _ attribute: String, _ flag: Bool) {
        let value: CFBoolean = flag ? kCFBooleanTrue : kCFBooleanFalse
        AXUIElementSetAttributeValue(element, attribute as CFString, value)
    }
}

final class AXWatch {
    var onWindowsChanged: () -> Void = {}
    var onMinimizedChanged: () -> Void = {}

    private var observers: [pid_t: AXObserver] = [:]

    func sync(pids: [pid_t]) {
        guard AccessibilityClient.readTrust() else {
            stop()
            return
        }
        let wanted = Set(pids)
        for pid in observers.keys where !wanted.contains(pid) {
            remove(pid)
        }
        for pid in wanted where observers[pid] == nil {
            add(pid)
        }
    }

    func stop() {
        for pid in Array(observers.keys) {
            remove(pid)
        }
    }

    private func add(_ pid: pid_t) {
        var observer: AXObserver?
        let callback: AXObserverCallback = { _, _, notification, refcon in
            guard let refcon else { return }
            let watch = Unmanaged<AXWatch>.fromOpaque(refcon).takeUnretainedValue()
            let name = notification as String
            let minimized = name == kAXWindowMiniaturizedNotification as String
                || name == kAXWindowDeminiaturizedNotification as String
            DispatchQueue.main.async {
                if minimized {
                    watch.onMinimizedChanged()
                } else {
                    watch.onWindowsChanged()
                }
            }
        }
        guard AXObserverCreate(pid, callback, &observer) == .success, let observer else { return }
        let application = AXUIElementCreateApplication(pid)
        let notes = [
            kAXWindowCreatedNotification,
            kAXWindowMovedNotification,
            kAXWindowResizedNotification,
            kAXWindowMiniaturizedNotification,
            kAXWindowDeminiaturizedNotification,
            kAXUIElementDestroyedNotification,
            kAXApplicationHiddenNotification,
            kAXApplicationShownNotification,
        ]
        let context = Unmanaged.passUnretained(self).toOpaque()
        for note in notes {
            AXObserverAddNotification(observer, application, note as CFString, context)
        }
        CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .commonModes)
        observers[pid] = observer
    }

    private func remove(_ pid: pid_t) {
        guard let observer = observers.removeValue(forKey: pid) else { return }
        CFRunLoopRemoveSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .commonModes)
    }
}

extension NSScreen {
    /// `NSScreenNumber` is an NSNumber. Casting it to CGDirectDisplayID is nil,
    /// so every screen id was 0, displayBounds() was empty, and group() dropped
    /// every window.
    var displayID: CGDirectDisplayID {
        let key = NSDeviceDescriptionKey("NSScreenNumber")
        if let number = deviceDescription[key] as? NSNumber {
            let id = number.uint32Value
            if id != 0 { return id }
        }
        return 0
    }
}
