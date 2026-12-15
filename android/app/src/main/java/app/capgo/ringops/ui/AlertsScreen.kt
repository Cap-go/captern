package app.capgo.ringops.ui

import android.content.Context
import android.content.Intent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Alarm
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.capgo.ringops.RingOpsApplication
import app.capgo.ringops.data.AlertLevel
import app.capgo.ringops.data.AlertMode
import app.capgo.ringops.data.RingOpsAlert
import app.capgo.ringops.notifications.AlertDispatcher
import app.capgo.ringops.ui.theme.AmberWarning
import app.capgo.ringops.ui.theme.CrimsonPrimary
import app.capgo.ringops.ui.theme.EmeraldOk
import app.capgo.ringops.ui.theme.ObsidianSurface
import app.capgo.ringops.ui.theme.SlateTextMuted
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

@Composable
fun AlertsScreen(
    app: RingOpsApplication,
    alerts: List<RingOpsAlert>
) {
    val context = LocalContext.current
    var filterMode by remember { mutableStateOf<AlertMode?>(null) }

    val filtered = remember(alerts, filterMode) {
        if (filterMode == null) alerts else alerts.filter { it.mode == filterMode }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = ObsidianSurface),
                shape = RoundedCornerShape(16.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text(
                        text = "Instant On-Call Simulator",
                        fontWeight = FontWeight.Bold,
                        fontSize = 15.sp,
                        color = Color.White
                    )
                    Spacer(modifier = Modifier.height(10.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Button(
                            onClick = { triggerDemoAlert(context, AlertMode.ALARM) },
                            colors = ButtonDefaults.buttonColors(containerColor = CrimsonPrimary),
                            modifier = Modifier.weight(1f)
                        ) {
                            Icon(Icons.Filled.Alarm, contentDescription = null)
                            Spacer(modifier = Modifier.padding(2.dp))
                            Text("Test Alarm")
                        }
                        Button(
                            onClick = { triggerDemoAlert(context, AlertMode.CALL) },
                            colors = ButtonDefaults.buttonColors(containerColor = AmberWarning),
                            modifier = Modifier.weight(1f)
                        ) {
                            Icon(Icons.Filled.Call, contentDescription = null, tint = Color.Black)
                            Spacer(modifier = Modifier.padding(2.dp))
                            Text("Test Call", color = Color.Black)
                        }
                    }
                    if (alerts.isNotEmpty()) {
                        Spacer(modifier = Modifier.height(8.dp))
                        OutlinedButton(
                            onClick = { app.repository.clearAlerts() },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text("Clear Timeline (${alerts.size})")
                        }
                    }
                }
            }
        }

        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                FilterChip(
                    selected = filterMode == null,
                    onClick = { filterMode = null },
                    label = { Text("All") }
                )
                AlertMode.entries.forEach { mode ->
                    FilterChip(
                        selected = filterMode == mode,
                        onClick = { filterMode = mode },
                        label = { Text(mode.displayName) }
                    )
                }
            }
        }

        if (filtered.isEmpty()) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = ObsidianSurface),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(
                        modifier = Modifier.padding(24.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Text("No Alerts Yet", fontWeight = FontWeight.Bold, fontSize = 17.sp)
                        Spacer(modifier = Modifier.height(6.dp))
                        Text(
                            "Send a push to your Endpoints URL or tap Test Alarm / Test Call above.",
                            color = SlateTextMuted,
                            fontSize = 14.sp
                        )
                    }
                }
            }
        } else {
            items(filtered, key = { it.id }) { alert ->
                AlertTimelineCard(
                    alert = alert,
                    onAck = {
                        app.repository.acknowledgeAlert(alert.incidentId)
                        val settings = app.repository.getSettings()
                        app.applicationScope.launch {
                            app.apiClient.acknowledgeIncident(
                                incidentId = alert.incidentId,
                                ackUrl = alert.ackUrl,
                                serverUrl = settings.serverUrl,
                                deviceKey = settings.deviceKey
                            )
                        }
                    },
                    onDelete = { app.repository.deleteAlert(alert.id) }
                )
            }
        }
    }
}

@Composable
private fun AlertTimelineCard(
    alert: RingOpsAlert,
    onAck: () -> Unit,
    onDelete: () -> Unit
) {
    val badgeColor = when (alert.mode) {
        AlertMode.ALARM -> CrimsonPrimary
        AlertMode.CALL -> AmberWarning
        AlertMode.NOTIFICATION -> Color(0xFF3B82F6)
    }
    val timeStr = remember(alert.createdAtMs) {
        SimpleDateFormat("MMM d, HH:mm:ss", Locale.getDefault()).format(Date(alert.createdAtMs))
    }

    Card(
        colors = CardDefaults.cardColors(containerColor = ObsidianSurface),
        shape = RoundedCornerShape(14.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Surface(
                    color = if (alert.isAcknowledged) EmeraldOk.copy(alpha = 0.2f) else badgeColor.copy(alpha = 0.2f),
                    shape = RoundedCornerShape(999.dp)
                ) {
                    Text(
                        text = if (alert.isAcknowledged) "ACKNOWLEDGED" else alert.mode.displayName.uppercase(),
                        color = if (alert.isAcknowledged) EmeraldOk else badgeColor,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                    )
                }
                Text(timeStr, color = SlateTextMuted, fontSize = 12.sp)
            }

            Spacer(modifier = Modifier.height(8.dp))
            Text(alert.title, fontWeight = FontWeight.Bold, fontSize = 16.sp, color = Color.White)
            if (!alert.subtitle.isNullOrBlank()) {
                Text(alert.subtitle, fontSize = 13.sp, color = SlateTextMuted)
            }
            if (alert.body.isNotBlank()) {
                Spacer(modifier = Modifier.height(4.dp))
                Text(alert.body, fontSize = 14.sp, color = Color(0xFFE2E8F0))
            }

            Spacer(modifier = Modifier.height(8.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "ID: ${alert.incidentId}",
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    color = SlateTextMuted
                )
                Row {
                    if (!alert.isAcknowledged) {
                        IconButton(onClick = onAck) {
                            Icon(Icons.Filled.Check, contentDescription = "Acknowledge", tint = EmeraldOk)
                        }
                    }
                    IconButton(onClick = onDelete) {
                        Icon(Icons.Filled.Delete, contentDescription = "Delete", tint = SlateTextMuted)
                    }
                }
            }
        }
    }
}

private fun triggerDemoAlert(context: Context, mode: AlertMode) {
    val now = System.currentTimeMillis()
    val demo = RingOpsAlert(
        id = UUID.randomUUID().toString(),
        incidentId = "demo-${now / 1000}",
        title = if (mode == AlertMode.CALL) "PagerDuty SEV-1 Escalation" else "Production API Outage",
        subtitle = "us-east-1 primary cluster",
        body = if (mode == AlertMode.CALL) {
            "Primary PostgreSQL cluster connection pool exhausted (99.4%)."
        } else {
            "HTTP 503 error rate exceeded 45% for 2 minutes on api.example.com."
        },
        mode = mode,
        level = AlertLevel.CRITICAL,
        volume = 1.0f,
        sound = if (mode == AlertMode.CALL) "ringtone_classic" else "siren",
        caller = if (mode == AlertMode.CALL) "Alertmanager Primary" else null,
        tts = "1"
    )
    AlertDispatcher.dispatchAlert(context, demo)
}
