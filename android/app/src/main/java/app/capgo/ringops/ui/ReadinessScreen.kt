package app.capgo.ringops.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import app.capgo.ringops.R
import app.capgo.ringops.RingOpsApplication
import app.capgo.ringops.data.RingOpsSettings
import app.capgo.ringops.data.RingOpsSounds
import app.capgo.ringops.ui.theme.AmberWarning
import app.capgo.ringops.ui.theme.EmeraldOk
import app.capgo.ringops.ui.theme.ObsidianSurface
import app.capgo.ringops.ui.theme.SlateTextMuted
import kotlinx.coroutines.launch

@Composable
fun ReadinessScreen(
    app: RingOpsApplication,
    settings: RingOpsSettings
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var refreshTick by remember { mutableIntStateOf(0) }
    var serverStatus by remember { mutableStateOf("Tap Ping to verify server connection") }
    var playingSound by remember { mutableStateOf<String?>(null) }
    var player by remember { mutableStateOf<MediaPlayer?>(null) }

    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        refreshTick++
    }

    DisposableEffect(Unit) {
        onDispose {
            player?.runCatching {
                if (isPlaying) stop()
                release()
            }
            player = null
        }
    }

    val notifPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) {
        refreshTick++
    }

    val nm = context.getSystemService(NotificationManager::class.java)
    val pm = context.getSystemService(PowerManager::class.java)

    val hasPostNotifications = remember(refreshTick) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            true
        } else {
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
        }
    }

    val hasFullScreenIntent = remember(refreshTick) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            nm?.canUseFullScreenIntent() ?: true
        } else {
            true
        }
    }

    val hasDndAccess = remember(refreshTick) {
        nm?.isNotificationPolicyAccessGranted ?: false
    }

    val ignoringBattery = remember(refreshTick) {
        pm?.isIgnoringBatteryOptimizations(context.packageName) ?: false
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            DiagnosticCheckCard(
                title = "Post Notifications (Android 13+)",
                description = if (hasPostNotifications) {
                    "Granted — alerts can be posted"
                } else {
                    "Required to display alerts and full-screen notifications"
                },
                isReady = hasPostNotifications,
                actionLabel = "Grant",
                onAction = {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                    }
                }
            )
        }

        item {
            DiagnosticCheckCard(
                title = "Full-Screen Intent (Lock Screen)",
                description = if (hasFullScreenIntent) {
                    "Enabled — incoming calls & alarms wake the lock screen"
                } else {
                    "Enable Full Screen Intents on Android 14+ so alarms appear over lock screen"
                },
                isReady = hasFullScreenIntent,
                actionLabel = "Open Settings",
                onAction = {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                        val intent = Intent(
                            Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                            Uri.parse("package:${context.packageName}")
                        )
                        context.startActivity(intent)
                    }
                }
            )
        }

        item {
            DiagnosticCheckCard(
                title = "Do Not Disturb Bypass",
                description = if (hasDndAccess) {
                    "Granted — alarm/call channels bypass DND"
                } else {
                    "Grant Notification Policy Access so on-call sirens bypass DND"
                },
                isReady = hasDndAccess,
                actionLabel = "Configure",
                onAction = {
                    context.startActivity(Intent(Settings.ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS))
                }
            )
        }

        item {
            DiagnosticCheckCard(
                title = "Battery Optimization Exemption",
                description = if (ignoringBattery) {
                    "Unrestricted — background alarm service & SSE won't be killed"
                } else {
                    "Disable battery optimizations for reliable instant wakeups"
                },
                isReady = ignoringBattery,
                actionLabel = "Exempt",
                onAction = { openBatteryExemptionSettings(context) }
            )
        }

        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = ObsidianSurface),
                shape = RoundedCornerShape(14.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Text("Push Transport & Relay", fontWeight = FontWeight.Bold, color = Color.White)
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = if (settings.fcmToken.isNotBlank()) {
                            "FCM Token: ${settings.fcmToken.take(20)}..."
                        } else {
                            "FCM Token: Not registered (use Self-Hosted SSE in Settings for de-Googled)"
                        },
                        fontSize = 12.sp,
                        color = SlateTextMuted
                    )
                    Text(
                        text = "SSE Stream: ${if (settings.selfHostedStreamEnabled) "Active" else "Off"}",
                        fontSize = 12.sp,
                        color = SlateTextMuted
                    )
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(serverStatus, fontSize = 12.sp, color = Color(0xFFCBD5E1))
                    Spacer(modifier = Modifier.height(10.dp))
                    Button(
                        onClick = {
                            scope.launch {
                                val pingOk = app.apiClient.pingServer(settings.serverUrl)
                                val token = settings.fcmToken.ifBlank { "sse-stream" }
                                val regOk = if (pingOk) {
                                    app.apiClient.registerDevice(settings.serverUrl, settings.deviceKey, token)
                                } else {
                                    false
                                }
                                serverStatus = when {
                                    pingOk && regOk -> "Server reachable & device registered"
                                    pingOk -> "Server reachable (device registration pending)"
                                    else -> "Server unreachable (${settings.serverUrl})"
                                }
                            }
                        },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("Ping & Register Device")
                    }
                }
            }
        }

        item {
            Text(
                text = "Alarm Audio Channel Tester",
                fontWeight = FontWeight.Bold,
                fontSize = 16.sp,
                color = Color.White,
                modifier = Modifier.padding(top = 4.dp)
            )
        }

        items(RingOpsSounds.availableSounds) { soundName ->
            Card(
                colors = CardDefaults.cardColors(containerColor = ObsidianSurface),
                shape = RoundedCornerShape(12.dp)
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = "$soundName.wav",
                        fontFamily = FontFamily.Monospace,
                        color = Color.White
                    )
                    IconButton(
                        onClick = {
                            player?.runCatching {
                                if (isPlaying) stop()
                                release()
                            }
                            player = null
                            if (playingSound == soundName) {
                                playingSound = null
                            } else {
                                val resId = rawResFor(soundName)
                                val attrs = AudioAttributes.Builder()
                                    .setUsage(AudioAttributes.USAGE_ALARM)
                                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                    .build()
                                val mp = MediaPlayer().apply {
                                    setAudioAttributes(attrs)
                                    setDataSource(
                                        context,
                                        Uri.parse("android.resource://${context.packageName}/$resId")
                                    )
                                    setOnCompletionListener {
                                        playingSound = null
                                        it.release()
                                    }
                                    prepare()
                                    start()
                                }
                                player = mp
                                playingSound = soundName
                            }
                        }
                    ) {
                        Icon(
                            imageVector = if (playingSound == soundName) Icons.Filled.Stop else Icons.Filled.PlayArrow,
                            contentDescription = "Preview sound",
                            tint = Color.White
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun DiagnosticCheckCard(
    title: String,
    description: String,
    isReady: Boolean,
    actionLabel: String,
    onAction: () -> Unit
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = ObsidianSurface),
        shape = RoundedCornerShape(14.dp)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                modifier = Modifier.weight(1f),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Icon(
                    imageVector = if (isReady) Icons.Filled.CheckCircle else Icons.Filled.Warning,
                    contentDescription = null,
                    tint = if (isReady) EmeraldOk else AmberWarning
                )
                Spacer(modifier = Modifier.padding(6.dp))
                Column {
                    Text(title, fontWeight = FontWeight.Bold, color = Color.White, fontSize = 15.sp)
                    Spacer(modifier = Modifier.height(2.dp))
                    Text(description, color = SlateTextMuted, fontSize = 12.sp)
                }
            }
            if (!isReady) {
                OutlinedButton(onClick = onAction) {
                    Text(actionLabel)
                }
            }
        }
    }
}

@SuppressLint("BatteryLife")
private fun openBatteryExemptionSettings(context: Context) {
    val intent = Intent(
        Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
        Uri.parse("package:${context.packageName}")
    )
    runCatching { context.startActivity(intent) }
        .onFailure {
            context.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
}

private fun rawResFor(name: String): Int =
    when (name) {
        "alarm_urgent" -> R.raw.alarm_urgent
        "ringtone_classic" -> R.raw.ringtone_classic
        "ringtone_modern" -> R.raw.ringtone_modern
        "pager_beep" -> R.raw.pager_beep
        "chime" -> R.raw.chime
        else -> R.raw.siren
    }
