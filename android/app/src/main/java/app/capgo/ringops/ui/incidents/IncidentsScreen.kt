package app.capgo.ringops.ui.incidents

import app.capgo.ringops.ui.components.activeMutes
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.MoreVert
import app.capgo.ringops.ui.components.BeaconBanner
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import app.capgo.ringops.ui.components.PrimaryButton
import androidx.compose.material3.Surface
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.capgo.ringops.AppState
import app.capgo.ringops.data.RingOpsAlert
import app.capgo.ringops.ui.components.SectionHeader
import app.capgo.ringops.ui.components.TabPage
import app.capgo.ringops.ui.components.alarmColor
import app.capgo.ringops.ui.components.modeIcon
import app.capgo.ringops.ui.components.okColor
import app.capgo.ringops.ui.components.relativeTime
import app.capgo.ringops.ui.setup.RingTestPanel
import androidx.compose.runtime.produceState
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun IncidentsScreen(state: AppState) {
    val alerts by state.alerts.collectAsStateWithLifecycle()
    val settings by state.settings.collectAsStateWithLifecycle()
    val active = activeMutes(settings.mutes)
    val muteNotice = when {
        "" in active -> "All alerts muted"
        active.isEmpty() -> null
        active.size == 1 -> "1 source muted"
        else -> "${active.size} sources muted"
    }
    var showTest by rememberSaveable { mutableStateOf(false) }
    var confirmClear by remember { mutableStateOf(false) }
    var menuOpen by remember { mutableStateOf(false) }
    val open = alerts.filter { !it.isAcknowledged }
    val history = alerts.filter { it.isAcknowledged }

    if (alerts.isEmpty()) {
        TabPage(title = "Incidents") {
            if (muteNotice != null) item { SectionHeader("$muteNotice · Manage in Settings") }
            item { EmptyState(onTest = { showTest = true }) }
        }
    } else {
        TabPage(
            title = "Incidents",
            actions = {
                Box {
                    IconButton(onClick = { menuOpen = true }) { Icon(Icons.Filled.MoreVert, contentDescription = "More") }
                    DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                        DropdownMenuItem(text = { Text("Send a test page") }, onClick = {
                            menuOpen = false
                            showTest = true
                        })
                        DropdownMenuItem(text = { Text("Clear all") }, onClick = {
                            menuOpen = false
                            confirmClear = true
                        })
                    }
                }
            }
        ) {
            if (muteNotice != null) item { SectionHeader("$muteNotice · Manage in Settings") }
            if (open.isNotEmpty()) {
                item { SectionHeader("Open (${open.size})") }
                items(open, key = { it.id }) { alert -> SwipeRow(state, alert) }
            }
            if (history.isNotEmpty()) {
                item { SectionHeader("Acknowledged (${history.size})") }
                items(history, key = { it.id }) { alert -> SwipeRow(state, alert) }
            }
        }
    }

    if (confirmClear) {
        AlertDialog(
            onDismissRequest = { confirmClear = false },
            title = { Text("Clear all incidents from this phone?") },
            text = { Text("This only removes the local history. It does not acknowledge anything on the relay.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmClear = false
                    state.clearAll()
                }) { Text("Clear all", color = alarmColor()) }
            },
            dismissButton = { TextButton(onClick = { confirmClear = false }) { Text("Cancel") } }
        )
    }

    if (showTest) {
        ModalBottomSheet(
            onDismissRequest = { showTest = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ) {
            Column(Modifier.padding(start = 20.dp, end = 20.dp, bottom = 32.dp)) {
                Text("Ring test", style = MaterialTheme.typography.titleLarge)
                Spacer(Modifier.height(16.dp))
                RingTestPanel(state)
            }
        }
    }
}

@Composable
private fun EmptyState(onTest: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(top = 16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        BeaconBanner()
        Text("No incidents yet", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.SemiBold)
        Text(
            "Connect a monitor in Integrate, or send a test page to check that this phone rings.",
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        PrimaryButton("Send a test page", onClick = onTest)
    }
}

/** Swipe right to acknowledge an open incident, swipe left to delete. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SwipeRow(state: AppState, alert: RingOpsAlert) {
    val dismissState = rememberSwipeToDismissBoxState()
    val scope = rememberCoroutineScope()
    val ackColor = okColor()
    val deleteColor = Color(0xFFC4302B)
    SwipeToDismissBox(
        state = dismissState,
        modifier = Modifier
            .padding(vertical = 4.dp)
            .clip(RoundedCornerShape(16.dp)),
        enableDismissFromStartToEnd = !alert.isAcknowledged,
        onDismiss = { value ->
            when (value) {
                SwipeToDismissBoxValue.StartToEnd -> {
                    state.acknowledge(alert)
                    scope.launch { dismissState.reset() }
                }
                SwipeToDismissBoxValue.EndToStart -> state.delete(alert)
                SwipeToDismissBoxValue.Settled -> Unit
            }
        },
        backgroundContent = {
            val direction = dismissState.dismissDirection
            val (color, icon, label, alignment) = when (direction) {
                SwipeToDismissBoxValue.StartToEnd -> Quad(ackColor, Icons.Filled.Check, "Acknowledge", Alignment.CenterStart)
                SwipeToDismissBoxValue.EndToStart -> Quad(deleteColor, Icons.Filled.Delete, "Delete", Alignment.CenterEnd)
                SwipeToDismissBoxValue.Settled -> Quad(Color.Transparent, null, "", Alignment.Center)
            }
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(color)
                    .padding(horizontal = 20.dp),
                contentAlignment = alignment
            ) {
                if (icon != null) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(icon, contentDescription = null, tint = Color.White)
                        Spacer(Modifier.width(8.dp))
                        Text(label, color = Color.White, style = MaterialTheme.typography.labelLarge)
                    }
                }
            }
        }
    ) {
        IncidentRow(alert = alert, onClick = { state.openIncident(alert.incidentId) })
    }
}

private data class Quad<A, B, C, D>(val a: A, val b: B, val c: C, val d: D)

@Composable
private fun IncidentRow(alert: RingOpsAlert, onClick: () -> Unit) {
    // Refreshes "21 seconds ago" while the list is on screen.
    val now by produceState(System.currentTimeMillis()) {
        while (true) {
            delay(15_000)
            value = System.currentTimeMillis()
        }
    }
    Surface(
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp),
            verticalAlignment = Alignment.Top
        ) {
            Icon(
                modeIcon(alert.mode),
                contentDescription = if (alert.isAcknowledged) "Acknowledged" else "Open incident",
                tint = if (alert.isAcknowledged) MaterialTheme.colorScheme.onSurfaceVariant else alarmColor(),
                modifier = Modifier.size(22.dp)
            )
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        if (alert.isTest) "Ring test" else alert.mode.shortName,
                        style = MaterialTheme.typography.labelMedium,
                        color = if (alert.isAcknowledged) MaterialTheme.colorScheme.onSurfaceVariant else alarmColor(),
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        relativeTime(alert.createdAtMs, now),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1
                    )
                }
                alert.muteSource?.let {
                    Text(it, style = MaterialTheme.typography.labelMedium, maxLines = 1,
                        overflow = TextOverflow.Ellipsis, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Text(alert.title, style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
                if (alert.body.isNotBlank()) {
                    Text(
                        alert.body,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }
    }
}
