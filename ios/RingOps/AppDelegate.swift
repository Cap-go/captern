import Foundation
import UIKit
import UserNotifications

final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        registerNotificationCategories(on: center)

        application.registerForRemoteNotifications()
        DispatchQueue.global(qos: .utility).async { AudioLooper.prepareAllLoops() }
        #if ENABLE_VOIP_PUSH
        Task { @MainActor in
            CallKitBridge.shared.registerVoIPPush()
        }
        #endif
        return true
    }

    private func registerNotificationCategories(on center: UNUserNotificationCenter) {
        let ackAction = UNNotificationAction(
            identifier: "ACTION_ACKNOWLEDGE",
            title: "Acknowledge",
            options: [.foreground]
        )
        let snoozeAction = UNNotificationAction(
            identifier: "ACTION_SNOOZE",
            title: "Snooze 5 min",
            options: []
        )

        let callCat = UNNotificationCategory(
            identifier: "RINGOPS_CALL",
            actions: [ackAction, snoozeAction],
            intentIdentifiers: [],
            options: [.customDismissAction]
        )
        let alarmCat = UNNotificationCategory(
            identifier: "RINGOPS_ALARM",
            actions: [ackAction, snoozeAction],
            intentIdentifiers: [],
            options: [.customDismissAction]
        )
        let alertCat = UNNotificationCategory(
            identifier: "RINGOPS_ALERT",
            actions: [ackAction],
            intentIdentifiers: [],
            options: []
        )
        center.setNotificationCategories([callCat, alarmCat, alertCat])
    }

    func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task { @MainActor in
            AppState.shared.updateDeviceToken(hex)
        }
    }

    func application(
        _ application: UIApplication,
        didFailToRegisterForRemoteNotificationsWithError error: Error
    ) {
        Task { @MainActor in
            await AppState.shared.refreshDiagnostics()
        }
    }

    /// Alarm and call pages carry `content-available`, so iOS wakes Captern in the background
    /// (unless the user force-quit it). The app then makes sure a system alarm rings.
    func application(
        _ application: UIApplication,
        didReceiveRemoteNotification userInfo: [AnyHashable: Any],
        fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void
    ) {
        Task { @MainActor in
            if BarkPayloadParser.isDeleteRequest(userInfo) {
                completionHandler(.noData)
                return
            }
            let alert = Self.parseAlert(userInfo)
            AppState.shared.ingest(alert)
            await AppState.shared.ensureAlarm(for: alert)
            completionHandler(.newData)
        }
    }

    private static func parseAlert(_ userInfo: [AnyHashable: Any]) -> RingOpsAlert {
        let settings = SharedAlertStore.shared.loadSettings()
        return BarkPayloadParser.parse(
            userInfo: userInfo,
            decryptionKey: settings.encryptionEnabled ? settings.encryptionKey : nil,
            algorithm: settings.encryptionAlgorithm
        )
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        let alert = Self.parseAlert(notification.request.content.userInfo)
        if SharedAlertStore.shared.loadSettings().isMuted(alert) {
            Task { @MainActor in AppState.shared.ingest(alert) }
            completionHandler([.list])
            return
        }
        Task { @MainActor in
            if alert.mode == .alarm || alert.mode == .call {
                AppState.shared.openIncident(alert)
                await AppState.shared.ensureAlarm(for: alert)
            } else {
                AppState.shared.ingest(alert)
            }
        }
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let userInfo = response.notification.request.content.userInfo
        let actionId = response.actionIdentifier

        Task { @MainActor in
            let alert = Self.parseAlert(userInfo)
            switch actionId {
            case "ACTION_ACKNOWLEDGE":
                AppState.shared.ingest(alert)
                AppState.shared.acknowledge(alert: alert)
            case "ACTION_SNOOZE":
                AppState.shared.ingest(alert)
                AppState.shared.snooze(alert: alert)
            case UNNotificationDismissActionIdentifier:
                AppState.shared.ingest(alert)
            default:
                // Tapping the alert opens Captern on the incident so the person sees what is wrong.
                AppState.shared.openIncident(alert)
            }
            completionHandler()
        }
    }
}
