package app.capgo.ringops.push

import android.content.ClipData
import android.content.ClipboardManager
import android.os.Build
import app.capgo.ringops.RingOpsApplication
import app.capgo.ringops.data.BarkPayloadParser
import app.capgo.ringops.data.DeliveryReceipt
import app.capgo.ringops.notifications.NotificationChannels
import app.capgo.ringops.notifications.PageActions
import app.capgo.ringops.notifications.PageNotifier
import app.capgo.ringops.notifications.ReadinessReader
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Receives the relay's data-only, high-priority FCM messages. Runs with the app closed;
 * Android gives it a short window, enough to post the page and send the receipt.
 */
class RingOpsMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        (applicationContext as RingOpsApplication).appState.onNewToken(token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val receivedAt = System.currentTimeMillis()
        val app = applicationContext as RingOpsApplication
        val data = message.data.toMutableMap()
        message.notification?.let { n ->
            if (data["title"].isNullOrBlank()) n.title?.let { data["title"] = it }
            if (data["body"].isNullOrBlank()) n.body?.let { data["body"] = it }
        }
        if (data.isEmpty()) return

        if (BarkPayloadParser.isTruthy(data["delete"])) {
            val target = data["incident_id"]?.takeIf { it.isNotBlank() } ?: data["id"]?.takeIf { it.isNotBlank() } ?: return
            PageActions.delete(this, target)
            return
        }

        val settings = app.repository.getSettings()
        val alert = BarkPayloadParser.parseMap(
            rawMap = data,
            decryptionKey = settings.encryptionKey.takeIf { settings.encryptionEnabled },
            algorithm = settings.encryptionAlgorithm
        ).copy(createdAtMs = receivedAt)

        app.repository.upsertAlert(alert)
        NotificationChannels.ensureCreated(this)
        val channel = PageNotifier.show(this, alert)

        if (alert.autoCopy && !alert.copyText.isNullOrBlank()) {
            runCatching {
                getSystemService(ClipboardManager::class.java)
                    ?.setPrimaryClip(ClipData.newPlainText("RingOps", alert.copyText))
            }
        }

        val receipt = DeliveryReceipt.build(
            alert = alert,
            readiness = ReadinessReader.read(this),
            channel = channel,
            os = "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})",
            receivedAtMs = receivedAt
        )
        app.repository.saveReceipt(receipt)
        // This method runs on a background thread, so a short blocking call is fine here.
        app.relay.sendReceipt(settings.baseUrl, settings.deviceKey, receipt)
    }
}
