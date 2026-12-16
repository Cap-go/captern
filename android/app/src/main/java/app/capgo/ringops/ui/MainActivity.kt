package app.capgo.ringops.ui

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import app.capgo.ringops.RingOpsApplication
import app.capgo.ringops.notifications.PageNotifier
import app.capgo.ringops.ui.theme.RingOpsTheme

class MainActivity : ComponentActivity() {
    private val state get() = (applicationContext as RingOpsApplication).appState

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) openIncidentFrom(intent)
        state.registerIfNeeded()
        setContent {
            RingOpsTheme { RingOpsApp(state) }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        openIncidentFrom(intent)
    }

    /** A tapped page notification opens its incident. */
    private fun openIncidentFrom(intent: Intent?) {
        intent?.getStringExtra(PageNotifier.EXTRA_INCIDENT_ID)?.takeIf { it.isNotBlank() }?.let(state::openIncident)
    }
}
