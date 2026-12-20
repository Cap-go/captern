package app.capgo.ringops.ui.settings

import app.capgo.ringops.ui.components.MuteControls
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.capgo.ringops.AppState
import app.capgo.ringops.BuildConfig
import app.capgo.ringops.data.EncryptionAlgorithm
import app.capgo.ringops.data.RingOpsSettings
import app.capgo.ringops.data.RingOpsSounds
import app.capgo.ringops.ring.AlarmPlayer
import app.capgo.ringops.ui.components.SectionCard
import app.capgo.ringops.ui.components.SectionFooter
import app.capgo.ringops.ui.components.SectionHeader
import app.capgo.ringops.ui.components.SystemIntents
import app.capgo.ringops.ui.components.TabPage
import app.capgo.ringops.ui.components.alarmColor
import kotlinx.coroutines.delay

@Composable
fun SettingsScreen(state: AppState) {
    val context = LocalContext.current
    val settings by state.settings.collectAsStateWithLifecycle()
    val registration by state.registration.collectAsStateWithLifecycle()
    var serverDraft by rememberSaveable { mutableStateOf(settings.serverUrl) }
    var confirmRotate by remember { mutableStateOf(false) }
    val serverChanged = serverDraft.trim() != settings.serverUrl

    TabPage(title = "Settings") {
        item {
            SectionHeader("Automatic escalation")
            SectionCard {
                SwitchRow(
                    title = "Escalate unanswered notifications",
                    detail = "By default, an alarm rings after 1 minute unless you acknowledge. Senders can change the delay or request a call.",
                    checked = settings.autoUpgrade
                ) { enabled ->
                    state.updateSettings { it.copy(autoUpgrade = enabled) }
                    state.register()
                }
            }
            SectionFooter(when (registration) {
                AppState.Registration.Registered -> "Turning this off cancels pending upgrades on this phone. Direct alarms and calls still ring."
                AppState.Registration.Registering -> "Saving to the relay…"
                else -> "Setting not synced. Check your connection and register in Setup."
            })
        }
        item {
            SectionHeader("Mute alerts")
            SectionCard { MuteControls(state) }
            SectionFooter("Muted pages stay in Incidents without ringing or acknowledging. Open an incident to mute its group or caller.")
        }
        item {
            SectionHeader("Relay server")
            SectionCard {
                OutlinedTextField(
                    value = serverDraft,
                    onValueChange = { serverDraft = it },
                    placeholder = { Text(RingOpsSettings.DEFAULT_SERVER_URL) },
                    singleLine = true,
                    textStyle = MaterialTheme.typography.bodyLarge.copy(fontFamily = FontFamily.Monospace),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 12.dp)
                )
                if (serverChanged && serverDraft.isNotBlank()) {
                    TextButton(onClick = {
                        serverDraft = RingOpsSettings.canonicalServerUrl(serverDraft.trim())
                        state.setServerUrl(serverDraft)
                    }) { Text("Save and register") }
                }
                if (settings.serverUrl != RingOpsSettings.DEFAULT_SERVER_URL) {
                    TextButton(onClick = {
                        serverDraft = RingOpsSettings.DEFAULT_SERVER_URL
                        state.setServerUrl(RingOpsSettings.DEFAULT_SERVER_URL)
                    }) { Text("Use the hosted relay") }
                }
            }
            SectionFooter("Self-hosting guide: captern.app/self-host")
        }
        item {
            SectionHeader("Device")
            SectionCard {
                Column(Modifier.padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text("Device key", style = MaterialTheme.typography.bodyLarge)
                    SelectionContainer {
                        Text(
                            settings.deviceKey,
                            style = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace),
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
                HorizontalDivider()
                TextButton(onClick = { confirmRotate = true }, modifier = Modifier.padding(vertical = 4.dp)) {
                    Text("Rotate device key", color = alarmColor())
                }
            }
            SectionFooter("Rotating creates a new push URL. The old one stops working, so update your monitoring tools afterwards.")
        }
        item {
            SectionHeader("Sound")
            SectionCard {
                SoundPreview()
                HorizontalDivider()
                SwitchRow(
                    title = "Read pages aloud",
                    detail = "After you acknowledge a page on the lock screen, Captern reads it aloud.",
                    checked = settings.readAloudOnAcknowledge,
                    onChange = { on -> state.updateSettings { it.copy(readAloudOnAcknowledge = on) } }
                )
            }
            SectionFooter(
                "Pages play the sound your monitoring sends in the sound field. Alarm pages default to siren and call pages to ringtone_classic."
            )
        }
        item {
            SectionHeader("End-to-end encryption")
            SectionCard { EncryptionSettings(state, settings) }
            SectionFooter("When your monitoring encrypts the payload with this key, the relay only sees ciphertext.")
        }
        item {
            SectionHeader("About")
            SectionCard {
                LinkRow("Show setup again") { state.showOnboardingAgain() }
                HorizontalDivider()
                LinkRow("Privacy policy") { SystemIntents.openUrl(context, "https://captern.app/privacy") }
                HorizontalDivider()
                LinkRow("Source code on GitHub") { SystemIntents.openUrl(context, "https://github.com/Cap-go/captern") }
                HorizontalDivider()
                Row(Modifier.padding(vertical = 14.dp)) {
                    Text("Version", style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                    Text(
                        "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})",
                        style = MaterialTheme.typography.bodyLarge,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
    }

    if (confirmRotate) {
        AlertDialog(
            onDismissRequest = { confirmRotate = false },
            title = { Text("Rotate the device key?") },
            text = { Text("Your current push URL will stop working.") },
            confirmButton = {
                TextButton(onClick = {
                    confirmRotate = false
                    state.rotateDeviceKey()
                }) { Text("Rotate key", color = alarmColor()) }
            },
            dismissButton = { TextButton(onClick = { confirmRotate = false }) { Text("Cancel") } }
        )
    }
}

@Composable
private fun SoundPreview() {
    val context = LocalContext.current
    val player = remember { AlarmPlayer(context.applicationContext) }
    DisposableEffect(Unit) { onDispose { player.stop() } }
    var sound by rememberSaveable { mutableStateOf(RingOpsSounds.available.first()) }
    var playing by remember { mutableStateOf(false) }
    var menuOpen by remember { mutableStateOf(false) }
    LaunchedEffect(playing) {
        if (playing) {
            delay(6_000)
            player.stop()
            playing = false
        }
    }

    Row(Modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("Preview sound", style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
        Box {
            TextButton(onClick = { menuOpen = true }) { Text(RingOpsSounds.displayName(sound)) }
            DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                RingOpsSounds.available.forEach { name ->
                    DropdownMenuItem(
                        text = { Text("${RingOpsSounds.displayName(name)}  ·  $name") },
                        onClick = {
                            sound = name
                            menuOpen = false
                            player.stop()
                            playing = false
                        }
                    )
                }
            }
        }
        Spacer(Modifier.width(4.dp))
        TextButton(onClick = {
            if (playing) {
                player.stop()
                playing = false
            } else {
                player.start(sound, loop = false, vibrate = false)
                playing = true
            }
        }) { Text(if (playing) "Stop" else "Play") }
    }
}

@Composable
private fun EncryptionSettings(state: AppState, settings: RingOpsSettings) {
    var keyDraft by remember(settings.encryptionKey) { mutableStateOf(settings.encryptionKey) }
    SwitchRow(
        title = "Decrypt encrypted pages",
        detail = null,
        checked = settings.encryptionEnabled,
        onChange = { on -> state.updateSettings { it.copy(encryptionEnabled = on) } }
    )
    if (settings.encryptionEnabled) {
        HorizontalDivider()
        Row(Modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Algorithm", style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
            EncryptionAlgorithm.entries.forEach { alg ->
                TextButton(
                    onClick = { state.updateSettings { it.copy(encryptionAlgorithm = alg) } },
                    enabled = settings.encryptionAlgorithm != alg
                ) { Text(alg.displayName) }
            }
        }
        HorizontalDivider()
        OutlinedTextField(
            value = keyDraft,
            onValueChange = { value ->
                keyDraft = value
                state.updateSettings { it.copy(encryptionKey = value) }
            },
            label = { Text("Key") },
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, autoCorrectEnabled = false),
            modifier = Modifier
                .fillMaxWidth()
                .padding(vertical = 12.dp)
        )
    }
}

@Composable
private fun SwitchRow(title: String, detail: String?, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onChange(!checked) }
            .padding(vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            detail?.let {
                Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        Spacer(Modifier.width(12.dp))
        Switch(checked = checked, onCheckedChange = onChange)
    }
}

@Composable
private fun LinkRow(title: String, onClick: () -> Unit) {
    Text(
        title,
        style = MaterialTheme.typography.bodyLarge,
        color = MaterialTheme.colorScheme.primary,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(vertical = 14.dp)
    )
}
