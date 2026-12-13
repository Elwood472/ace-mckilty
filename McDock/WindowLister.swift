import AppKit
import ApplicationServices

struct RawWindow {
    var pid: pid_t
    var bundleID: String?
    var title: String
    var quartzFrame: CGRect
    var minimized: Bool
}

struct AXWindow {
    var element: AXUIElement
    var quartzFrame: CGRect
    var title: String
    var minimized: Bool
}

enum WindowLister {
    static func displayBounds() -> [DisplayBounds] {
        let screens = NSScreen.screens
        let mapped = screens.compactMap { screen -> DisplayBounds? in
            let id = screen.displayID
            guard id != 0 else { return nil }
            var quartz = CGDisplayBounds(id)
            if quartz.isNull || quartz.width < 1 || quartz.height < 1 {
                quartz = quartzFrame(of: screen)
            }
            return DisplayBounds(id: id, quartz: quartz)
        }
        if !mapped.isEmpty { return mapped }
        guard let screen = NSScreen.main ?? screens.first else { return [] }
        return [DisplayBounds(id: CGMainDisplayID(), quartz: quartzFrame(of: screen))]
    }

    /// Windows currently on screen, front to back. Screen Recording is required
    /// before other apps are included; the list is read even when the preflight
    /// flag is wrong, because that flag can stay false after the grant.
    static func onScreenWindows() -> [RawWindow] {
        guard let info = CGWindowListCopyWindowInfo(
            [.optionOnScreenOnly, .excludeDesktopElements],
            kCGNullWindowID
        ) else {
            return []
        }
        let parsed = windows(in: info)
        let regular = parsed.filter { window in
            guard let app = NSRunningApplication(processIdentifier: window.pid) else { return false }
            return app.activationPolicy == .regular && !app.isHidden
        }
        return regular.isEmpty ? parsed : regular
    }

    private static func quartzFrame(of screen: NSScreen) -> CGRect {
        guard let primary = NSScreen.screens.first else { return screen.frame }
        let frame = screen.frame
        return CGRect(
            x: frame.origin.x,
            y: primary.frame.maxY - frame.maxY,
            width: frame.width,
            height: frame.height
        )
    }

    private static func windows(in info: CFArray) -> [RawWindow] {
        var windows: [RawWindow] = []
        for index in 0..<CFArrayGetCount(info) {
            guard let pointer = CFArrayGetValueAtIndex(info, index) else { continue }
            let entry = Unmanaged<CFDictionary>.fromOpaque(pointer).takeUnretainedValue()
            let layer = intValue(entry, kCGWindowLayer) ?? 0
            guard layer == 0 else { continue }
            let alpha = doubleValue(entry, kCGWindowAlpha) ?? 1
            guard alpha > 0.01 else { continue }
            guard let owner = intValue(entry, kCGWindowOwnerPID) else { continue }
            let pid = pid_t(owner)
            guard pid != getpid() else { continue }
            guard let frame = rectValue(entry, kCGWindowBounds),
                  frame.width >= 24, frame.height >= 24 else { continue }
            let app = NSRunningApplication(processIdentifier: pid)
            windows.append(RawWindow(
                pid: pid,
                bundleID: app?.bundleIdentifier,
                title: stringValue(entry, kCGWindowName) ?? "",
                quartzFrame: frame,
                minimized: false
            ))
        }
        return windows
    }

    private static func rawValue(_ entry: CFDictionary, _ key: CFString) -> AnyObject? {
        guard let pointer = CFDictionaryGetValue(entry, Unmanaged.passUnretained(key).toOpaque()) else {
            return nil
        }
        return Unmanaged<AnyObject>.fromOpaque(pointer).takeUnretainedValue()
    }

    private static func intValue(_ entry: CFDictionary, _ key: CFString) -> Int? {
        guard let value = rawValue(entry, key) as? NSNumber else { return nil }
        return value.intValue
    }

    private static func doubleValue(_ entry: CFDictionary, _ key: CFString) -> Double? {
        guard let value = rawValue(entry, key) as? NSNumber else { return nil }
        return value.doubleValue
    }

    private static func stringValue(_ entry: CFDictionary, _ key: CFString) -> String? {
        rawValue(entry, key) as? String
    }

    private static func rectValue(_ entry: CFDictionary, _ key: CFString) -> CGRect? {
        guard let value = rawValue(entry, key) else { return nil }
        if CFGetTypeID(value) == CFDictionaryGetTypeID() {
            var rect = CGRect.zero
            let dict = unsafeBitCast(value, to: CFDictionary.self)
            if CGRectMakeWithDictionaryRepresentation(dict, &rect) {
                return rect
            }
        }
        return quartzBounds(value)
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
        if NSApp.activationPolicy() != .regular {
            NSApp.setActivationPolicy(.regular)
        }
        NSApp.activate()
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
        return axElements(value).compactMap { element in
            let role = string(element, kAXRoleAttribute)
            if !role.isEmpty && role != (kAXWindowRole as String) { return nil }
            guard let frame = frame(of: element) else { return nil }
            return AXWindow(
                element: element,
                quartzFrame: frame,
                title: string(element, kAXTitleAttribute),
                minimized: bool(element, kAXMinimizedAttribute)
            )
        }
    }

    private static func axElements(_ value: CFTypeRef) -> [AXUIElement] {
        if let elements = value as? [AXUIElement], !elements.isEmpty {
            return elements
        }
        guard CFGetTypeID(value) == CFArrayGetTypeID() else { return [] }
        let array = unsafeBitCast(value, to: CFArray.self)
        return (0..<CFArrayGetCount(array)).compactMap { index in
            guard let pointer = CFArrayGetValueAtIndex(array, index) else { return nil }
            let object = Unmanaged<AnyObject>.fromOpaque(pointer).takeUnretainedValue()
            if let element = object as? AXUIElement { return element }
            return Unmanaged<AXUIElement>.fromOpaque(Unmanaged.passUnretained(object).toOpaque()).takeUnretainedValue()
        }
    }

    static func raise(_ element: AXUIElement) {
        AXUIElementPerformAction(element, kAXRaiseAction as CFString)
        setBool(element, kAXMainAttribute, true)
    }

    static func focus(pid: pid_t) {
        let application = AXUIElementCreateApplication(pid)
        setBool(application, kAXFrontmostAttribute, true)
        _ = NSRunningApplication(processIdentifier: pid)?.activate(options: [])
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
    /// `NSScreenNumber` is an NSNumber. Casting it straight to CGDirectDisplayID
    /// is nil, so every screen was id 0 and every window was dropped.
    var displayID: CGDirectDisplayID {
        if let number = deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber {
            let id = CGDirectDisplayID(number.uint32Value)
            if id != 0 { return id }
        }
        if let main = NSScreen.main, main === self {
            return CGMainDisplayID()
        }
        return 0
    }
}
