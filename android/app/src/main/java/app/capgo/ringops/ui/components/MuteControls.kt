package app.capgo.ringops.ui.components

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.capgo.ringops.AppState
import app.capgo.ringops.data.RingOpsAlert
import kotlinx.coroutines.delay

@Composable
internal fun activeMutes(deadlines: Map<String, Long>): Map<String, Long> {
    val now by produceState(System.currentTimeMillis(), deadlines) {
        while (true) {
            value = System.currentTimeMillis()
            val next = deadlines.values.filter { it > value }.minOrNull() ?: break
            delay((next - value).coerceAtMost(60_000L))
        }
    }
    return deadlines.filterValues { it > now }
}

@Composable
internal fun MuteControls(state: AppState, alert: RingOpsAlert? = null) {
    val settings by state.settings.collectAsStateWithLifecycle()
    val active = activeMutes(settings.mutes)
    fun change(key: String, minutes: Int) {
        val time = System.currentTimeMillis()
        state.updateSettings { current ->
            val other = current.mutes.filterValues { it > time } - key
            current.copy(mutes = if (minutes == 0) other else other + (key to time + minutes * 60_000L))
        }
    }
    Column {
        val source = alert?.muteSource
        val key = source ?: ""
        if (alert == null || source != null) {
            if (source != null) Text(source, style = MaterialTheme.typography.labelLarge)
            var show by remember(key) { mutableStateOf(false) }
            val label = if (source == null) "Mute all alerts" else "Mute this source"
            if (key !in active) TextButton(onClick = { show = true }) { Text(label) }
            if (show) AlertDialog(
                onDismissRequest = { show = false },
                title = { Text(label) },
                text = {
                    Column {
                        Text("Silence new pages on this phone, including critical alarms and calls. Other responders are unaffected.")
                        for ((minutes, duration) in listOf(60 to "1 hour", 480 to "8 hours", 1440 to "24 hours")) {
                            TextButton(onClick = { change(key, minutes); show = false }) { Text(duration) }
                        }
                    }
                },
                confirmButton = { TextButton(onClick = { show = false }) { Text("Cancel") } }
            )
        } else {
            Text("Set group or caller on a push to mute its source. Mute all alerts in Settings.", style = MaterialTheme.typography.bodySmall)
        }
        active.forEach { (name, end) ->
            if (alert == null || name.isEmpty() || name == source) {
                val until = formatDateTime(end)
                Text("${name.ifEmpty { "All alerts" }} muted until $until")
                TextButton(onClick = { change(name, 0) }) { Text("Unmute now") }
            }
        }
    }
}
