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
           var decoded = try? decoder.decode(RingOpsSettings.self, from: data) {
            decoded.serverURL = RingOpsConstants.canonicalServerURL(decoded.serverURL)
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

/// What the phone did with a page: which process handled it and whether a system alarm
/// was scheduled. Kept in the App Group and sent to the relay so a ring test can show
/// exactly why a phone did or did not ring.
public struct DeliveryReceipt: Codable, Equatable, Sendable {
    public var incidentId: String
    public var source: String          // "extension" or "app"
    public var mode: String
    public var alarm: String           // AlarmKitCoordinator.ScheduleResult.summary or "skipped: …"
    public var alarmAuthHere: String   // authorization as read by this process
    public var alarmAuthApp: String    // authorization last recorded by the app
    public var sound: String
    public var interruption: String
    public var osVersion: String
    public var at: Date
    /// When this process was handed the push. With the relay's send time, it shows push delivery delay.
    public var receivedAt: Date?

    public init(
        incidentId: String, source: String, mode: String, alarm: String, alarmAuthHere: String,
        alarmAuthApp: String, sound: String, interruption: String, osVersion: String, at: Date = Date(),
        receivedAt: Date? = nil
    ) {
        self.incidentId = incidentId
        self.source = source
        self.mode = mode
        self.alarm = alarm
        self.alarmAuthHere = alarmAuthHere
        self.alarmAuthApp = alarmAuthApp
        self.sound = sound
        self.interruption = interruption
        self.osVersion = osVersion
        self.at = at
        self.receivedAt = receivedAt
    }

    public var rangAsAlarm: Bool {
        alarm == "scheduled" || alarm == "already_scheduled"
    }
}

public enum DeliveryReceipts {
    private static let receiptsKey = "ringops.deliveryReceipts"
    private static let appAlarmAuthKey = "ringops.appAlarmAuth"

    private static var defaults: UserDefaults? {
        UserDefaults(suiteName: RingOpsConstants.appGroupId)
    }

    /// The app records its own AlarmKit authorization so the extension can read it.
    public static func recordAppAlarmAuthorization(_ status: String) {
        defaults?.set(status, forKey: appAlarmAuthKey)
    }

    public static var appAlarmAuthorization: String {
        defaults?.string(forKey: appAlarmAuthKey) ?? "unknown"
    }

    public static func save(_ receipt: DeliveryReceipt) {
        var all = loadAll()
        all[receipt.incidentId] = receipt
        if all.count > 50 {
            let keep = all.values.sorted { $0.at > $1.at }.prefix(50)
            all = Dictionary(uniqueKeysWithValues: keep.map { ($0.incidentId, $0) })
        }
        if let data = try? JSONEncoder().encode(all) {
            defaults?.set(data, forKey: receiptsKey)
        }
    }

    public static func receipt(for incidentId: String) -> DeliveryReceipt? {
        loadAll()[incidentId]
    }

    private static func loadAll() -> [String: DeliveryReceipt] {
        guard let data = defaults?.data(forKey: receiptsKey),
              let decoded = try? JSONDecoder().decode([String: DeliveryReceipt].self, from: data) else {
            return [:]
        }
        return decoded
    }

    /// Best effort: tells the relay how this page was delivered. Never blocks delivery.
    public static func send(_ receipt: DeliveryReceipt, serverURL: String, deviceKey: String) async {
        let base = serverURL.trimmingCharacters(in: CharacterSet(charactersIn: "/ "))
        let encoded = receipt.incidentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? receipt.incidentId
        guard let url = URL(string: "\(base)/receipt/\(encoded)") else { return }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 4
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: [String: String] = [
            "device_key": deviceKey,
            "source": receipt.source,
            "mode": receipt.mode,
            "alarm": receipt.alarm,
            "alarm_auth_here": receipt.alarmAuthHere,
            "alarm_auth_app": receipt.alarmAuthApp,
            "sound": receipt.sound,
            "interruption": receipt.interruption,
            "os": receipt.osVersion,
            "phone_received_at": receipt.receivedAt.map { String(Int64($0.timeIntervalSince1970 * 1000)) } ?? "",
            "phone_sent_at": String(Int64(Date().timeIntervalSince1970 * 1000)),
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        _ = try? await URLSession.shared.data(for: req)
    }
}
