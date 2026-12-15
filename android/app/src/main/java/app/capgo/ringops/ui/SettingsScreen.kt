package app.capgo.ringops.ui

import android.widget.Toast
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.capgo.ringops.RingOpsApplication
import app.capgo.ringops.data.EncryptionAlgorithm
import app.capgo.ringops.data.RingOpsSettings
import app.capgo.ringops.data.RingOpsSounds
import app.capgo.ringops.service.SelfHostedStreamService
import app.capgo.ringops.ui.theme.ObsidianSurface
import app.capgo.ringops.ui.theme.SlateTextMuted
import kotlinx.coroutines.launch

@Composable
fun SettingsScreen(
    app: RingOpsApplication,
    settings: RingOpsSettings
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var serverUrlInput by remember(settings.serverUrl) { mutableStateOf(settings.serverUrl) }
    var encryptionKeyInput by remember(settings.encryptionKey) { mutableStateOf(settings.encryptionKey) }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = ObsidianSurface),
                shape = RoundedCornerShape(14.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text("Push Relay Server", fontWeight = FontWeight.Bold, color = Color.White)
                    Spacer(modifier = Modifier.height(8.dp))
                    OutlinedTextField(
                        value = serverUrlInput,
                        onValueChange = { serverUrlInput = it },
                        label = { Text("Relay URL") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Spacer(modifier = Modifier.height(10.dp))
                    Button(
                        onClick = {
                            val updated = app.repository.updateSettings {
                                it.copy(serverUrl = serverUrlInput.trim())
                            }
                            scope.launch {
                                val token = updated.fcmToken.ifBlank { "sse-stream" }
                                app.apiClient.registerDevice(updated.serverUrl, updated.deviceKey, token)
                            }
                            Toast.makeText(context, "Server URL saved", Toast.LENGTH_SHORT).show()
                        },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("Save & Re-Register")
                    }
                }
            }
        }

        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = ObsidianSurface),
                shape = RoundedCornerShape(14.dp)
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(16.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            "Self-Hosted SSE Stream",
                            fontWeight = FontWeight.Bold,
                            color = Color.White
                        )
                        Text(
                            "Maintain persistent /stream/:device_key listener without Google Play Services",
                            fontSize = 12.sp,
                            color = SlateTextMuted
                        )
                    }
                    Switch(
                        checked = settings.selfHostedStreamEnabled,
                        onCheckedChange = { enabled ->
                            app.repository.updateSettings { it.copy(selfHostedStreamEnabled = enabled) }
                            if (enabled) {
                                SelfHostedStreamService.start(context)
                            } else {
                                SelfHostedStreamService.stop(context)
                            }
                        }
                    )
                }
            }
        }

        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = ObsidianSurface),
                shape = RoundedCornerShape(14.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("Speak Incident on Answer (TTS)", fontWeight = FontWeight.Bold, color = Color.White)
                            Text("Read incident details aloud via Text-to-Speech", fontSize = 12.sp, color = SlateTextMuted)
                        }
                        Switch(
                            checked = settings.autoSpeakOnAnswer,
                            onCheckedChange = { enabled ->
                                app.repository.updateSettings { it.copy(autoSpeakOnAnswer = enabled) }
                            }
                        )
                    }
                    Spacer(modifier = Modifier.height(10.dp))
                    Text("Default Sound", fontWeight = FontWeight.SemiBold, color = Color.White, fontSize = 13.sp)
                    Spacer(modifier = Modifier.height(6.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        RingOpsSounds.availableSounds.take(3).forEach { s ->
                            FilterChip(
                                selected = settings.defaultSound == s,
                                onClick = { app.repository.updateSettings { it.copy(defaultSound = s) } },
                                label = { Text(s) }
                            )
                        }
                    }
                }
            }
        }

        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = ObsidianSurface),
                shape = RoundedCornerShape(14.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text("Decrypt Ciphertext Payloads", fontWeight = FontWeight.Bold, color = Color.White)
                            Text("AES-CBC / AES-GCM Bark-compatible decryption", fontSize = 12.sp, color = SlateTextMuted)
                        }
                        Switch(
                            checked = settings.encryptionEnabled,
                            onCheckedChange = { enabled ->
                                app.repository.updateSettings { it.copy(encryptionEnabled = enabled) }
                            }
                        )
                    }
                    if (settings.encryptionEnabled) {
                        Spacer(modifier = Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            EncryptionAlgorithm.entries.forEach { alg ->
                                FilterChip(
                                    selected = settings.encryptionAlgorithm == alg,
                                    onClick = {
                                        app.repository.updateSettings { it.copy(encryptionAlgorithm = alg) }
                                    },
                                    label = { Text(alg.displayName) }
                                )
                            }
                        }
                        Spacer(modifier = Modifier.height(8.dp))
                        OutlinedTextField(
                            value = encryptionKeyInput,
                            onValueChange = {
                                encryptionKeyInput = it
                                app.repository.updateSettings { s -> s.copy(encryptionKey = it) }
                            },
                            label = { Text("AES Key / Passphrase") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )
                    }
                }
            }
        }
    }
}
