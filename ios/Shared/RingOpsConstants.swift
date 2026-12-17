import Foundation

public enum RingOpsConstants {
    public static let bundleIdentifier = "app.capgo.ringops"
    public static let extensionBundleIdentifier = "app.capgo.ringops.NotificationServiceExtension"
    public static let appGroupId = "group.app.capgo.ringops"
    public static let darwinNewAlertNotification = "app.capgo.ringops.newalert"
    public static let defaultServerURL = "https://api.captern.app"

    /// Upgrade known hosted endpoints only. Preserve custom hosts and paths.
    public static func canonicalServerURL(_ value: String) -> String {
        let base = value.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/")).lowercased()
        switch base {
        case "https://api.ringops.link", "https://ringops-relay.capgo.app", defaultServerURL:
            return defaultServerURL
        default:
            return value
        }
    }

    public static let availableSounds: [String] = [
        "siren",
        "alarm_urgent",
        "ringtone_classic",
        "ringtone_modern",
        "pager_beep",
        "chime",
    ]
}
