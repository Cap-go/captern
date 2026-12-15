package app.capgo.ringops.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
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
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.capgo.ringops.RingOpsApplication
import app.capgo.ringops.data.AlertMode
import app.capgo.ringops.data.BarkPayloadParser
import app.capgo.ringops.data.RingOpsSettings
import app.capgo.ringops.data.RingOpsSounds
import app.capgo.ringops.ui.theme.ObsidianSurface
import app.capgo.ringops.ui.theme.SlateTextMuted

@Composable
fun EndpointsScreen(
    app: RingOpsApplication,
    settings: RingOpsSettings
) {
    val context = LocalContext.current
    var mode by remember { mutableStateOf(AlertMode.ALARM) }
    var sound by remember { mutableStateOf("siren") }

    val v1Url = remember(settings.serverUrl, settings.deviceKey, mode, sound) {
        BarkPayloadParser.buildBarkV1Url(
            serverUrl = settings.serverUrl,
            deviceKey = settings.deviceKey,
            title = "DB Primary Down",
            body = "Connection timeout on 5432",
            mode = mode,
            sound = sound
        )
    }

    val curlSnippet = remember(settings.serverUrl, settings.deviceKey, mode, sound) {
        BarkPayloadParser.buildCurlSnippet(
            serverUrl = settings.serverUrl,
            deviceKey = settings.deviceKey,
            mode = mode,
            sound = sound
        )
    }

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
                    Text("Device Push Key", fontWeight = FontWeight.Bold, color = Color.White)
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = settings.deviceKey,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 15.sp,
                        color = Color(0xFFF8FAFC)
                    )
                    Spacer(modifier = Modifier.height(4.dp))
                    Text("Relay: ${settings.serverUrl}", color = SlateTextMuted, fontSize = 12.sp)
                    Spacer(modifier = Modifier.height(10.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Button(
                            onClick = { copyText(context, "Device Key", settings.deviceKey) },
                            modifier = Modifier.weight(1f)
                        ) {
                            Text("Copy Key")
                        }
                        OutlinedButton(
                            onClick = { app.repository.regenerateDeviceKey() },
                            modifier = Modifier.weight(1f)
                        ) {
                            Text("Rotate Key")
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
                    Text("Payload Mode & Sound", fontWeight = FontWeight.Bold, color = Color.White)
                    Spacer(modifier = Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        AlertMode.entries.forEach { entry ->
                            FilterChip(
                                selected = mode == entry,
                                onClick = { mode = entry },
                                label = { Text(entry.displayName) }
                            )
                        }
                    }
                    Spacer(modifier = Modifier.height(6.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        RingOpsSounds.availableSounds.take(3).forEach { s ->
                            FilterChip(selected = sound == s, onClick = { sound = s }, label = { Text(s) })
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        RingOpsSounds.availableSounds.drop(3).forEach { s ->
                            FilterChip(selected = sound == s, onClick = { sound = s }, label = { Text(s) })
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
                    Text("Bark v1 Quick URL", fontWeight = FontWeight.Bold, color = Color.White)
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = v1Url,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 12.sp,
                        color = Color(0xFFCBD5E1)
                    )
                    Spacer(modifier = Modifier.height(10.dp))
                    Button(
                        onClick = { copyText(context, "Bark URL", v1Url) },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("Copy Bark v1 URL")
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
                    Text("Bark v2 + RingOps cURL", fontWeight = FontWeight.Bold, color = Color.White)
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = curlSnippet,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 11.sp,
                        color = Color(0xFFCBD5E1)
                    )
                    Spacer(modifier = Modifier.height(10.dp))
                    Button(
                        onClick = { copyText(context, "cURL", curlSnippet) },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("Copy cURL Command")
                    }
                }
            }
        }
    }
}

private fun copyText(context: Context, label: String, text: String) {
    val cm = context.getSystemService(ClipboardManager::class.java)
    cm?.setPrimaryClip(ClipData.newPlainText(label, text))
    Toast.makeText(context, "$label copied", Toast.LENGTH_SHORT).show()
}
