import Foundation

public enum AlertMode: String, Codable, CaseIterable, Sendable {
    case notification
    case alarm
    case call

    public var displayName: String {
        switch self {
        case .notification: return "Notification"
        case .alarm: return "Alarm"
        case .call: return "Incoming Call"
        }
    }
}

public enum AlertLevel: String, Codable, CaseIterable, Sendable {
    case critical
    case timeSensitive
    case active
    case passive

    public var displayName: String {
        switch self {
        case .critical: return "Critical"
        case .timeSensitive: return "Time Sensitive"
        case .active: return "Active"
        case .passive: return "Passive"
        }
    }
}

public enum EncryptionAlgorithm: String, Codable, CaseIterable, Sendable {
    case aesCbc = "AES-CBC"
    case aesGcm = "AES-GCM"
}

public struct RingOpsAlert: Identifiable, Codable, Equatable, Sendable {
    public let id: String
    public let incidentId: String
    public let title: String
    public let subtitle: String?
    public let body: String
    public let mode: AlertMode
    public let level: AlertLevel
    public let volume: Double
    public let sound: String
    public let caller: String?
    public let group: String?
    public let url: String?
    public let copyText: String?
    public let autoCopy: Bool
    public let ackUrl: String?
    public let repeatSeconds: Int
    public let snoozeSeconds: Int
    public let tts: String?
    public let createdAt: Date
    public var acknowledgedAt: Date?
    public var snoozedUntil: Date?

    public var muteSource: String? {
        if let name = group?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty {
            return "Group · \(name)"
        }
        if let name = caller?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty {
            return "Caller · \(name)"
        }
        return nil
    }

    public var isAcknowledged: Bool {
        acknowledgedAt != nil
    }

    public init(
        id: String = UUID().uuidString,
        incidentId: String? = nil,
        title: String,
        subtitle: String? = nil,
        body: String,
        mode: AlertMode = .notification,
        level: AlertLevel = .active,
        volume: Double = 1.0,
        sound: String = "chime",
        caller: String? = nil,
        group: String? = nil,
        url: String? = nil,
        copyText: String? = nil,
        autoCopy: Bool = false,
        ackUrl: String? = nil,
        repeatSeconds: Int = 60,
        snoozeSeconds: Int = 300,
        tts: String? = nil,
        createdAt: Date = Date(),
        acknowledgedAt: Date? = nil,
        snoozedUntil: Date? = nil
    ) {
        self.id = id
        self.incidentId = incidentId ?? id
        self.title = title
        self.subtitle = subtitle
        self.body = body
        self.mode = mode
        self.level = level
        self.volume = volume
        self.sound = sound
        self.caller = caller
        self.group = group
        self.url = url
        self.copyText = copyText
        self.autoCopy = autoCopy
        self.ackUrl = ackUrl
        self.repeatSeconds = repeatSeconds
        self.snoozeSeconds = snoozeSeconds
        self.tts = tts
        self.createdAt = createdAt
        self.acknowledgedAt = acknowledgedAt
        self.snoozedUntil = snoozedUntil
    }

    public var spokenSummary: String {
        if let tts, !tts.isEmpty, tts != "1", tts.lowercased() != "true" {
            return tts
        }
        var parts = [title]
        if let subtitle, !subtitle.isEmpty {
            parts.append(subtitle)
        }
        if !body.isEmpty {
            parts.append(body)
        }
        return parts.joined(separator: ". ")
    }
}

public struct RingOpsSettings: Codable, Equatable, Sendable {
    public var serverURL: String
    public var deviceKey: String
    public var apnsToken: String
    public var defaultSound: String
    public var encryptionEnabled: Bool
    public var encryptionAlgorithm: EncryptionAlgorithm
    public var encryptionKey: String
    public var autoSpeakOnAnswer: Bool
    // Optional so an upgrade still decodes settings written before mutes existed.
    public var autoUpgrade: Bool?
    public var mutes: [String: Date]?

    public func isMuted(_ alert: RingOpsAlert, at now: Date = Date()) -> Bool {
        guard let mutes else { return false }
        if let until = mutes[""], until > now { return true }
        guard let key = alert.muteSource, let until = mutes[key] else { return false }
        return until > now
    }

    public init(
        serverURL: String = RingOpsConstants.defaultServerURL,
        deviceKey: String = "",
        apnsToken: String = "",
        defaultSound: String = "siren",
        encryptionEnabled: Bool = false,
        encryptionAlgorithm: EncryptionAlgorithm = .aesCbc,
        encryptionKey: String = "",
        autoSpeakOnAnswer: Bool = true
    ) {
        self.serverURL = serverURL
        self.deviceKey = deviceKey
        self.apnsToken = apnsToken
        self.defaultSound = defaultSound
        self.encryptionEnabled = encryptionEnabled
        self.encryptionAlgorithm = encryptionAlgorithm
        self.encryptionKey = encryptionKey
        self.autoSpeakOnAnswer = autoSpeakOnAnswer
    }
}
