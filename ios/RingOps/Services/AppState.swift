import Combine
import Foundation
import UIKit
import UserNotifications

@MainActor
public final class AppState: ObservableObject {
    public static let shared = AppState()

    public enum Registration: Equatable {
        case waitingForToken
        case registering
        case registered
        case failed(String)
    }

    /// A ring test the user started, from this device or from the test link.
    public struct RingTest: Equatable {
        public let mode: AlertMode
        public let startedAt: Date
        public var fireAt: Date?
    }

    @Published public var alerts: [RingOpsAlert] = []
    @Published public var settings: RingOpsSettings
    @Published public var presentedIncident: RingOpsAlert?
    @Published public var notificationAuthStatus: UNAuthorizationStatus = .notDetermined
    @Published public var timeSensitiveSetting: UNNotificationSetting = .notSupported
    @Published public var criticalAlertSetting: UNNotificationSetting = .notSupported
    @Published public var alarmKitStatus: AlarmKitCoordinator.AuthStatus = .unavailable
    @Published public var registration: Registration = .waitingForToken
    @Published public var ringTest: RingTest?
    @Published public var hasCompletedOnboarding: Bool {
        didSet { UserDefaults.standard.set(hasCompletedOnboarding, forKey: Self.onboardingKey) }
    }

    private static let onboardingKey = "ringops.onboardingComplete"
    private let store = SharedAlertStore.shared
    private var autoOpenedIncidentIds = Set<String>()

    private init() {
        self.settings = store.loadSettings()
        self.alerts = store.loadAlerts()
        self.hasCompletedOnboarding = UserDefaults.standard.bool(forKey: Self.onboardingKey)
        // Persist the generated device key right away so the extension reads the same one.
        store.saveSettings(settings)
        observeDarwinNotifications()
        Task { await refreshDiagnostics() }
    }

    // MARK: Derived state

    public var notificationsAllowed: Bool {
        switch notificationAuthStatus {
        case .authorized, .provisional, .ephemeral: return true
        default: return false
        }
    }

    public var openIncidentCount: Int {
        alerts.filter { !$0.isAcknowledged && !$0.isTest }.count
    }

    public var baseURL: String {
        settings.serverURL.trimmingCharacters(in: CharacterSet(charactersIn: "/ "))
    }

    /// The push URL monitoring tools call. Title and body are appended as path segments.
    public var pushURL: String {
        "\(baseURL)/\(settings.deviceKey)"
    }

    public func testPageURL(mode: AlertMode) -> URL? {
        URL(string: "\(baseURL)/test/\(settings.deviceKey)?mode=\(mode.rawValue)")
    }

    /// The newest test page received after the current ring test started.
    public var receivedTestAlert: RingOpsAlert? {
        guard let ringTest else { return nil }
        return alerts.first { $0.isTest && $0.createdAt >= ringTest.startedAt.addingTimeInterval(-2) }
    }

    // MARK: Lifecycle

    public func handleBecameActive() {
        reloadFromSharedStore()
        if consumePendingIncidentRequest() {
            // Opened from the system alarm's "Open" button.
        } else if presentedIncident == nil,
                  let recent = alerts.first(where: {
                      !settings.isMuted($0) && !$0.isAcknowledged && ($0.mode == .alarm || $0.mode == .call)
                          && Date().timeIntervalSince($0.createdAt) < 300
                  }),
                  !autoOpenedIncidentIds.contains(recent.id) {
            // The phone just rang (alarm or call) and the user came back to the app:
            // show what is wrong without making them hunt for it.
            autoOpenedIncidentIds.insert(recent.id)
            presentedIncident = recent
        }
        Task {
            await refreshDiagnostics()
            if case .failed = registration { await registerWithServer() }
        }
    }

    @discardableResult
    public func consumePendingIncidentRequest() -> Bool {
        guard let pending = PendingIncidentRequest.take() else { return false }
        openIncident(idOrIncidentId: pending)
        return true
    }

    public func reloadFromSharedStore() {
        alerts = store.loadAlerts()
        if let shown = presentedIncident,
           let fresh = alerts.first(where: { $0.id == shown.id }),
           fresh != shown {
            presentedIncident = fresh
        }
    }

    public func saveSettings() {
        store.saveSettings(settings)
    }

    // MARK: Incidents

    /// Records an incident delivered while the app was running (or tapped from a notification).
    public func ingest(_ alert: RingOpsAlert) {
        if !alerts.contains(where: { $0.id == alert.id || $0.incidentId == alert.incidentId }) {
            store.appendAlert(alert)
        }
        alerts = store.loadAlerts()
    }

    public func openIncident(_ alert: RingOpsAlert) {
        ingest(alert)
        autoOpenedIncidentIds.insert(alert.id)
        presentedIncident = alerts.first { $0.id == alert.id || $0.incidentId == alert.incidentId } ?? alert
    }

    public func openIncident(idOrIncidentId: String) {
        reloadFromSharedStore()
        if let match = alerts.first(where: { $0.id == idOrIncidentId || $0.incidentId == idOrIncidentId }) {
            autoOpenedIncidentIds.insert(match.id)
            presentedIncident = match
        }
    }

    public func acknowledge(alert: RingOpsAlert) {
        SoundPlayer.shared.stop()
        CallKitBridge.shared.endActiveCall()
        _ = store.acknowledgeAlert(idOrIncidentId: alert.incidentId)
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [alert.id, alert.incidentId])
        alerts = store.loadAlerts()
        reloadFromSharedStore()

        let serverURL = settings.serverURL
        let deviceKey = settings.deviceKey
        Task {
            await AckClient.acknowledge(
                incidentId: alert.incidentId,
                ackUrl: alert.ackUrl,
                serverURL: serverURL,
                deviceKey: deviceKey
            )
        }
    }

    public func snooze(alert: RingOpsAlert) {
        SoundPlayer.shared.stop()
        let seconds = max(60, alert.snoozeSeconds)
        let content = UNMutableNotificationContent()
        content.title = alert.title
        content.subtitle = "Snoozed incident"
        content.body = alert.body
        content.sound = UNNotificationSound(named: UNNotificationSoundName("\(alert.sound).caf"))
        content.interruptionLevel = .timeSensitive
        content.categoryIdentifier = alert.mode == .call ? "RINGOPS_CALL" : "RINGOPS_ALARM"
        content.userInfo = [
            "id": alert.id,
            "incident_id": alert.incidentId,
            "mode": alert.mode.rawValue,
            "level": alert.level.rawValue,
            "title": alert.title,
            "body": alert.body,
        ]
        content.userInfo["group"] = alert.group
        content.userInfo["caller"] = alert.caller
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: TimeInterval(seconds), repeats: false)
        UNUserNotificationCenter.current().add(
            UNNotificationRequest(identifier: "snooze-\(alert.incidentId)", content: content, trigger: trigger)
        )
    }

    public func deleteAlert(_ alert: RingOpsAlert) {
        store.deleteAlert(idOrIncidentId: alert.id)
        alerts = store.loadAlerts()
    }

    public func clearAlerts() {
        store.clearAllAlerts()
        alerts = []
    }

    // MARK: Permissions

    public func refreshDiagnostics() async {
        let notifSettings = await UNUserNotificationCenter.current().notificationSettings()
        notificationAuthStatus = notifSettings.authorizationStatus
        timeSensitiveSetting = notifSettings.timeSensitiveSetting
        criticalAlertSetting = notifSettings.criticalAlertSetting
        alarmKitStatus = AlarmKitCoordinator.currentAuthorizationStatus()
        DeliveryReceipts.recordAppAlarmAuthorization(alarmKitStatus.rawValue)
    }

    /// Requests alert, sound, and badge permission. Critical Alerts are not requested:
    /// iOS ignores that option unless Apple has granted the app the entitlement.
    public func requestNotificationPermission() async {
        _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
        UIApplication.shared.registerForRemoteNotifications()
        await refreshDiagnostics()
    }

    public func requestAlarmPermission() async {
        alarmKitStatus = await AlarmKitCoordinator.requestAuthorization()
        DeliveryReceipts.recordAppAlarmAuthorization(alarmKitStatus.rawValue)
    }

    /// Called when iOS hands the app an alarm or call page (background wake or foreground).
    /// If the extension could not schedule the system alarm, the app schedules it here,
    /// where AlarmKit authorization is known to apply.
    public func ensureAlarm(for alert: RingOpsAlert) async {
        guard !settings.isMuted(alert), alert.mode == .alarm || alert.mode == .call else { return }
        let receivedAt = Date()
        if DeliveryReceipts.receipt(for: alert.incidentId)?.rangAsAlarm == true { return }
        let outcome = await AlarmKitCoordinator.scheduleAlarm(for: alert, delaySeconds: 1.0)
        let receipt = DeliveryReceipt(
            incidentId: alert.incidentId,
            source: "app",
            mode: alert.mode.rawValue,
            alarm: outcome.summary,
            alarmAuthHere: AlarmKitCoordinator.currentAuthorizationStatus().rawValue,
            alarmAuthApp: AlarmKitCoordinator.currentAuthorizationStatus().rawValue,
            sound: alert.sound,
            interruption: "app",
            osVersion: ProcessInfo.processInfo.operatingSystemVersionString,
            receivedAt: receivedAt
        )
        DeliveryReceipts.save(receipt)
        await DeliveryReceipts.send(receipt, serverURL: settings.serverURL, deviceKey: settings.deviceKey)
    }

    public func openSystemSettings() {
        if let url = URL(string: UIApplication.openNotificationSettingsURLString) {
            UIApplication.shared.open(url)
        }
    }

    // MARK: Relay registration

    public func updateDeviceToken(_ token: String) {
        settings.apnsToken = token
        saveSettings()
        Task { await registerWithServer() }
    }

    public func regenerateDeviceKey() {
        settings.deviceKey = SharedAlertStore.generateDeviceKey()
        saveSettings()
        Task { await registerWithServer() }
    }

    public func registerWithServer() async {
        guard !settings.apnsToken.isEmpty else {
            registration = .waitingForToken
            UIApplication.shared.registerForRemoteNotifications()
            return
        }
        guard let url = URL(string: "\(baseURL)/register") else {
            registration = .failed("The server URL is not valid.")
            return
        }
        registration = .registering
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 15
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: [
            "device_key": settings.deviceKey,
            "device_token": settings.apnsToken,
            "device_type": "ios",
            "auto_upgrade": settings.autoUpgrade ?? true,
        ])
        do {
            let (_, resp) = try await URLSession.shared.data(for: req)
            if let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) {
                registration = .registered
            } else {
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                registration = .failed("The server answered HTTP \(code).")
            }
        } catch {
            registration = .failed("Could not reach \(URL(string: baseURL)?.host ?? baseURL).")
        }
    }

    // MARK: Ring test

    /// Marks the start of a test triggered from the test link (opened in Safari or elsewhere).
    public func beginRingTest(mode: AlertMode) {
        ringTest = RingTest(mode: mode, startedAt: Date(), fireAt: nil)
    }

    /// Asks the relay to send a test page to this phone after `delay` seconds.
    public func scheduleRingTest(mode: AlertMode, delay: Int) async throws {
        guard let url = URL(string: "\(baseURL)/test/\(settings.deviceKey)") else {
            throw URLError(.badURL)
        }
        if registration != .registered { await registerWithServer() }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 15
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try JSONSerialization.data(withJSONObject: ["mode": mode.rawValue, "delay": delay])
        let started = Date()
        let (data, resp) = try await URLSession.shared.data(for: req)
        guard let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            let message = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["message"] as? String
            throw RingTestError.server(message ?? "The server could not schedule the test.")
        }
        ringTest = RingTest(mode: mode, startedAt: started, fireAt: started.addingTimeInterval(TimeInterval(delay)))
    }

    public func clearRingTest() {
        ringTest = nil
    }

    // MARK: Darwin bridge from the notification service extension

    private func observeDarwinNotifications() {
        let center = CFNotificationCenterGetDarwinNotifyCenter()
        CFNotificationCenterAddObserver(
            center,
            Unmanaged.passUnretained(self).toOpaque(),
            { _, observer, _, _, _ in
                guard let observer else { return }
                let state = Unmanaged<AppState>.fromOpaque(observer).takeUnretainedValue()
                Task { @MainActor in
                    state.reloadFromSharedStore()
                    state.consumePendingIncidentRequest()
                }
            },
            RingOpsConstants.darwinNewAlertNotification as CFString,
            nil,
            .deliverImmediately
        )
    }
}

public enum RingTestError: LocalizedError {
    case server(String)

    public var errorDescription: String? {
        switch self {
        case let .server(message): return message
        }
    }
}

extension RingOpsAlert {
    /// Test pages sent by the relay's `/test` endpoint use `test-` incident IDs.
    public var isTest: Bool {
        incidentId.hasPrefix("test-")
    }
}
