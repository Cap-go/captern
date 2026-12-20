package app.capgo.ringops.ring

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import app.capgo.ringops.RingOpsApplication
import app.capgo.ringops.data.AlertMode
import app.capgo.ringops.data.RingOpsAlert
import app.capgo.ringops.notifications.PageActions
import app.capgo.ringops.notifications.PageNotifier
import app.capgo.ringops.ui.components.modeIcon
import app.capgo.ringops.ui.components.formatTime
import app.capgo.ringops.ui.theme.RingOpsColors
import app.capgo.ringops.ui.theme.RingOpsTheme
import kotlinx.coroutines.launch

/**
 * Full-screen page shown over the lock screen. While visible it plays the page's own sound
 * and the notification is quiet; if it goes away without an answer, the loud insistent
 * notification comes back, so a page keeps ringing until it is acknowledged or snoozed.
 */
class RingingActivity : ComponentActivity() {
    private val app get() = applicationContext as RingOpsApplication
    private lateinit var player: AlarmPlayer
    private var incidentId by mutableStateOf<String?>(null)
    private var alert by mutableStateOf<RingOpsAlert?>(null)
    private var visible = false

    /** Pages this screen silenced. Each one rings again if the screen goes away unanswered. */
    private val silenced = linkedSetOf<String>()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // The ringing screen is always dark, so the system bars use light icons.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
        )
        showOverLockScreen()
        player = AlarmPlayer(this)
        incidentId = intent.incidentId()
        alert = incidentId?.let { app.repository.findAlert(it) }

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.CREATED) {
                app.repository.alerts.collect { list ->
                    val id = incidentId
                    val current = list.firstOrNull { it.incidentId == id || it.id == id }
                    alert = current
                    if (current == null || current.isAcknowledged || current.isSnoozed) showNextOrFinish()
                }
            }
        }

        setContent {
            RingOpsTheme(darkTheme = true) {
                alert?.let { page ->
                    RingingScreen(
                        alert = page,
                        onAcknowledge = { acknowledge(page) },
                        onSnooze = { snooze(page) }
                    )
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val next = intent.incidentId() ?: return
        if (next == incidentId) return
        incidentId = next
        alert = app.repository.findAlert(next)
        if (visible) takeOverSound()
    }

    override fun onStart() {
        super.onStart()
        visible = true
        takeOverSound()
    }

    override fun onStop() {
        visible = false
        player.stop()
        // Left without an answer (Home, power button): hand ringing back to the notifications.
        if (!isChangingConfigurations && !isFinishing) {
            silenced.mapNotNull(::unanswered).forEach { PageNotifier.postRinging(this, it, loud = true) }
        }
        super.onStop()
    }

    override fun onDestroy() {
        player.stop()
        super.onDestroy()
    }

    private fun unanswered(id: String): RingOpsAlert? =
        app.repository.findAlert(id)?.takeIf { !it.isAcknowledged && !it.isSnoozed && !app.repository.getSettings().isMuted(it) }

    /** After a page is answered, show another page this screen silenced, if any. */
    private fun showNextOrFinish() {
        // The answered page and the repository update both land here; act once.
        if (incidentId?.let(::unanswered) != null) return
        player.stop()
        val next = silenced.firstOrNull { it != incidentId && unanswered(it) != null }
        if (next == null || isFinishing) {
            finish()
            return
        }
        incidentId = next
        alert = app.repository.findAlert(next)
        if (visible) takeOverSound()
    }

    private fun takeOverSound() {
        val page = incidentId?.let(::unanswered) ?: run {
            showNextOrFinish()
            return
        }
        silenced += page.incidentId
        PageNotifier.postRinging(this, page, loud = false)
        player.start(page.sound, page.volume)
    }

    private fun acknowledge(page: RingOpsAlert) {
        player.stop()
        PageActions.acknowledge(this, page.incidentId)
        if (app.repository.getSettings().readAloudOnAcknowledge) app.speaker.speak(page.spokenSummary)
        showNextOrFinish()
    }

    private fun snooze(page: RingOpsAlert) {
        player.stop()
        PageActions.snooze(this, page.incidentId)
        showNextOrFinish()
    }

    private fun showOverLockScreen() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            )
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    private fun Intent.incidentId(): String? =
        getStringExtra(PageNotifier.EXTRA_INCIDENT_ID)?.takeIf { it.isNotBlank() }
}

@Composable
private fun RingingScreen(alert: RingOpsAlert, onAcknowledge: () -> Unit, onSnooze: () -> Unit) {
    Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .safeDrawingPadding()
                .padding(horizontal = 24.dp, vertical = 16.dp)
        ) {
            Column(
                modifier = Modifier
                    .weight(1f)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                Spacer(Modifier.height(32.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(modeIcon(alert.mode), contentDescription = null, tint = RingOpsColors.alarm(true), modifier = Modifier.size(20.dp))
                    Spacer(Modifier.size(8.dp))
                    Text(
                        text = when {
                            alert.isTest -> "Test ${alert.mode.shortName.lowercase()}"
                            alert.mode == AlertMode.CALL -> "Incoming page"
                            else -> "Alarm page"
                        },
                        style = MaterialTheme.typography.titleSmall,
                        color = RingOpsColors.alarm(true)
                    )
                }
                if (alert.mode == AlertMode.CALL && !alert.caller.isNullOrBlank() && alert.caller != alert.title) {
                    Text(alert.caller, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Text(alert.title, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
                alert.subtitle?.takeIf { it.isNotBlank() }?.let {
                    Text(it, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                if (alert.body.isNotBlank()) {
                    Text(alert.body, style = MaterialTheme.typography.bodyLarge)
                }
                Text(
                    "Received ${formatTime(alert.createdAtMs)}",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Button(
                    onClick = onAcknowledge,
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 56.dp),
                    colors = ButtonDefaults.buttonColors()
                ) { Text("Acknowledge", style = MaterialTheme.typography.titleMedium) }
                OutlinedButton(
                    onClick = onSnooze,
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 56.dp)
                ) { Text("Snooze ${alert.snoozeMinutes} min", style = MaterialTheme.typography.titleMedium) }
            }
        }
    }
}
