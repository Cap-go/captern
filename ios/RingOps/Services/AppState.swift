import Combine
import Foundation
import UserNotifications

@MainActor
public final class AppState: ObservableObject {
    public static let shared = AppState()

    @Published public var alerts: [RingOpsAlert] = []
    @Published public var settings: RingOpsSettings
    @Published public var activeOverlayAlert: RingOpsAlert?
    @Published public var notificationAuthStatus: UNAuthorizationStatus = .notDetermined
    @Published public var criticalAlertAuthorized: Bool = false
    @Published public var timeSensitiveAuthorized: Bool = false
    @Published public var alarmKitStatus: AlarmKitCoordinator.AuthStatus = .unavailable
    @Published public var serverReachable: Bool? = nil
    @Published public var serverRegistrationStatus: String = "Pending APNs Token"

    private let store = SharedAlertStore.shared

    private init() {
        self.settings = store.loadSettings()
        self.alerts = store.loadAlerts()
        observeDarwinNotifications()
        Task {
            await refreshDiagnostics()
        }
    }

    public func reloadFromSharedStore() {
        alerts = store.loadAlerts()
        if let newestUnacked = alerts.first(where: {
            !$0.isAcknowledged && ($0.mode == .alarm || $0.mode == .call)
                && Date().timeIntervalSince($0.createdAt) < 120
        }) {
            if activeOverlayAlert?.id != newestUnacked.id {
                presentOverlay(for: newestUnacked)
            }
        }
    }

    public func saveSettings() {
        store.saveSettings(settings)
    }

    public func updateDeviceToken(_ token: String) {
        settings.apnsToken = token
        saveSettings()
        Task {
            await registerWithServer()
        }
    }

    public func regenerateDeviceKey() {
        settings.deviceKey = SharedAlertStore.generateDeviceKey()
        saveSettings()
        Task {
            await registerWithServer()
        }
    }

    public func presentOverlay(for alert: RingOpsAlert) {
        store.appendAlert(alert)
        alerts = store.loadAlerts()
        activeOverlayAlert = alert
        if alert.mode == .alarm || alert.mode == .call {
            SoundPlayer.shared.play(
                soundName: alert.sound,
                loop: true,
                volume: Float(max(0.25, alert.volume))
            )
        }
    }

    public func triggerDemoAlert(mode: AlertMode) {
        let demo = RingOpsAlert(
            id: UUID().uuidString,
            incidentId: "demo-\(Int(Date().timeIntervalSince1970))",
            title: mode == .call ? "PagerDuty SEV-1 Escalation" : mode == .alarm ? "Production API Outage" : "Deployment Succeeded",
            subtitle: mode == .notification ? "ringops-prod-eu1" : "us-east-1 primary cluster",
            body: mode == .call
                ? "Primary PostgreSQL cluster connection pool exhausted (99.4%). Immediate response required."
                : mode == .alarm
                    ? "HTTP 503 error rate exceeded 45% for 2 minutes on api.example.com."
                    : "Service ringops-relay rolled out cleanly to all regions.",
            mode: mode,
            level: mode == .notification ? .timeSensitive : .critical,
            volume: 1.0,
            sound: mode == .call ? "ringtone_classic" : mode == .alarm ? "siren" : "chime",
            caller: mode == .call ? "Alertmanager Primary" : nil,
            tts: "1"
        )
        if mode == .notification {
            store.appendAlert(demo)
            alerts = store.loadAlerts()
            SoundPlayer.shared.play(soundName: demo.sound, loop: false)
        } else {
            presentOverlay(for: demo)
        }
    }

    public func acknowledge(alert: RingOpsAlert, speakSummary: Bool = true) {
        SoundPlayer.shared.stop()
        CallKitBridge.shared.endActiveCall()
        _ = store.acknowledgeAlert(idOrIncidentId: alert.incidentId)
        alerts = store.loadAlerts()
        if activeOverlayAlert?.id == alert.id {
            activeOverlayAlert = nil
        }

        if speakSummary && (alert.tts != nil || settings.autoSpeakOnAnswer) {
            SoundPlayer.shared.speak(text: alert.spokenSummary)
        }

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
        CallKitBridge.shared.endActiveCall()
        if activeOverlayAlert?.id == alert.id {
            activeOverlayAlert = nil
        }

        let seconds = max(60, alert.snoozeSeconds)
        let content = UNMutableNotificationContent()
        content.title = "Snoozed: \(alert.title)"
        content.body = alert.body
        content.sound = UNNotificationSound(named: UNNotificationSoundName("\(alert.sound).caf"))
        content.interruptionLevel = .timeSensitive
        content.userInfo = [
            "id": alert.id,
            "incident_id": alert.incidentId,
            "mode": alert.mode.rawValue,
            "level": alert.level.rawValue,
        ]

        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: TimeInterval(seconds), repeats: false)
        let req = UNNotificationRequest(
            identifier: "snooze-\(alert.incidentId)",
            content: content,
            trigger: trigger
        )
        UNUserNotificationCenter.current().add(req)
    }

    public func dismissOverlayWithoutAck(_ alert: RingOpsAlert) {
        SoundPlayer.shared.stop()
        CallKitBridge.shared.endActiveCall()
        if activeOverlayAlert?.id == alert.id {
            activeOverlayAlert = nil
        }
    }

    public func deleteAlert(_ alert: RingOpsAlert) {
        store.deleteAlert(idOrIncidentId: alert.id)
        alerts = store.loadAlerts()
    }

    public func clearAlerts() {
        store.clearAllAlerts()
        alerts = []
    }

    public func refreshDiagnostics() async {
        let notifSettings = await UNUserNotificationCenter.current().notificationSettings()
        notificationAuthStatus = notifSettings.authorizationStatus
        criticalAlertAuthorized = notifSettings.criticalAlertSetting == .enabled
        timeSensitiveAuthorized = notifSettings.timeSensitiveSetting == .enabled
        alarmKitStatus = AlarmKitCoordinator.currentAuthorizationStatus()
    }

    public func requestNotificationPermissions(includeCritical: Bool) async {
        var options: UNAuthorizationOptions = [.alert, .sound, .badge]
        if includeCritical {
            options.insert(.criticalAlert)
        }
        _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: options)
        await refreshDiagnostics()
    }

    public func requestAlarmKitPermission() async {
        alarmKitStatus = await AlarmKitCoordinator.requestAuthorization()
    }

    public func checkServerHealth() async -> Bool {
        let base = settings.serverURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard let url = URL(string: "\(base)/ping") else {
            serverReachable = false
            return false
        }
        do {
            let (_, response) = try await URLSession.shared.data(from: url)
            let ok = (response as? HTTPURLResponse)?.statusCode == 200
            serverReachable = ok
            return ok
        } catch {
            serverReachable = false
            return false
        }
    }

    public func registerWithServer() async {
        let base = settings.serverURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard !settings.apnsToken.isEmpty,
              let url = URL(string: "\(base)/register") else {
            serverRegistrationStatus = settings.apnsToken.isEmpty ? "Waiting for APNs Device Token" : "Invalid Server URL"
            return
        }

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 10
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        let body: [String: String] = [
            "device_key": settings.deviceKey,
            "device_token": settings.apnsToken,
            "device_type": "ios",
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)

        do {
            let (_, resp) = try await URLSession.shared.data(for: req)
            if let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) {
                serverRegistrationStatus = "Registered (\(settings.deviceKey))"
                serverReachable = true
            } else {
                serverRegistrationStatus = "Registration Failed"
            }
        } catch {
            serverRegistrationStatus = "Server Unreachable"
        }
    }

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
                }
            },
            RingOpsConstants.darwinNewAlertNotification as CFString,
            nil,
            .deliverImmediately
        )
    }
}
