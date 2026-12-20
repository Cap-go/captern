package app.capgo.ringops.ui.integrate

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.MenuBook
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.capgo.ringops.AppState
import app.capgo.ringops.data.RelayUrls
import app.capgo.ringops.ui.components.SectionCard
import app.capgo.ringops.ui.components.SectionFooter
import app.capgo.ringops.ui.components.SectionHeader
import app.capgo.ringops.ui.components.SystemIntents
import app.capgo.ringops.ui.components.TabPage
import kotlinx.coroutines.delay

@Composable
fun IntegrateScreen(state: AppState) {
    val context = LocalContext.current
    val settings by state.settings.collectAsStateWithLifecycle()
    val pushUrl = RelayUrls.pushUrl(settings.baseUrl, settings.deviceKey)
    var showKey by remember(settings.deviceKey) { mutableStateOf(false) }
    var copied by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(copied) {
        if (copied != null) {
            delay(1_500)
            copied = null
        }
    }
    fun copy(label: String, text: String) {
        SystemIntents.copy(context, label, text)
        copied = label
    }

    TabPage(title = "Integrate") {
        item { PairPhone(settings.baseUrl, settings.deviceKey) }
        item {
            SectionHeader("Private push URL")
            SectionCard {
                KeyPreview(
                    pushUrl, settings.deviceKey, showKey,
                    style = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace),
                    modifier = Modifier.padding(top = 12.dp)
                )
                TextButton(onClick = { showKey = !showKey }) {
                    Icon(if (showKey) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility, contentDescription = null)
                    Spacer(Modifier.width(8.dp))
                    Text(if (showKey) "Hide device key" else "Show device key")
                }
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.padding(bottom = 12.dp)) {
                    OutlinedButton(onClick = { copy("push URL", pushUrl) }) {
                        Icon(
                            if (copied == "push URL") Icons.Filled.Check else Icons.Filled.ContentCopy,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(Modifier.width(8.dp))
                        Text(if (copied == "push URL") "Copied" else "Copy")
                    }
                    OutlinedButton(onClick = { SystemIntents.share(context, pushUrl, "Share push URL") }) {
                        Icon(Icons.Filled.Share, contentDescription = null, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text("Share")
                    }
                }
            }
            SectionFooter(
                "Copy and Share include the full key. Anyone with this URL can page this phone. Keep it in your monitoring tool's secrets. If it leaks, rotate the device key in Settings."
            )
        }
        item {
            SectionHeader("Quick test from a browser or script")
            Snippet(
                text = RelayUrls.quickTestUrl(settings.baseUrl, settings.deviceKey),
                label = "GET URL",
                copied = copied == "GET URL",
                deviceKey = settings.deviceKey,
                showKey = showKey,
                onCopy = ::copy
            )
            SectionFooter("Notifications escalate to an alarm after 1 minute unless acknowledged or disabled. Use ?auto_upgrade=false for notification only or ?mode=alarm to ring immediately.")
        }
        item {
            SectionHeader("JSON request")
            Snippet(
                text = RelayUrls.curlCommand(settings.baseUrl, settings.deviceKey),
                label = "cURL",
                copied = copied == "cURL",
                deviceKey = settings.deviceKey,
                showKey = showKey,
                onCopy = ::copy
            )
            SectionFooter("Compatible with Bark clients. Send the same incident_id again to update an alert instead of creating a new one.")
        }
        item {
            SectionHeader("Fields")
            SectionCard {
                val fields = listOf(
                    "mode" to "notification, alarm, or call",
                    "auto_upgrade" to "false for notification only",
                    "upgrade_after" to "1–86400 seconds, default 60",
                    "upgrade_to" to "alarm or call",
                    "title, body" to "What is wrong, shown on the lock screen",
                    "incident_id" to "Your ID for the incident, used for acknowledgement",
                    "ack_url" to "Called with a POST when someone acknowledges",
                    "group" to "Stable name for muting one source, such as staging",
                    "caller" to "Name shown for call pages",
                    "url" to "Runbook or dashboard link on the incident screen"
                )
                fields.forEach { (name, detail) ->
                    Column(Modifier.padding(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            name,
                            style = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace),
                            fontWeight = FontWeight.Medium
                        )
                        Text(detail, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    HorizontalDivider()
                }
                TextButton(onClick = { SystemIntents.openUrl(context, "https://captern.app/docs/integrations") }) {
                    Text("Monitoring integrations")
                }
                TextButton(
                    onClick = { SystemIntents.openUrl(context, "https://captern.app/docs/api") },
                    modifier = Modifier.padding(vertical = 4.dp)
                ) {
                    Icon(Icons.AutoMirrored.Outlined.MenuBook, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text("Full API reference")
                }
            }
        }
    }
}

@Composable
private fun KeyPreview(
    text: String,
    deviceKey: String,
    showKey: Boolean,
    style: androidx.compose.ui.text.TextStyle,
    modifier: Modifier,
    softWrap: Boolean = true
) {
    if (showKey) {
        SelectionContainer { Text(text, style = style, softWrap = softWrap, modifier = modifier) }
    } else {
        Text(text.replace(deviceKey, "••••••••"), style = style, softWrap = softWrap, modifier = modifier)
    }
}

@Composable
private fun Snippet(
    text: String,
    label: String,
    copied: Boolean,
    deviceKey: String,
    showKey: Boolean,
    onCopy: (String, String) -> Unit
) {
    SectionCard {
        KeyPreview(
            text, deviceKey, showKey,
            style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
            softWrap = false,
            modifier = Modifier.horizontalScroll(rememberScrollState()).padding(vertical = 12.dp)
        )
        TextButton(onClick = { onCopy(label, text) }, modifier = Modifier.padding(bottom = 4.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(if (copied) Icons.Filled.Check else Icons.Filled.ContentCopy, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text(if (copied) "Copied" else "Copy $label")
            }
        }
    }
}
