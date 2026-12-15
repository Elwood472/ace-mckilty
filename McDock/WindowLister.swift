import AppKit
import ApplicationServices

@_silgen_name("_AXUIElementGetWindow")
private func copyWindowID(_ element: AXUIElement, _ identifier: UnsafeMutablePointer<CGWindowID>) -> AXError

private struct FrontProcess {
    var high: UInt32 = 0
    var low: UInt32 = 0
}

@_silgen_name("GetProcessForPID")
private func copyProcess(for pid: pid_t, _ process: inout FrontProcess) -> OSStatus

@_silgen_name("_SLPSSetFrontProcessWithOptions")
private func setFrontProcess(_ process: inout FrontProcess, _ windowID: UInt32, _ mode: UInt32) -> Int32

@_silgen_name("SLPSPostEventRecordTo")
private func postFrontEvent(_ process: inout FrontProcess, _ bytes: UnsafeMutablePointer<UInt8>) -> Int32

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

    /// Raises this window and makes its app key. Yielding is only a request,
    /// and macOS drops it while the settings host is the active app, so the
    /// click never moved focus. The window id is the one on this dock's screen.
    static func raise(_ element: AXUIElement, in pid: pid_t) {
        let application = AXUIElementCreateApplication(pid)
        let windowID = windowID(of: element) ?? 0
        handedOffPID = pid
        handedOffWindow = windowID
        handoffUntil = Date().addingTimeInterval(0.45)
        releaseActivation(for: pid)
        makeAppKey(pid: pid, windowID: windowID)
        focus(element, of: application)
        NSRunningApplication(processIdentifier: pid)?.unhide()
        NSRunningApplication(processIdentifier: pid)?.activate(options: [])
        for delay in [0.05, 0.12] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                guard Date() < handoffUntil else { return }
                releaseActivation(for: pid)
                makeAppKey(pid: pid, windowID: windowID)
                focus(element, of: application)
            }
        }
    }

    static func focus(pid: pid_t) {
        let application = AXUIElementCreateApplication(pid)
        releaseActivation(for: pid)
        setBool(application, kAXFrontmostAttribute, true)
        NSRunningApplication(processIdentifier: pid)?.activate(options: [])
    }

    /// The dock item already knows the on-screen window id. Use it when the
    /// Accessibility element cannot be matched, so the click still makes that
    /// window's app key.
    static func focus(pid: pid_t, windowID: CGWindowID) {
        handedOffPID = pid
        handedOffWindow = windowID
        handoffUntil = Date().addingTimeInterval(0.45)
        releaseActivation(for: pid)
        makeAppKey(pid: pid, windowID: windowID)
        let application = AXUIElementCreateApplication(pid)
        setBool(application, kAXFrontmostAttribute, true)
        NSRunningApplication(processIdentifier: pid)?.unhide()
        NSRunningApplication(processIdentifier: pid)?.activate(options: [])
        for delay in [0.05, 0.12] {
            DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
                guard Date() < handoffUntil else { return }
                releaseActivation(for: pid)
                makeAppKey(pid: pid, windowID: windowID)
            }
        }
    }

    static var shouldRestoreHandoff: Bool {
        handedOffWindow != 0 && Date() < handoffUntil
    }

    static func endHandoff() {
        handoffUntil = .distantPast
    }

    static func reapplyHandoff() {
        guard !reapplying, shouldRestoreHandoff, let handedOffPID else { return }
        reapplying = true
        makeAppKey(pid: handedOffPID, windowID: handedOffWindow)
        reapplying = false
    }

    /// McDock stays accessory except while Settings is open. Either way it has
    /// to stop being the key app before the clicked window can become key.
    private static func releaseActivation(for pid: pid_t) {
        if !SettingsSession.shared.isOpen, NSApp.activationPolicy() != .accessory {
            NSApp.setActivationPolicy(.accessory)
        }
        guard NSApp.isActive else { return }
        if let running = NSRunningApplication(processIdentifier: pid) {
            NSApp.yieldActivation(to: running)
        }
        NSApp.deactivate()
    }

    /// Makes this process key with this window, which is what a Dock click does.
    /// `kCPSUserGenerated` (0x200) marks the change as the user's click.
    private static func makeAppKey(pid: pid_t, windowID: CGWindowID) {
        guard windowID != 0 else { return }
        var process = FrontProcess()
        guard copyProcess(for: pid, &process) == 0 else { return }
        _ = setFrontProcess(&process, windowID, 0x200)
        for kind: UInt8 in [0x01, 0x02] {
            var bytes = [UInt8](repeating: 0, count: 0xF8)
            bytes[0x04] = 0xF8
            bytes[0x08] = kind
            bytes[0x3A] = 0x10
            for index in 0..<0x10 {
                bytes[0x20 + index] = 0xFF
            }
            withUnsafeBytes(of: windowID) { raw in
                for (offset, byte) in raw.enumerated() {
                    bytes[0x3C + offset] = byte
                }
            }
            bytes.withUnsafeMutableBufferPointer { pointer in
                guard let base = pointer.baseAddress else { return }
                _ = postFrontEvent(&process, base)
            }
        }
    }

    private static var handedOffPID: pid_t?
    private static var handedOffWindow: CGWindowID = 0
    private static var handoffUntil = Date.distantPast
    private static var reapplying = false

    private static func focus(_ element: AXUIElement, of application: AXUIElement) {
        AXUIElementSetAttributeValue(application, kAXFocusedWindowAttribute as CFString, element)
        AXUIElementPerformAction(element, kAXRaiseAction as CFString)
        setBool(element, kAXMainAttribute, true)
        setBool(application, kAXFrontmostAttribute, true)
    }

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
