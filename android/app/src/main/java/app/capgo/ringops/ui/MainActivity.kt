package app.capgo.ringops.ui

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import app.capgo.ringops.RingOpsApplication
import app.capgo.ringops.data.BarkPayloadParser
import app.capgo.ringops.notifications.AlertDispatcher
import app.capgo.ringops.ui.theme.RingOpsTheme
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        val app = applicationContext as RingOpsApplication
        handleDeepLink(intent)
        refreshFcmTokenSafely(app)

        setContent {
            RingOpsTheme {
                MainScreen(app = app)
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleDeepLink(intent)
    }

    private fun handleDeepLink(intent: Intent?) {
        val dataString = intent?.dataString ?: return
        val parsed = BarkPayloadParser.parseBarkUrl(dataString) ?: return
        AlertDispatcher.dispatchAlert(this, parsed)
    }

    private fun refreshFcmTokenSafely(app: RingOpsApplication) {
        // Only touch FirebaseMessaging when Firebase was initialized via google-services.json
        if (FirebaseApp.getApps(this).isEmpty()) return
        runCatching {
            FirebaseMessaging.getInstance().token.addOnSuccessListener { token ->
                if (!token.isNullOrBlank()) {
                    val settings = app.repository.updateSettings { it.copy(fcmToken = token) }
                    app.applicationScope.launch {
                        app.apiClient.registerDevice(settings.serverUrl, settings.deviceKey, token)
                    }
                }
            }
        }
    }
}
