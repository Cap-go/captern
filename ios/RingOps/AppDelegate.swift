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
            title: "Snooze 5m",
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

    func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        let userInfo = notification.request.content.userInfo
        Task { @MainActor in
            let settings = SharedAlertStore.shared.loadSettings()
            let alert = BarkPayloadParser.parse(
                userInfo: userInfo,
                decryptionKey: settings.encryptionEnabled ? settings.encryptionKey : nil,
                algorithm: settings.encryptionAlgorithm
            )
            if alert.mode == .alarm || alert.mode == .call {
                AppState.shared.presentOverlay(for: alert)
            } else {
                SharedAlertStore.shared.appendAlert(alert)
                AppState.shared.reloadFromSharedStore()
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
            let settings = SharedAlertStore.shared.loadSettings()
            let alert = BarkPayloadParser.parse(
                userInfo: userInfo,
                decryptionKey: settings.encryptionEnabled ? settings.encryptionKey : nil,
                algorithm: settings.encryptionAlgorithm
            )

            switch actionId {
            case "ACTION_ACKNOWLEDGE":
                AppState.shared.acknowledge(alert: alert, speakSummary: true)
            case "ACTION_SNOOZE":
                AppState.shared.snooze(alert: alert)
            default:
                if alert.mode == .alarm || alert.mode == .call {
                    AppState.shared.presentOverlay(for: alert)
                } else {
                    SharedAlertStore.shared.appendAlert(alert)
                    AppState.shared.reloadFromSharedStore()
                }
            }
            completionHandler()
        }
    }
}
