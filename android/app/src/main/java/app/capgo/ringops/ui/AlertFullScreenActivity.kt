package app.capgo.ringops.ui

import android.app.KeyguardManager
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.Alarm
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Snooze
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.app.NotificationManagerCompat
import app.capgo.ringops.RingOpsApplication
import app.capgo.ringops.data.AlertMode
import app.capgo.ringops.receiver.AlertActionReceiver
import app.capgo.ringops.service.AlarmRingingService
import app.capgo.ringops.tts.IncidentSpeaker
import app.capgo.ringops.ui.theme.EmeraldOk
import app.capgo.ringops.ui.theme.RingOpsTheme
import kotlinx.coroutines.launch

class AlertFullScreenActivity : ComponentActivity() {
    private lateinit var speaker: IncidentSpeaker

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        configureLockScreenWindow()
        speaker = IncidentSpeaker(this)

        val incidentId = intent.getStringExtra(AlarmRingingService.EXTRA_INCIDENT_ID).orEmpty()
        val title = intent.getStringExtra(AlarmRingingService.EXTRA_TITLE) ?: "RingOps Alarm"
        val subtitle = intent.getStringExtra(AlarmRingingService.EXTRA_SUBTITLE)
        val body = intent.getStringExtra(AlarmRingingService.EXTRA_BODY).orEmpty()
        val sound = intent.getStringExtra(AlarmRingingService.EXTRA_SOUND) ?: "siren"
        val ackUrl = intent.getStringExtra(AlarmRingingService.EXTRA_ACK_URL)
        val snoozeSeconds = intent.getIntExtra(AlarmRingingService.EXTRA_SNOOZE_SECONDS, 300)
        val ttsExtra = intent.getStringExtra(AlarmRingingService.EXTRA_TTS)
        val spokenSummary = if (!ttsExtra.isNullOrBlank() && ttsExtra != "1") {
            ttsExtra
        } else {
            listOfNotNull(title, subtitle, body.takeIf { it.isNotBlank() }).joinToString(". ")
        }

        setContent {
            RingOpsTheme {
                AlarmFullScreenCard(
                    title = title,
                    subtitle = subtitle,
                    body = body,
                    snoozeMinutes = (snoozeSeconds / 60).coerceAtLeast(1),
                    onAcknowledge = {
                        AlarmRingingService.stop(this)
                        NotificationManagerCompat.from(this).cancel(AlarmRingingService.NOTIFICATION_ID)
                        val app = applicationContext as RingOpsApplication
                        if (incidentId.isNotBlank()) {
                            app.repository.acknowledgeAlert(incidentId)
                            val settings = app.repository.getSettings()
                            app.applicationScope.launch {
                                app.apiClient.acknowledgeIncident(
                                    incidentId = incidentId,
                                    ackUrl = ackUrl,
                                    serverUrl = settings.serverUrl,
                                    deviceKey = settings.deviceKey
                                )
                            }
                            if (ttsExtra != null || settings.autoSpeakOnAnswer) {
                                speaker.speak(spokenSummary)
                            }
                        }
                        finish()
                    },
                    onSnooze = {
                        AlarmRingingService.stop(this)
                        NotificationManagerCompat.from(this).cancel(AlarmRingingService.NOTIFICATION_ID)
                        AlertActionReceiver.scheduleSnooze(
                            context = this,
                            incidentId = incidentId,
                            title = title,
                            body = body,
                            mode = AlertMode.ALARM.wireValue,
                            sound = sound,
                            caller = null,
                            ackUrl = ackUrl,
                            delaySeconds = snoozeSeconds
                        )
                        finish()
                    },
                    onSpeak = {
                        speaker.speak(spokenSummary)
                    }
                )
            }
        }
    }

    private fun configureLockScreenWindow() {
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
            getSystemService(KeyguardManager::class.java)?.requestDismissKeyguard(this, null)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            )
        }
    }

    override fun onDestroy() {
        speaker.shutdown()
        super.onDestroy()
    }
}

@Composable
private fun AlarmFullScreenCard(
    title: String,
    subtitle: String?,
    body: String,
    snoozeMinutes: Int,
    onAcknowledge: () -> Unit,
    onSnooze: () -> Unit,
    onSpeak: () -> Unit
) {
    val transition = rememberInfiniteTransition(label = "alarm_pulse")
    val pulse by transition.animateFloat(
        initialValue = 0.92f,
        targetValue = 1.24f,
        animationSpec = infiniteRepeatable(tween(1100), RepeatMode.Reverse),
        label = "pulse_scale"
    )

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    listOf(Color(0xFF450A0A), Color(0xFF0B1020))
                )
            )
            .padding(24.dp)
    ) {
        Column(
            modifier = Modifier.fillMaxSize(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            Spacer(modifier = Modifier.height(24.dp))

            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Box(contentAlignment = Alignment.Center) {
                    Box(
                        modifier = Modifier
                            .size(150.dp)
                            .scale(pulse)
                            .border(3.dp, Color(0x66EF4444), CircleShape)
                    )
                    Surface(
                        modifier = Modifier.size(108.dp),
                        shape = CircleShape,
                        color = Color(0xFFEF4444).copy(alpha = 0.25f)
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(
                                imageVector = Icons.Filled.Alarm,
                                contentDescription = "On-Call Alarm",
                                tint = Color.White,
                                modifier = Modifier.size(52.dp)
                            )
                        }
                    }
                }

                Spacer(modifier = Modifier.height(20.dp))

                Surface(
                    color = Color(0xFFEF4444),
                    shape = RoundedCornerShape(999.dp)
                ) {
                    Text(
                        text = "ON-CALL ALARM",
                        color = Color.White,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Black,
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 6.dp)
                    )
                }

                Spacer(modifier = Modifier.height(16.dp))

                Text(
                    text = title,
                    color = Color.White,
                    fontSize = 28.sp,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center
                )
                if (!subtitle.isNullOrBlank()) {
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = subtitle,
                        color = Color(0xFFFCA5A5),
                        fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                        textAlign = TextAlign.Center
                    )
                }
                if (body.isNotBlank()) {
                    Spacer(modifier = Modifier.height(12.dp))
                    Text(
                        text = body,
                        color = Color(0xFFE2E8F0),
                        fontSize = 16.sp,
                        textAlign = TextAlign.Center
                    )
                }
            }

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Button(
                    onClick = onAcknowledge,
                    colors = ButtonDefaults.buttonColors(containerColor = EmeraldOk),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(56.dp),
                    shape = RoundedCornerShape(14.dp)
                ) {
                    Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = Color.White)
                    Spacer(modifier = Modifier.size(8.dp))
                    Text("Acknowledge & Silence", fontSize = 17.sp, fontWeight = FontWeight.Bold, color = Color.White)
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    OutlinedButton(
                        onClick = onSnooze,
                        modifier = Modifier
                            .weight(1f)
                            .height(48.dp),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Icon(Icons.Filled.Snooze, contentDescription = null, tint = Color(0xFFF59E0B))
                        Spacer(modifier = Modifier.size(6.dp))
                        Text("Snooze ${snoozeMinutes}m", color = Color(0xFFF59E0B))
                    }

                    OutlinedButton(
                        onClick = onSpeak,
                        modifier = Modifier
                            .weight(1f)
                            .height(48.dp),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Icon(Icons.AutoMirrored.Filled.VolumeUp, contentDescription = null, tint = Color.White)
                        Spacer(modifier = Modifier.size(6.dp))
                        Text("Speak", color = Color.White)
                    }
                }
            }
        }
    }
}
