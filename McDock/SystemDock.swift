import Foundation

enum SystemDock {
    static func edge() -> DockEdge {
        let domain = UserDefaults.standard.persistentDomain(forName: "com.apple.dock")
        switch domain?["orientation"] as? String {
        case "left":
            return .left
        case "right":
            return .right
        default:
            return .bottom
        }
    }

    static func tileSize() -> CGFloat {
        let domain = UserDefaults.standard.persistentDomain(forName: "com.apple.dock")
        if let number = domain?["tilesize"] as? NSNumber {
            let value = CGFloat(number.doubleValue)
            if value >= 16, value <= 128 {
                return value
            }
        }
        return 48
    }

    static func autohide() -> Bool {
        let task = Process()
        task.executableURL = URL(fileURLWithPath: "/usr/bin/defaults")
        task.arguments = ["read", "com.apple.dock", "autohide"]
        let output = Pipe()
        task.standardOutput = output
        task.standardError = Pipe()
        do {
            try task.run()
        } catch {
            return false
        }
        task.waitUntilExit()
        let text = String(data: output.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
        return text.trimmingCharacters(in: .whitespacesAndNewlines) == "1"
    }

    static func setAutohide(_ hidden: Bool) {
        guard autohide() != hidden else { return }
        let write = Process()
        write.executableURL = URL(fileURLWithPath: "/usr/bin/defaults")
        write.arguments = ["write", "com.apple.dock", "autohide", "-bool", hidden ? "true" : "false"]
        write.standardOutput = Pipe()
        write.standardError = Pipe()
        try? write.run()
        write.waitUntilExit()

        let restart = Process()
        restart.executableURL = URL(fileURLWithPath: "/usr/bin/killall")
        restart.arguments = ["Dock"]
        restart.standardOutput = Pipe()
        restart.standardError = Pipe()
        try? restart.run()
    }
}
