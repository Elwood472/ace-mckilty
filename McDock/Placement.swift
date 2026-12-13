import CoreGraphics

enum DockEdge: String {
    case bottom
    case left
    case right
}

/// A display's bounds in the window server's coordinate space: origin at the
/// top-left of the menu-bar display, y increasing downward. Accessibility
/// window frames and CGDisplayBounds use this space. NSWindow frames do not.
struct DisplayBounds: Equatable {
    var id: CGDirectDisplayID
    var quartz: CGRect
}

enum WindowPlacement {
    /// The display that contains the window's center. When the center falls in
    /// a gap, the display with the largest overlap is used.
    static func displayID(containingCenterOf frame: CGRect, displays: [DisplayBounds]) -> CGDirectDisplayID? {
        let center = CGPoint(x: frame.midX, y: frame.midY)
        if let hit = displays.first(where: { $0.quartz.contains(center) }) {
            return hit.id
        }
        var best: (CGDirectDisplayID, CGFloat)?
        for display in displays {
            let overlap = display.quartz.intersection(frame)
            guard !overlap.isNull, !overlap.isEmpty else { continue }
            let area = overlap.width * overlap.height
            if best == nil || area > best!.1 {
                best = (display.id, area)
            }
        }
        return best?.0
    }

    /// Places `frame` on `destination` with the same relative center it had on
    /// `source`. A window that already fills its display is inset on the
    /// destination instead of being stretched. `resized` is true when the
    /// window's size has to change to stay on screen.
    static func moved(_ frame: CGRect, from source: CGRect, to destination: CGRect) -> (frame: CGRect, resized: Bool) {
        let target: CGRect
        let sourceArea = source.width * source.height
        let frameArea = frame.width * frame.height
        if sourceArea > 1,
           frameArea / sourceArea > 0.9,
           destination.width > 120,
           destination.height > 120 {
            target = destination.insetBy(dx: 40, dy: 40)
        } else {
            let dx = frame.midX - source.midX
            let dy = frame.midY - source.midY
            let sx = destination.width / max(source.width, 1)
            let sy = destination.height / max(source.height, 1)
            target = CGRect(
                x: destination.midX + dx * sx - frame.width / 2,
                y: destination.midY + dy * sy - frame.height / 2,
                width: frame.width,
                height: frame.height
            )
        }
        let clamped = clamp(target, to: destination.insetBy(dx: 8, dy: 8))
        let resized = abs(clamped.width - frame.width) > 2 || abs(clamped.height - frame.height) > 2
        return (clamped, resized)
    }

    static func clamp(_ rect: CGRect, to bounds: CGRect) -> CGRect {
        guard bounds.width > 1, bounds.height > 1 else { return rect }
        var result = rect
        if result.width <= 1 || result.width > bounds.width {
            result.origin.x = bounds.minX
            result.size.width = bounds.width
        } else {
            if result.minX < bounds.minX { result.origin.x = bounds.minX }
            if result.maxX > bounds.maxX { result.origin.x = bounds.maxX - result.width }
        }
        if result.height <= 1 || result.height > bounds.height {
            result.origin.y = bounds.minY
            result.size.height = bounds.height
        } else {
            if result.minY < bounds.minY { result.origin.y = bounds.minY }
            if result.maxY > bounds.maxY { result.origin.y = bounds.maxY - result.height }
        }
        return result
    }
}
