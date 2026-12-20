package app.capgo.ringops.ui.incidents

import app.capgo.ringops.ui.components.MuteControls
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.outlined.Verified
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.capgo.ringops.AppState
import app.capgo.ringops.data.RingOpsAlert
import app.capgo.ringops.ui.components.BrandMark
import app.capgo.ringops.ui.components.DetailRow
import app.capgo.ringops.ui.components.PrimaryButton
import app.capgo.ringops.ui.components.SecondaryButton
import app.capgo.ringops.ui.components.SectionCard
import app.capgo.ringops.ui.components.SystemIntents
import app.capgo.ringops.ui.components.alarmColor
import app.capgo.ringops.ui.components.formatDateTime
import app.capgo.ringops.ui.components.formatTime
import app.capgo.ringops.ui.components.modeIcon
import app.capgo.ringops.ui.components.okColor

/** What is wrong first, then Acknowledge as the main action. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun IncidentScreen(state: AppState, idOrIncidentId: String) {
    val alerts by state.alerts.collectAsStateWithLifecycle()
    val receipts by state.receipts.collectAsStateWithLifecycle()
    val alert = alerts.firstOrNull { it.id == idOrIncidentId || it.incidentId == idOrIncidentId }
    BackHandler { state.closeIncident() }
    if (alert == null) {
        LaunchedEffect(Unit) { state.closeIncident() }
        return
    }
    var snoozed by remember(alert.incidentId) { mutableStateOf(alert.isSnoozed) }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        BrandMark(size = 24.dp)
                        Spacer(Modifier.width(8.dp))
                        Text("Captern", style = MaterialTheme.typography.titleMedium)
                    }
                },
                actions = { TextButton(onClick = { state.closeIncident() }) { Text("Close") } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background)
            )
        },
        bottomBar = {
            Surface(color = MaterialTheme.colorScheme.surfaceContainer) {
                Column(
                    modifier = Modifier
                        .navigationBarsPadding()
                        .padding(horizontal = 20.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    if (alert.isAcknowledged) {
                        PrimaryButton("Done", onClick = { state.closeIncident() })
                    } else {
                        PrimaryButton("Acknowledge", onClick = { state.acknowledge(alert) })
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            SecondaryButton(
                                text = if (snoozed) "Snoozed" else "Snooze ${alert.snoozeMinutes} min",
                                enabled = !snoozed,
                                modifier = Modifier.weight(1f),
                                onClick = {
                                    state.snooze(alert)
                                    snoozed = true
                                }
                            )
                            SecondaryButton(
                                text = "Read aloud",
                                modifier = Modifier.weight(1f),
                                onClick = { state.readAloud(alert) }
                            )
                        }
                    }
                }
            }
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(24.dp)
        ) {
            Header(alert)
            MuteControls(state, alert)
            if (alert.body.isNotBlank()) {
                SelectionContainer { Text(alert.body, style = MaterialTheme.typography.bodyLarge) }
            }
            Details(alert, receipts[alert.incidentId]?.deliveredAs)
            if (alert.isTest) TestNote(alert)
        }
    }
}

@Composable
private fun Header(alert: RingOpsAlert) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        val color = if (alert.isAcknowledged) okColor() else alarmColor()
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(modeIcon(alert.mode), contentDescription = null, tint = color, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
            Text(
                when {
                    alert.isAcknowledged -> "Acknowledged"
                    alert.isTest -> "Test ${alert.mode.shortName.lowercase()}"
                    else -> "Open incident"
                },
                style = MaterialTheme.typography.titleSmall,
                color = color
            )
        }
        Text(alert.title, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        alert.subtitle?.takeIf { it.isNotBlank() }?.let {
            Text(it, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun Details(alert: RingOpsAlert, deliveredAs: String?) {
    val context = LocalContext.current
    SectionCard {
        DetailRow("Received", formatDateTime(alert.createdAtMs))
        alert.caller?.takeIf { it.isNotBlank() }?.let {
            HorizontalDivider()
            DetailRow("From", it)
        }
        HorizontalDivider()
        DetailRow("Type", alert.mode.displayName)
        alert.acknowledgedAtMs?.let {
            HorizontalDivider()
            DetailRow("Acknowledged", formatTime(it))
        }
        if (alert.mode.rings) {
            HorizontalDivider()
            DetailRow("Delivered as", deliveredAs ?: "Alarm")
        }
        HorizontalDivider()
        SelectionContainer { DetailRow("Incident ID", alert.incidentId, monospace = true) }
        alert.url?.takeIf { it.startsWith("https://") || it.startsWith("http://") }?.let { url ->
            HorizontalDivider()
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { SystemIntents.openUrl(context, url) }
                    .padding(vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Open runbook or dashboard", style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                Icon(Icons.AutoMirrored.Filled.OpenInNew, contentDescription = null, modifier = Modifier.size(18.dp))
            }
        }
    }
}

@Composable
private fun TestNote(alert: RingOpsAlert) {
    Row(verticalAlignment = Alignment.Top) {
        Icon(
            Icons.Outlined.Verified,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(20.dp)
        )
        Spacer(Modifier.width(10.dp))
        Text(
            if (alert.isAcknowledged) {
                "Your phone received the test and the relay recorded your acknowledgement. Real pages will reach you the same way."
            } else {
                "This page came from a ring test. Acknowledge it to confirm the full path works."
            },
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}
