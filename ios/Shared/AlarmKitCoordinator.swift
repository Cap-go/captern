import CryptoKit
import Foundation
import SwiftUI

#if canImport(AlarmKit)
import ActivityKit
import AlarmKit
import AppIntents

@available(iOS 26.0, *)
public struct RingOpsAlarmMetadata: AlarmMetadata {
    public var title: String
    public var body: String
    public var incidentId: String?
    public var ackUrl: String?

    public init(title: String, body: String, incidentId: String? = nil, ackUrl: String? = nil) {
        self.title = title
        self.body = body
        self.incidentId = incidentId
        self.ackUrl = ackUrl
    }
}

@available(iOS 26.0, *)
public struct StopRingOpsAlarmIntent: LiveActivityIntent {
    public static var title: LocalizedStringResource = "Stop Captern Alarm"
    public static var isDiscoverable: Bool = false

    @Parameter(title: "Alarm ID")
    public var alarmID: String

    public init() {
        self.alarmID = ""
    }

    public init(alarmID: String) {
        self.alarmID = alarmID
    }

    public func perform() async throws -> some IntentResult {
        if let uuid = UUID(uuidString: alarmID) {
            try? AlarmManager.shared.stop(id: uuid)
        }
        return .result()
    }
}

/// "Open" on the system alarm: stops the alarm and launches Captern on the incident,
/// so the person sees what is wrong before acknowledging.
@available(iOS 26.0, *)
public struct OpenRingOpsIncidentIntent: LiveActivityIntent {
    public static var title: LocalizedStringResource = "Open Incident"
    public static var isDiscoverable: Bool = false
    public static var openAppWhenRun: Bool = true

    @Parameter(title: "Alarm ID")
    public var alarmID: String

    @Parameter(title: "Incident ID")
    public var incidentId: String

    public init() {
        self.alarmID = ""
        self.incidentId = ""
    }

    public init(alarmID: String, incidentId: String) {
        self.alarmID = alarmID
        self.incidentId = incidentId
    }

    public func perform() async throws -> some IntentResult {
        if let uuid = UUID(uuidString: alarmID) {
            try? AlarmManager.shared.stop(id: uuid)
        }
        if !incidentId.isEmpty {
            PendingIncidentRequest.set(incidentId)
            SharedAlertStore.shared.postDarwinNewAlertNotification()
        }
        return .result()
    }
}

@available(iOS 26.0, *)
public struct AcknowledgeRingOpsAlarmIntent: LiveActivityIntent {
    public static var title: LocalizedStringResource = "Acknowledge Incident"
    public static var isDiscoverable: Bool = false

    @Parameter(title: "Alarm ID")
    public var alarmID: String

    @Parameter(title: "Incident ID")
    public var incidentId: String

    @Parameter(title: "Acknowledge URL")
    public var ackUrl: String

    public init() {
        self.alarmID = ""
        self.incidentId = ""
        self.ackUrl = ""
    }

    public init(alarmID: String, incidentId: String, ackUrl: String?) {
        self.alarmID = alarmID
        self.incidentId = incidentId
        self.ackUrl = ackUrl ?? ""
    }

    public func perform() async throws -> some IntentResult {
        if let uuid = UUID(uuidString: alarmID) {
            try? AlarmManager.shared.stop(id: uuid)
        }
        if !incidentId.isEmpty {
            _ = SharedAlertStore.shared.acknowledgeAlert(idOrIncidentId: incidentId)
            let settings = SharedAlertStore.shared.loadSettings()
            await AckClient.acknowledge(
                incidentId: incidentId,
                ackUrl: ackUrl.isEmpty ? nil : ackUrl,
                serverURL: settings.serverURL,
                deviceKey: settings.deviceKey
            )
            SharedAlertStore.shared.postDarwinNewAlertNotification()
        }
        return .result()
    }
}
#endif

public enum AlarmKitCoordinator {
    public enum AuthStatus: String {
        case unavailable = "Unavailable (< iOS 26)"
        case notDetermined = "Not Requested"
        case denied = "Denied"
        case authorized = "Authorized"
    }

    public static var isSupported: Bool {
        #if canImport(AlarmKit)
        if #available(iOS 26.0, *) {
            return true
        }
        #endif
        return false
    }

    public static func currentAuthorizationStatus() -> AuthStatus {
        #if canImport(AlarmKit)
        if #available(iOS 26.0, *) {
            switch AlarmManager.shared.authorizationState {
            case .authorized: return .authorized
            case .denied: return .denied
            case .notDetermined: return .notDetermined
            @unknown default: return .notDetermined
            }
        }
        #endif
        return .unavailable
    }

    @discardableResult
    public static func requestAuthorization() async -> AuthStatus {
        #if canImport(AlarmKit)
        if #available(iOS 26.0, *) {
            do {
                let state = try await AlarmManager.shared.requestAuthorization()
                switch state {
                case .authorized: return .authorized
                case .denied: return .denied
                case .notDetermined: return .notDetermined
                @unknown default: return .notDetermined
                }
            } catch {
                return currentAuthorizationStatus()
            }
        }
        #endif
        return .unavailable
    }

    public enum ScheduleResult: Equatable {
        case scheduled
        case alreadyScheduled
        case failed(String)
        case unavailable

        public var didRing: Bool {
            self == .scheduled || self == .alreadyScheduled
        }

        public var summary: String {
            switch self {
            case .scheduled: return "scheduled"
            case .alreadyScheduled: return "already_scheduled"
            case let .failed(reason): return "failed: \(reason)"
            case .unavailable: return "unavailable"
            }
        }
    }

    /// Same incident -> same alarm ID, so the extension and the app never schedule it twice.
    public static func alarmID(for incidentId: String) -> UUID {
        var bytes = Array(SHA256.hash(data: Data(incidentId.utf8)).prefix(16))
        bytes[6] = (bytes[6] & 0x0F) | 0x50
        bytes[8] = (bytes[8] & 0x3F) | 0x80
        return UUID(uuid: (bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
                           bytes[8], bytes[9], bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]))
    }

    @discardableResult
    public static func scheduleImmediateAlarm(for alert: RingOpsAlert, delaySeconds: TimeInterval = 1.0) async -> Bool {
        await scheduleAlarm(for: alert, delaySeconds: delaySeconds).didRing
    }

    /// Schedules a system alarm for the incident. Does not pre-check `authorizationState`:
    /// inside an app extension that state can read as "not determined" even when the app
    /// is authorized, so we attempt the schedule and report the real outcome.
    public static func scheduleAlarm(for alert: RingOpsAlert, delaySeconds: TimeInterval = 1.0) async -> ScheduleResult {
        #if canImport(AlarmKit)
        if #available(iOS 26.0, *) {
            let alarmUUID = alarmID(for: alert.incidentId)
            if let existing = try? AlarmManager.shared.alarms, existing.contains(where: { $0.id == alarmUUID }) {
                return .alreadyScheduled
            }
            let alarmIDString = alarmUUID.uuidString
            let openButton = AlarmButton(
                text: "Open",
                textColor: .white,
                systemImageName: "arrow.up.forward.app"
            )

            let presentationAlert: AlarmPresentation.Alert
            if #available(iOS 26.1, *) {
                presentationAlert = AlarmPresentation.Alert(
                    title: LocalizedStringResource(stringLiteral: alert.title),
                    secondaryButton: openButton,
                    secondaryButtonBehavior: .custom
                )
            } else {
                let stopButton = AlarmButton(
                    text: "Stop",
                    textColor: .white,
                    systemImageName: "stop.fill"
                )
                presentationAlert = AlarmPresentation.Alert(
                    title: LocalizedStringResource(stringLiteral: alert.title),
                    stopButton: stopButton,
                    secondaryButton: openButton,
                    secondaryButtonBehavior: .custom
                )
            }

            let metadata = RingOpsAlarmMetadata(
                title: alert.title,
                body: alert.body,
                incidentId: alert.incidentId,
                ackUrl: alert.ackUrl
            )
            let attributes = AlarmAttributes<RingOpsAlarmMetadata>(
                presentation: AlarmPresentation(alert: presentationAlert),
                metadata: metadata,
                tintColor: Color(red: 0.77, green: 0.19, blue: 0.17)
            )

            let stopIntent = StopRingOpsAlarmIntent(alarmID: alarmIDString)
            let openIntent = OpenRingOpsIncidentIntent(
                alarmID: alarmIDString,
                incidentId: alert.incidentId
            )

            let config = AlarmManager.AlarmConfiguration.alarm(
                schedule: .fixed(Date().addingTimeInterval(max(1.0, delaySeconds))),
                attributes: attributes,
                stopIntent: stopIntent,
                secondaryIntent: openIntent,
                sound: .default
            )

            do {
                _ = try await AlarmManager.shared.schedule(id: alarmUUID, configuration: config)
                return .scheduled
            } catch {
                return .failed(String(describing: error).prefix(200).description)
            }
        }
        #endif
        return .unavailable
    }
}
