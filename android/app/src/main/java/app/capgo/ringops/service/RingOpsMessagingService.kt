package app.capgo.ringops.service

import android.util.Log
import app.capgo.ringops.RingOpsApplication
import app.capgo.ringops.notifications.AlertDispatcher
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.launch

class RingOpsMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        val app = applicationContext as? RingOpsApplication ?: return
        val settings = app.repository.updateSettings { it.copy(fcmToken = token) }
        app.applicationScope.launch {
            runCatching {
                app.apiClient.registerDevice(settings.serverUrl, settings.deviceKey, token)
            }.onFailure {
                Log.w(TAG, "Failed to register refreshed FCM token", it)
            }
        }
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val merged = message.data.toMutableMap()
        message.notification?.let { notif ->
            if (!merged.containsKey("title") && !notif.title.isNullOrBlank()) {
                merged["title"] = notif.title!!
            }
            if (!merged.containsKey("body") && !notif.body.isNullOrBlank()) {
                merged["body"] = notif.body!!
            }
        }
        if (merged.isEmpty()) return
        AlertDispatcher.handleIncomingMap(applicationContext, merged)
    }

    companion object {
        private const val TAG = "RingOpsFCM"
    }
}
