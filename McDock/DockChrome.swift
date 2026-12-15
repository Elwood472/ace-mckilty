import AppKit

extension NSPasteboard.PasteboardType {
    static let mcDockApp = NSPasteboard.PasteboardType("com.mcdock.app")
}

final class DockPanelController {
    var onActivate: ((String, pid_t, CGDirectDisplayID) -> Void)?
    var onHide: ((pid_t) -> Void)?
    var onQuit: ((pid_t) -> Void)?
    var onReveal: ((pid_t) -> Void)?
    var onMove: ((String, pid_t, CGDirectDisplayID, CGDirectDisplayID) -> Void)?

    private var docks: [CGDirectDisplayID: ScreenDock] = [:]
    private var knownScreens: Set<CGDirectDisplayID> = []

    func sync(docks next: [CGDirectDisplayID: [DockApp]], appearance: DockAppearance, screens: [NSScreen], force: Bool) {
        let ids = Set(screens.map(\.displayID).filter { $0 != 0 })
        if !force, ids == knownScreens {
            return
        }
        knownScreens = ids
        for id in docks.keys where !ids.contains(id) {
            docks[id]?.panel.orderOut(nil)
            docks[id] = nil
        }
        for screen in screens where screen.displayID != 0 {
            let id = screen.displayID
            let dock = docks[id] ?? makeDock(id: id)
            docks[id] = dock
            dock.update(apps: next[id] ?? [], appearance: appearance, screen: screen)
            if !dock.panel.isVisible {
                dock.panel.orderFrontRegardless()
            }
        }
    }

    func hideAll() {
        for dock in docks.values {
            dock.panel.orderOut(nil)
        }
        docks.removeAll()
        knownScreens = []
    }

    private func makeDock(id: CGDirectDisplayID) -> ScreenDock {
        let dock = ScreenDock(displayID: id)
        dock.bar.onActivate = { [weak self] itemID, pid in self?.onActivate?(itemID, pid, id) }
        dock.bar.onHide = { [weak self] pid in self?.onHide?(pid) }
        dock.bar.onQuit = { [weak self] pid in self?.onQuit?(pid) }
        dock.bar.onReveal = { [weak self] pid in self?.onReveal?(pid) }
        dock.bar.onMove = { [weak self] itemID, pid, source in self?.onMove?(itemID, pid, source, id) }
        return dock
    }
}

/// A nonactivating panel answers no from `canBecomeKey`. Current macOS then
/// stops the click inside `NSWindow` before `mouseUp`, so the icon never
/// focuses a window. This panel can become key; the click yields it immediately.
private final class DockPanel: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }
}

private final class ScreenDock {
    let displayID: CGDirectDisplayID
    let panel: NSPanel
    let bar: DockBarView
    private var appearance = DockAppearance(iconSize: 48, magnification: 1, edge: .bottom)
    private var apps: [DockApp] = []

    init(displayID: CGDirectDisplayID) {
        self.displayID = displayID
        panel = DockPanel(
            contentRect: NSRect(x: 0, y: 0, width: 120, height: 64),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        panel.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.dockWindow)) + 1)
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
        panel.isFloatingPanel = true
        panel.hidesOnDeactivate = false
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.isMovable = false
        panel.animationBehavior = .none
        panel.becomesKeyOnlyIfNeeded = false
        panel.acceptsMouseMovedEvents = true
        panel.titleVisibility = .hidden
        panel.titlebarAppearsTransparent = true

        let glass = NSVisualEffectView(frame: panel.contentView?.bounds ?? .zero)
        glass.material = .hudWindow
        glass.blendingMode = .behindWindow
        glass.state = .active
        glass.wantsLayer = true
        glass.layer?.cornerRadius = 20
        glass.layer?.masksToBounds = true
        glass.layer?.borderWidth = 0.5
        glass.layer?.borderColor = NSColor.white.withAlphaComponent(0.22).cgColor
        glass.autoresizingMask = [.width, .height]
        panel.contentView = glass

        bar = DockBarView(frame: glass.bounds)
        bar.displayID = displayID
        bar.autoresizingMask = [.width, .height]
        glass.addSubview(bar)
    }

    func update(apps: [DockApp], appearance: DockAppearance, screen: NSScreen) {
        self.apps = apps
        self.appearance = appearance
        bar.apps = apps
        bar.dockAppearance = appearance
        let mouse = mouseInsidePanel
        let frame = bar.layout(on: screen, edge: appearance.edge, mouse: mouse)
        if !panel.frame.equalTo(frame) {
            panel.setFrame(frame, display: true, animate: false)
        }
    }

    private var mouseInsidePanel: NSPoint? {
        let mouse = NSEvent.mouseLocation
        return panel.frame.contains(mouse) ? mouse : nil
    }
}

final class DockBarView: NSView {
    var displayID: CGDirectDisplayID = 0
    var apps: [DockApp] = []
    var dockAppearance = DockAppearance(iconSize: 48, magnification: 1, edge: .bottom)
    var onActivate: ((String, pid_t) -> Void)?
    var onHide: ((pid_t) -> Void)?
    var onQuit: ((pid_t) -> Void)?
    var onReveal: ((pid_t) -> Void)?
    var onMove: ((String, pid_t, CGDirectDisplayID) -> Void)?

    private var iconViews: [String: DockIconView] = [:]
    private var dropHighlight = false
    private let nameLabel: NSTextField = {
        let label = NSTextField(labelWithString: "")
        label.font = .systemFont(ofSize: 12, weight: .medium)
        label.textColor = NSColor.white.withAlphaComponent(0.92)
        label.lineBreakMode = .byTruncatingTail
        label.alignment = .center
        label.isHidden = true
        return label
    }()

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        addSubview(nameLabel)
        registerForDraggedTypes([.mcDockApp])
        let tracking = NSTrackingArea(
            rect: bounds,
            options: [.mouseMoved, .mouseEnteredAndExited, .activeAlways, .inVisibleRect],
            owner: self,
            userInfo: nil
        )
        addTrackingArea(tracking)
    }

    required init?(coder: NSCoder) {
        return nil
    }

    override func mouseMoved(with event: NSEvent) {
        relayoutFromEvent()
    }

    override func mouseExited(with event: NSEvent) {
        relayoutFromEvent()
    }

    override func draw(_ dirtyRect: NSRect) {
        guard dropHighlight else { return }
        NSColor.white.withAlphaComponent(0.85).setStroke()
        let path = NSBezierPath(roundedRect: bounds.insetBy(dx: 3, dy: 3), xRadius: 16, yRadius: 16)
        path.lineWidth = 2
        path.stroke()
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        guard let source = sourceDisplay(sender), source != displayID else { return [] }
        dropHighlight = true
        needsDisplay = true
        return .move
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        guard let source = sourceDisplay(sender), source != displayID else { return [] }
        return .move
    }

    override func draggingExited(_ sender: NSDraggingInfo?) {
        dropHighlight = false
        needsDisplay = true
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        dropHighlight = false
        needsDisplay = true
        guard let drag = draggedItem(sender), drag.display != displayID else { return false }
        onMove?(drag.itemID, drag.pid, drag.display)
        return true
    }

    @discardableResult
    func layout(on screen: NSScreen, edge: DockEdge, mouse: NSPoint?) -> NSRect {
        syncIcons()
        let visible = screen.visibleFrame
        let spacing: CGFloat = 6
        let pad: CGFloat = 8
        let dot: CGFloat = 10
        let count = apps.count
        let horizontal = edge == .bottom
        let available = max(120, (horizontal ? visible.width : visible.height) - 16)
        var base = dockAppearance.iconSize
        if count > 0 {
            let rest = pad * 2 + CGFloat(count) * base + CGFloat(count - 1) * spacing
            if rest > available {
                base = max(28, (available - pad * 2 - CGFloat(count - 1) * spacing) / CGFloat(count))
            }
        }

        let restLength = count == 0
            ? 96
            : pad * 2 + CGFloat(count) * base + CGFloat(count - 1) * spacing
        let pointer = pointerOffset(mouse: mouse, screen: screen, edge: edge, restLength: restLength, visible: visible)
        let scales = scales(count: count, base: base, spacing: spacing, pad: pad, pointer: pointer, edge: edge, restLength: restLength)
        let showLabel = pointer != nil && count > 0
        let hovered = showLabel ? nearestIndex(count: count, base: base, spacing: spacing, pad: pad, pointer: pointer!, edge: edge, restLength: restLength) : nil

        if horizontal {
            return layoutHorizontal(
                screen: screen,
                base: base,
                spacing: spacing,
                pad: pad,
                dot: dot,
                scales: scales,
                hovered: hovered
            )
        }
        return layoutVertical(
            screen: screen,
            edge: edge,
            base: base,
            spacing: spacing,
            pad: pad,
            dot: dot,
            scales: scales,
            hovered: hovered
        )
    }

    private func layoutHorizontal(
        screen: NSScreen,
        base: CGFloat,
        spacing: CGFloat,
        pad: CGFloat,
        dot: CGFloat,
        scales: [CGFloat],
        hovered: Int?
    ) -> NSRect {
        let visible = screen.visibleFrame
        let labelH: CGFloat = hovered == nil ? 0 : 20
        var frames: [NSRect] = []
        var x = pad
        for scale in scales {
            let side = base * scale
            frames.append(NSRect(x: x, y: pad, width: side, height: side + dot))
            x += side + spacing
        }
        let width = apps.isEmpty ? 96 : max(96, x - spacing + pad)
        let maxSide = (scales.max() ?? 1) * base
        let height = pad + (apps.isEmpty ? base : maxSide) + dot + pad + labelH
        var left = visible.midX - width / 2
        let minLeft = visible.minX + 4
        let maxLeft = visible.maxX - width - 4
        if maxLeft >= minLeft {
            left = min(max(left, minLeft), maxLeft)
        }
        apply(frames: frames, hovered: hovered, labelFrame: NSRect(x: 10, y: height - labelH + 1, width: max(0, width - 20), height: 16))
        return NSRect(x: left, y: visible.minY + 4, width: width, height: height)
    }

    private func layoutVertical(
        screen: NSScreen,
        edge: DockEdge,
        base: CGFloat,
        spacing: CGFloat,
        pad: CGFloat,
        dot: CGFloat,
        scales: [CGFloat],
        hovered: Int?
    ) -> NSRect {
        let visible = screen.visibleFrame
        let labelW: CGFloat = hovered == nil ? 0 : 128
        let maxSide = (scales.max() ?? 1) * base
        let iconColumn = pad + (apps.isEmpty ? base : maxSide) + pad
        let width = apps.isEmpty ? base + pad * 2 : iconColumn + labelW
        var stack: CGFloat = 0
        for scale in scales {
            stack += base * scale + dot
        }
        if scales.count > 1 {
            stack += spacing * CGFloat(scales.count - 1)
        }
        let height = apps.isEmpty ? 96 : pad * 2 + stack

        var frames: [NSRect] = []
        var cursor = height - pad
        let iconX = edge == .left ? pad : labelW + pad
        for scale in scales {
            let side = base * scale
            cursor -= side + dot
            frames.append(NSRect(x: iconX, y: cursor, width: side, height: side + dot))
            cursor -= spacing
        }

        var bottom = visible.midY - height / 2
        let minBottom = visible.minY + 4
        let maxBottom = visible.maxY - height - 4
        if maxBottom >= minBottom {
            bottom = min(max(bottom, minBottom), maxBottom)
        }
        let x = edge == .left ? visible.minX + 4 : visible.maxX - width - 4
        let labelFrame: NSRect
        if let hovered, frames.indices.contains(hovered) {
            let iconFrame = frames[hovered]
            let labelX: CGFloat = edge == .left ? iconColumn - 4 : 6
            labelFrame = NSRect(x: labelX, y: iconFrame.midY - 8, width: max(0, labelW - 10), height: 16)
            nameLabel.alignment = edge == .left ? .left : .right
        } else {
            labelFrame = .zero
        }
        apply(frames: frames, hovered: hovered, labelFrame: labelFrame)
        return NSRect(x: x, y: bottom, width: width, height: height)
    }

    private func apply(frames: [NSRect], hovered: Int?, labelFrame: NSRect) {
        for (index, app) in apps.enumerated() where index < frames.count {
            iconViews[app.id]?.frame = frames[index]
        }
        if let hovered, apps.indices.contains(hovered) {
            nameLabel.stringValue = apps[hovered].name
            nameLabel.frame = labelFrame
            nameLabel.isHidden = false
            addSubview(nameLabel)
        } else {
            nameLabel.isHidden = true
        }
    }

    private func pointerOffset(
        mouse: NSPoint?,
        screen: NSScreen,
        edge: DockEdge,
        restLength: CGFloat,
        visible: NSRect
    ) -> CGFloat? {
        guard let mouse, screen.frame.contains(mouse) else { return nil }
        if edge == .bottom {
            let restLeft = visible.midX - restLength / 2
            return mouse.x - restLeft
        }
        let restBottom = visible.midY - restLength / 2
        return mouse.y - restBottom
    }

    private func scales(
        count: Int,
        base: CGFloat,
        spacing: CGFloat,
        pad: CGFloat,
        pointer: CGFloat?,
        edge: DockEdge,
        restLength: CGFloat
    ) -> [CGFloat] {
        guard count > 0 else { return [] }
        guard let pointer, dockAppearance.magnification > 1.01 else {
            return Array(repeating: 1, count: count)
        }
        let sigma = base * 0.9
        return (0..<count).map { index in
            let center = restCenter(index: index, base: base, spacing: spacing, pad: pad, edge: edge, restLength: restLength)
            let distance = pointer - center
            let influence = exp(-Double(distance * distance) / Double(2 * sigma * sigma))
            return 1 + (dockAppearance.magnification - 1) * CGFloat(influence)
        }
    }

    private func nearestIndex(
        count: Int,
        base: CGFloat,
        spacing: CGFloat,
        pad: CGFloat,
        pointer: CGFloat,
        edge: DockEdge,
        restLength: CGFloat
    ) -> Int {
        var best = 0
        var bestDistance = CGFloat.greatestFiniteMagnitude
        for index in 0..<count {
            let center = restCenter(index: index, base: base, spacing: spacing, pad: pad, edge: edge, restLength: restLength)
            let distance = abs(pointer - center)
            if distance < bestDistance {
                bestDistance = distance
                best = index
            }
        }
        return best
    }

    private func restCenter(
        index: Int,
        base: CGFloat,
        spacing: CGFloat,
        pad: CGFloat,
        edge: DockEdge,
        restLength: CGFloat
    ) -> CGFloat {
        if edge == .bottom {
            return pad + CGFloat(index) * (base + spacing) + base / 2
        }
        return restLength - pad - CGFloat(index) * (base + spacing) - base / 2
    }

    private func syncIcons() {
        let ids = Set(apps.map(\.id))
        for id in iconViews.keys where !ids.contains(id) {
            iconViews[id]?.removeFromSuperview()
            iconViews[id] = nil
        }
        for app in apps {
            let view: DockIconView
            if let existing = iconViews[app.id] {
                view = existing
            } else {
                view = DockIconView(frame: .zero)
                iconViews[app.id] = view
                addSubview(view)
            }
            view.configure(
                app: app,
                displayID: displayID,
                onActivate: { [weak self] in self?.onActivate?(app.id, app.pid) },
                onHide: { [weak self] in self?.onHide?(app.pid) },
                onQuit: { [weak self] in self?.onQuit?(app.pid) },
                onReveal: { [weak self] in self?.onReveal?(app.pid) }
            )
            view.alphaValue = 1
        }
    }

    private func relayoutFromEvent() {
        guard let screen = screenForPanel() else { return }
        let mouse = NSEvent.mouseLocation
        let inside = window?.frame.contains(mouse) == true ? mouse : nil
        let frame = layout(on: screen, edge: dockAppearance.edge, mouse: inside)
        if let window, !window.frame.equalTo(frame) {
            window.setFrame(frame, display: true, animate: false)
        }
    }

    private func screenForPanel() -> NSScreen? {
        NSScreen.screens.first { $0.displayID == displayID }
    }

    private func sourceDisplay(_ sender: NSDraggingInfo) -> CGDirectDisplayID? {
        draggedItem(sender)?.display
    }

    private func draggedItem(_ sender: NSDraggingInfo) -> (pid: pid_t, display: CGDirectDisplayID, itemID: String)? {
        guard let raw = sender.draggingPasteboard.string(forType: .mcDockApp) else { return nil }
        let parts = raw.split(separator: "|", maxSplits: 2).map(String.init)
        guard parts.count == 3, let pid = pid_t(parts[0]), let display = CGDirectDisplayID(parts[1]) else {
            return nil
        }
        return (pid, display, parts[2])
    }
}

private final class DockIconView: NSView, NSDraggingSource {
    private var image: NSImage?
    private var frontmost = false
    private var dimmed = false
    private var dragPayload = ""
    private var down = NSPoint.zero
    private var dragging = false
    private var onActivate = {}
    private var onHide = {}
    private var onQuit = {}
    private var onReveal = {}
    private let dotSpace: CGFloat = 10

    override var acceptsFirstResponder: Bool { false }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    required init?(coder: NSCoder) {
        return nil
    }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
    }

    func configure(
        app: DockApp,
        displayID: CGDirectDisplayID,
        onActivate: @escaping () -> Void,
        onHide: @escaping () -> Void,
        onQuit: @escaping () -> Void,
        onReveal: @escaping () -> Void
    ) {
        image = app.icon
        frontmost = app.isFrontmost
        dimmed = app.minimizedOnly
        dragPayload = "\(app.pid)|\(displayID)|\(app.id)"
        toolTip = app.name
        self.onActivate = onActivate
        self.onHide = onHide
        self.onQuit = onQuit
        self.onReveal = onReveal
        needsDisplay = true
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let image, bounds.width > 1 else { return }
        let iconRect = NSRect(x: 0, y: dotSpace, width: bounds.width, height: bounds.width)
        NSGraphicsContext.current?.imageInterpolation = .high
        image.draw(
            in: iconRect,
            from: .zero,
            operation: .sourceOver,
            fraction: dimmed ? 0.4 : 1
        )
        let diameter: CGFloat = frontmost ? 5 : 4
        let dot = NSRect(x: bounds.midX - diameter / 2, y: 2, width: diameter, height: diameter)
        let color = NSColor.white.withAlphaComponent(frontmost ? 0.95 : 0.4)
        color.setFill()
        NSBezierPath(ovalIn: dot).fill()
    }

    override func mouseDown(with event: NSEvent) {
        down = event.locationInWindow
        dragging = false
    }

    override func mouseDragged(with event: NSEvent) {
        let point = event.locationInWindow
        guard !dragging, hypot(point.x - down.x, point.y - down.y) > 4 else { return }
        dragging = true
        let item = NSPasteboardItem()
        item.setString(dragPayload, forType: .mcDockApp)
        let draggingItem = NSDraggingItem(pasteboardWriter: item)
        draggingItem.setDraggingFrame(bounds, contents: image)
        beginDraggingSession(with: [draggingItem], event: event, source: self)
    }

    override func mouseUp(with event: NSEvent) {
        guard !dragging else { return }
        if event.modifierFlags.contains(.option) {
            onHide()
        } else if event.modifierFlags.contains(.command) {
            onReveal()
        } else {
            onActivate()
        }
    }

    override func rightMouseDown(with event: NSEvent) {
        let menu = NSMenu()
        let hide = menu.addItem(withTitle: "Hide", action: #selector(hideApp), keyEquivalent: "")
        hide.target = self
        let quit = menu.addItem(withTitle: "Quit", action: #selector(quitApp), keyEquivalent: "")
        quit.target = self
        NSMenu.popUpContextMenu(menu, with: event, for: self)
    }

    func draggingSession(
        _ session: NSDraggingSession,
        sourceOperationMaskFor context: NSDraggingContext
    ) -> NSDragOperation {
        .move
    }

    @objc private func hideApp() { onHide() }
    @objc private func quitApp() { onQuit() }
}
