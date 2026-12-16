package app.capgo.ringops.ui.setup

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.capgo.ringops.AppState
import app.capgo.ringops.AppState.Registration
import app.capgo.ringops.data.AlertMode
import app.capgo.ringops.data.RingOpsAlert
import app.capgo.ringops.receivedTestAlert
import app.capgo.ringops.ui.components.PrimaryButton
import app.capgo.ringops.ui.components.SecondaryButton
import app.capgo.ringops.ui.components.StatusDot
import app.capgo.ringops.ui.components.SystemIntents
import app.capgo.ringops.ui.components.alarmColor
import app.capgo.ringops.ui.components.formatTime
import app.capgo.ringops.ui.components.okColor
import app.capgo.ringops.ui.components.warningColor
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.ceil

private const val IN_APP_DELAY_SECONDS = 20

/**
 * Sends a real page to this phone from outside the app and follows it until it is acknowledged.
 * Two ways in: open the test link in the browser, or ask the relay to ring in 20 seconds.
 */
@Composable
fun RingTestPanel(state: AppState) {
    val alerts by state.alerts.collectAsStateWithLifecycle()
    val test by state.ringTest.collectAsStateWithLifecycle()
    val receipts by state.receipts.collectAsStateWithLifecycle()
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(test) {
        while (test != null) {
            now = System.currentTimeMillis()
            delay(1_000)
        }
    }
    val received = receivedTestAlert(alerts, test)

    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        when {
            received != null -> ResultView(state, received, receipts[received.incidentId]?.problem)
            test != null -> WaitingView(state, test!!, now)
            else -> StartView(state)
        }
    }
}

@Composable
private fun StartView(state: AppState) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val registration by state.registration.collectAsStateWithLifecycle()
    var mode by rememberSaveable { mutableStateOf(AlertMode.ALARM) }
    var scheduling by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val registered = registration is Registration.Registered

    val modes = listOf(AlertMode.ALARM to "Alarm", AlertMode.CALL to "Incoming call")
    SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
        modes.forEachIndexed { index, (value, label) ->
            SegmentedButton(
                selected = mode == value,
                onClick = { mode = value },
                shape = SegmentedButtonDefaults.itemShape(index, modes.size)
            ) { Text(label) }
        }
    }

    RegistrationLine(state, registration)

    PrimaryButton(
        text = "Open test link in browser",
        enabled = registered,
        onClick = {
            error = null
            state.beginRingTest(mode)
            SystemIntents.openUrl(context, state.testPageUrl(mode))
        }
    )
    SecondaryButton(
        text = if (scheduling) "Scheduling…" else "Ring me in $IN_APP_DELAY_SECONDS seconds",
        enabled = registered && !scheduling,
        onClick = {
            error = null
            scheduling = true
            scope.launch {
                error = state.scheduleRingTest(mode, IN_APP_DELAY_SECONDS)
                scheduling = false
            }
        }
    )
    TextButton(
        enabled = registered,
        onClick = { SystemIntents.share(context, state.testPageUrl(mode), "Send the test link") }
    ) {
        Icon(Icons.Filled.Share, contentDescription = null, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(8.dp))
        Text("Send the test link to your computer")
    }
    error?.let {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.Warning, contentDescription = null, tint = alarmColor(), modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
            Text(it, style = MaterialTheme.typography.bodyMedium, color = alarmColor())
        }
    }
}

@Composable
private fun RegistrationLine(state: AppState, registration: Registration) {
    when (registration) {
        Registration.Registered -> StatusDot(okColor(), "This phone is registered with ${state.serverHost}")
        Registration.Registering -> ProgressLine("Registering this phone…")
        Registration.WaitingForToken -> ProgressLine("Waiting for a push token from Google…")
        is Registration.Failed -> Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            StatusDot(alarmColor(), registration.message)
            TextButton(onClick = { state.register() }) { Text("Try again") }
        }
    }
}

@Composable
private fun ProgressLine(text: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp)
        Spacer(Modifier.width(8.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun WaitingView(state: AppState, test: AppState.RingTest, now: Long) {
    val fireAt = test.fireAtMs
    if (fireAt != null && fireAt > now) {
        Row(verticalAlignment = Alignment.Bottom) {
            Text(
                "${ceil((fireAt - now) / 1000.0).toInt()}",
                fontSize = 48.sp,
                fontWeight = FontWeight.Bold
            )
            Spacer(Modifier.width(8.dp))
            Text("seconds", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Text(
            "Lock your phone now with the power button. The test ${test.mode.shortName.lowercase()} rings when the countdown ends.",
            style = MaterialTheme.typography.bodyLarge
        )
    } else {
        ProgressLine("Waiting for the test page…")
        Text(
            if (fireAt == null) {
                "Lock your phone while the test page counts down in the browser. When it rings, acknowledge it on the lock screen."
            } else {
                "It should ring any moment. When it does, acknowledge it on the lock screen."
            },
            style = MaterialTheme.typography.bodyLarge
        )
    }

    val reference = fireAt ?: (test.startedAtMs + 30_000)
    if (now - reference > 45_000) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(MaterialTheme.colorScheme.surfaceContainerHigh)
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            Text("Nothing yet?", style = MaterialTheme.typography.titleSmall)
            Text(
                "Check that notifications are allowed, that the alarm volume is up, and that the phone has a network connection. The test page in the browser shows the delivery error if Google rejected the push.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
    }
    TextButton(onClick = { state.clearRingTest() }) { Text("Cancel test") }
}

@Composable
private fun ResultView(state: AppState, alert: RingOpsAlert, problem: String?) {
    if (problem != null) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Filled.Warning, contentDescription = null, tint = warningColor(), modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(8.dp))
                Text("It did not ring as an alarm", style = MaterialTheme.typography.titleSmall, color = warningColor())
            }
            Text(problem, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
    if (alert.isAcknowledged) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = okColor())
            Spacer(Modifier.width(8.dp))
            Text("It rang and you acknowledged it", style = MaterialTheme.typography.titleMedium, color = okColor())
        }
        Text(
            "Received ${formatTime(alert.createdAtMs)}. The relay recorded your acknowledgement, so the full path works.",
            style = MaterialTheme.typography.bodyLarge
        )
        TextButton(onClick = { state.clearRingTest() }) { Text("Run another test") }
    } else {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.NotificationsActive, contentDescription = null)
            Spacer(Modifier.width(8.dp))
            Text("Your phone received the test", style = MaterialTheme.typography.titleMedium)
        }
        Text("Open it and tap Acknowledge to finish.", style = MaterialTheme.typography.bodyLarge)
        PrimaryButton(text = "Open test page", onClick = { state.openIncident(alert.incidentId) })
    }
}
