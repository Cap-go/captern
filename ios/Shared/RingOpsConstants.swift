import Foundation

public enum RingOpsConstants {
    public static let bundleIdentifier = "app.capgo.ringops"
    public static let extensionBundleIdentifier = "app.capgo.ringops.NotificationServiceExtension"
    public static let appGroupId = "group.app.capgo.ringops"
    public static let darwinNewAlertNotification = "app.capgo.ringops.newalert"
    public static let defaultServerURL = "https://ringops-relay.capgo.app"

    public static let availableSounds: [String] = [
        "siren",
        "alarm_urgent",
        "ringtone_classic",
        "ringtone_modern",
        "pager_beep",
        "chime",
    ]
}
