import Foundation

public final class SharedAlertStore {
    public static let shared = SharedAlertStore()

    private let fileManager = FileManager.default
    private let encoder: JSONEncoder
    private let decoder: JSONDecoder
    private let lock = NSLock()
    private let storageOverrideDirectory: URL?

    public init(storageDirectory: URL? = nil) {
        self.storageOverrideDirectory = storageDirectory
        let enc = JSONEncoder()
        enc.dateEncodingStrategy = .iso8601
        self.encoder = enc
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        self.decoder = dec
    }

    private var containerURL: URL {
        if let storageOverrideDirectory {
            return storageOverrideDirectory
        }
        if let appGroupURL = fileManager.containerURL(
            forSecurityApplicationGroupIdentifier: RingOpsConstants.appGroupId
        ) {
            return appGroupURL
        }
        return fileManager.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? fileManager.temporaryDirectory
    }

    private var alertsFileURL: URL {
        containerURL.appendingPathComponent("ringops_alerts.json")
    }

    private var settingsFileURL: URL {
        containerURL.appendingPathComponent("ringops_settings.json")
    }

    private func ensureDirectory() {
        try? fileManager.createDirectory(at: containerURL, withIntermediateDirectories: true)
    }

    public func loadAlerts() -> [RingOpsAlert] {
        lock.lock()
        defer { lock.unlock() }
        guard let data = try? Data(contentsOf: alertsFileURL),
              let decoded = try? decoder.decode([RingOpsAlert].self, from: data) else {
            return []
        }
        return decoded.sorted { $0.createdAt > $1.createdAt }
    }

    public func saveAlerts(_ alerts: [RingOpsAlert]) {
        lock.lock()
        defer { lock.unlock() }
        ensureDirectory()
        let trimmed = Array(alerts.sorted { $0.createdAt > $1.createdAt }.prefix(250))
        if let data = try? encoder.encode(trimmed) {
            try? data.write(to: alertsFileURL, options: .atomic)
        }
    }

    public func appendAlert(_ alert: RingOpsAlert) {
        var existing = loadAlerts()
        existing.removeAll { $0.id == alert.id }
        existing.insert(alert, at: 0)
        saveAlerts(existing)
    }

    public func deleteAlert(idOrIncidentId: String) {
        var existing = loadAlerts()
        existing.removeAll { $0.id == idOrIncidentId || $0.incidentId == idOrIncidentId }
        saveAlerts(existing)
    }

    public func acknowledgeAlert(idOrIncidentId: String) -> RingOpsAlert? {
        var existing = loadAlerts()
        guard let idx = existing.firstIndex(where: { $0.id == idOrIncidentId || $0.incidentId == idOrIncidentId }) else {
            return nil
        }
        existing[idx].acknowledgedAt = Date()
        let updated = existing[idx]
        saveAlerts(existing)
        return updated
    }

    public func clearAllAlerts() {
        saveAlerts([])
    }

    public func loadSettings() -> RingOpsSettings {
        lock.lock()
        defer { lock.unlock() }
        if let data = try? Data(contentsOf: settingsFileURL),
           let decoded = try? decoder.decode(RingOpsSettings.self, from: data) {
            return decoded
        }
        var fresh = RingOpsSettings()
        fresh.deviceKey = Self.generateDeviceKey()
        return fresh
    }

    public func saveSettings(_ settings: RingOpsSettings) {
        lock.lock()
        defer { lock.unlock() }
        ensureDirectory()
        if let data = try? encoder.encode(settings) {
            try? data.write(to: settingsFileURL, options: .atomic)
        }
    }

    public static func generateDeviceKey() -> String {
        let chars = Array("ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789")
        return String((0..<22).compactMap { _ in chars.randomElement() })
    }

    public func postDarwinNewAlertNotification() {
        let center = CFNotificationCenterGetDarwinNotifyCenter()
        CFNotificationCenterPostNotification(
            center,
            CFNotificationName(RingOpsConstants.darwinNewAlertNotification as CFString),
            nil,
            nil,
            true
        )
    }
}

public enum AckClient {
    public static func acknowledge(
        incidentId: String,
        ackUrl: String?,
        serverURL: String?,
        deviceKey: String?
    ) async {
        var targets: [URL] = []
        if let ackUrl, let u = URL(string: ackUrl), u.scheme == "http" || u.scheme == "https" {
            targets.append(u)
        }
        if let serverURL {
            let trimmed = serverURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            if let u = URL(string: "\(trimmed)/ack/\(incidentId)") {
                targets.append(u)
            }
        }

        let payload: [String: Any] = [
            "incident_id": incidentId,
            "acked_by": deviceKey ?? "ios-device",
            "source": "ringops-ios",
        ]
        let body = try? JSONSerialization.data(withJSONObject: payload)

        for target in targets {
            var req = URLRequest(url: target)
            req.httpMethod = "POST"
            req.timeoutInterval = 10
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = body
            _ = try? await URLSession.shared.data(for: req)
        }
    }
}

/// Hands an incident from an extension or App Intent to the app process, which opens it
/// on its next activation (for example after the AlarmKit "Open" button launches the app).
public enum PendingIncidentRequest {
    private static let key = "ringops.pendingIncidentId"

    private static var defaults: UserDefaults? {
        UserDefaults(suiteName: RingOpsConstants.appGroupId)
    }

    public static func set(_ incidentId: String) {
        defaults?.set(incidentId, forKey: key)
    }

    public static func take() -> String? {
        guard let value = defaults?.string(forKey: key) else { return nil }
        defaults?.removeObject(forKey: key)
        return value
    }
}
