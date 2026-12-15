import Foundation
import UserNotifications

final class NotificationService: UNNotificationServiceExtension {
    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var bestAttemptContent: UNMutableNotificationContent?

    override func didReceive(
        _ request: UNNotificationRequest,
        withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
    ) {
        self.contentHandler = contentHandler
        let mutableContent = (request.content.mutableCopy() as? UNMutableNotificationContent)
            ?? UNMutableNotificationContent()
        self.bestAttemptContent = mutableContent

        let userInfo = request.content.userInfo
        let settings = SharedAlertStore.shared.loadSettings()

        if BarkPayloadParser.isDeleteRequest(userInfo) {
            let targetId = BarkPayloadParser.stringValue(userInfo, keys: ["incident_id", "id"]) ?? ""
            if !targetId.isEmpty {
                SharedAlertStore.shared.deleteAlert(idOrIncidentId: targetId)
                UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [targetId, request.identifier])
                SharedAlertStore.shared.postDarwinNewAlertNotification()
            }
            mutableContent.title = ""
            mutableContent.body = ""
            mutableContent.sound = nil
            contentHandler(mutableContent)
            return
        }

        let alert = BarkPayloadParser.parse(
            userInfo: userInfo,
            decryptionKey: settings.encryptionEnabled ? settings.encryptionKey : nil,
            algorithm: settings.encryptionAlgorithm
        )

        mutableContent.title = alert.title
        if let subtitle = alert.subtitle, !subtitle.isEmpty {
            mutableContent.subtitle = subtitle
        }
        mutableContent.body = alert.body
        if let group = alert.group, !group.isEmpty {
            mutableContent.threadIdentifier = group
        }

        switch alert.mode {
        case .call:
            mutableContent.categoryIdentifier = "RINGOPS_CALL"
        case .alarm:
            mutableContent.categoryIdentifier = "RINGOPS_ALARM"
        case .notification:
            mutableContent.categoryIdentifier = "RINGOPS_ALERT"
        }

        // Preserve normalized metadata for tap / action handlers
        var updatedUserInfo = mutableContent.userInfo
        updatedUserInfo["id"] = alert.id
        updatedUserInfo["incident_id"] = alert.incidentId
        updatedUserInfo["mode"] = alert.mode.rawValue
        updatedUserInfo["level"] = alert.level.rawValue
        if let ackUrl = alert.ackUrl { updatedUserInfo["ack_url"] = ackUrl }
        if let caller = alert.caller { updatedUserInfo["caller"] = caller }
        if let tts = alert.tts { updatedUserInfo["tts"] = tts }
        mutableContent.userInfo = updatedUserInfo

        let shouldLoop = alert.mode == .alarm || alert.mode == .call || BarkPayloadParser.isTruthy(userInfo["call"])
        let soundFile = shouldLoop
            ? AudioLooper.ensureLoopingSound(named: alert.sound)
            : "\(alert.sound).caf"

        SharedAlertStore.shared.appendAlert(alert)
        SharedAlertStore.shared.postDarwinNewAlertNotification()

        UNUserNotificationCenter.current().getNotificationSettings { notifSettings in
            let soundName = UNNotificationSoundName(rawValue: soundFile)

            switch alert.level {
            case .critical:
                if notifSettings.criticalAlertSetting == .enabled {
                    mutableContent.interruptionLevel = .critical
                    mutableContent.sound = UNNotificationSound.criticalSoundNamed(
                        soundName,
                        withAudioVolume: Float(max(0.1, alert.volume))
                    )
                } else {
                    // Graceful degradation when Apple Critical Alerts entitlement isn't yet granted
                    mutableContent.interruptionLevel = .timeSensitive
                    mutableContent.sound = UNNotificationSound(named: soundName)
                }
            case .timeSensitive:
                mutableContent.interruptionLevel = .timeSensitive
                mutableContent.sound = UNNotificationSound(named: soundName)
            case .passive:
                mutableContent.interruptionLevel = .passive
                mutableContent.sound = UNNotificationSound(named: soundName)
            case .active:
                mutableContent.interruptionLevel = .active
                mutableContent.sound = UNNotificationSound(named: soundName)
            }

            if (alert.mode == .alarm || alert.mode == .call)
                && AlarmKitCoordinator.currentAuthorizationStatus() == .authorized {
                Task {
                    let scheduled = await AlarmKitCoordinator.scheduleImmediateAlarm(for: alert, delaySeconds: 1.0)
                    if scheduled {
                        // The system alarm rings through Silent mode; keep the banner quiet
                        // so the two sounds do not overlap.
                        mutableContent.sound = nil
                    }
                    contentHandler(mutableContent)
                }
            } else {
                contentHandler(mutableContent)
            }
        }
    }

    override func serviceExtensionTimeWillExpire() {
        if let contentHandler, let bestAttemptContent {
            contentHandler(bestAttemptContent)
        }
    }
}
