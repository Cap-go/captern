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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.CallEnd
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButtonDefaults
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
import app.capgo.ringops.ui.theme.AmberWarning
import app.capgo.ringops.ui.theme.CrimsonPrimary
import app.capgo.ringops.ui.theme.EmeraldOk
import app.capgo.ringops.ui.theme.RingOpsTheme
import kotlinx.coroutines.launch

class IncomingCallActivity : ComponentActivity() {
    private lateinit var speaker: IncidentSpeaker

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        configureLockScreenWindow()
        speaker = IncidentSpeaker(this)

        val incidentId = intent.getStringExtra(AlarmRingingService.EXTRA_INCIDENT_ID).orEmpty()
        val caller = intent.getStringExtra(AlarmRingingService.EXTRA_CALLER) ?: "On-Call Escalation"
        val title = intent.getStringExtra(AlarmRingingService.EXTRA_TITLE) ?: "Urgent Incident"
        val body = intent.getStringExtra(AlarmRingingService.EXTRA_BODY).orEmpty()
        val sound = intent.getStringExtra(AlarmRingingService.EXTRA_SOUND) ?: "ringtone_classic"
        val ackUrl = intent.getStringExtra(AlarmRingingService.EXTRA_ACK_URL)
        val snoozeSeconds = intent.getIntExtra(AlarmRingingService.EXTRA_SNOOZE_SECONDS, 300)
        val ttsExtra = intent.getStringExtra(AlarmRingingService.EXTRA_TTS)
        val spokenSummary = if (!ttsExtra.isNullOrBlank() && ttsExtra != "1") {
            ttsExtra
        } else {
            listOfNotNull(caller, title, body.takeIf { it.isNotBlank() }).joinToString(". ")
        }

        setContent {
            RingOpsTheme {
                IncomingCallCard(
                    caller = caller,
                    title = title,
                    body = body,
                    onAnswer = {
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
                    onDecline = {
                        AlarmRingingService.stop(this)
                        NotificationManagerCompat.from(this).cancel(AlarmRingingService.NOTIFICATION_ID)
                        AlertActionReceiver.scheduleSnooze(
                            context = this,
                            incidentId = incidentId,
                            title = title,
                            body = body,
                            mode = AlertMode.CALL.wireValue,
                            sound = sound,
                            caller = caller,
                            ackUrl = ackUrl,
                            delaySeconds = snoozeSeconds
                        )
                        finish()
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
private fun IncomingCallCard(
    caller: String,
    title: String,
    body: String,
    onAnswer: () -> Unit,
    onDecline: () -> Unit
) {
    val transition = rememberInfiniteTransition(label = "call_pulse")
    val pulse by transition.animateFloat(
        initialValue = 0.9f,
        targetValue = 1.28f,
        animationSpec = infiniteRepeatable(tween(1300), RepeatMode.Reverse),
        label = "call_scale"
    )

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.verticalGradient(
                    listOf(Color(0xFF0F172A), Color(0xFF050811))
                )
            )
            .padding(24.dp)
    ) {
        Column(
            modifier = Modifier.fillMaxSize(),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = "INCOMING ON-CALL PAGE",
                color = AmberWarning,
                fontSize = 12.sp,
                fontWeight = FontWeight.ExtraBold,
                letterSpacing = 2.sp,
                modifier = Modifier.padding(top = 32.dp)
            )

            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Box(contentAlignment = Alignment.Center) {
                    Box(
                        modifier = Modifier
                            .size(160.dp)
                            .scale(pulse)
                            .border(3.dp, AmberWarning.copy(alpha = 0.45f), CircleShape)
                    )
                    Surface(
                        modifier = Modifier.size(116.dp),
                        shape = CircleShape,
                        color = CrimsonPrimary.copy(alpha = 0.28f)
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(
                                imageVector = Icons.Filled.Call,
                                contentDescription = "Incoming On-Call",
                                tint = Color.White,
                                modifier = Modifier.size(48.dp)
                            )
                        }
                    }
                }

                Spacer(modifier = Modifier.height(24.dp))

                Text(
                    text = caller,
                    color = Color.White,
                    fontSize = 30.sp,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center
                )
                Spacer(modifier = Modifier.height(8.dp))
                Text(
                    text = title,
                    color = AmberWarning,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.SemiBold,
                    textAlign = TextAlign.Center
                )
                if (body.isNotBlank()) {
                    Spacer(modifier = Modifier.height(10.dp))
                    Text(
                        text = body,
                        color = Color(0xFFCBD5E1),
                        fontSize = 15.sp,
                        textAlign = TextAlign.Center,
                        modifier = Modifier.padding(horizontal = 16.dp)
                    )
                }
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 36.dp),
                horizontalArrangement = Arrangement.SpaceEvenly
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    FilledIconButton(
                        onClick = onDecline,
                        modifier = Modifier.size(72.dp),
                        colors = IconButtonDefaults.filledIconButtonColors(containerColor = CrimsonPrimary)
                    ) {
                        Icon(
                            imageVector = Icons.Filled.CallEnd,
                            contentDescription = "Decline and Snooze",
                            tint = Color.White,
                            modifier = Modifier.size(32.dp)
                        )
                    }
                    Spacer(modifier = Modifier.height(8.dp))
                    Text("Decline / Snooze", color = Color(0xFFCBD5E1), fontSize = 12.sp)
                }

                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    FilledIconButton(
                        onClick = onAnswer,
                        modifier = Modifier.size(72.dp),
                        colors = IconButtonDefaults.filledIconButtonColors(containerColor = EmeraldOk)
                    ) {
                        Icon(
                            imageVector = Icons.Filled.Call,
                            contentDescription = "Answer and Acknowledge",
                            tint = Color.White,
                            modifier = Modifier.size(32.dp)
                        )
                    }
                    Spacer(modifier = Modifier.height(8.dp))
                    Text("Answer & Ack", color = Color(0xFFCBD5E1), fontSize = 12.sp)
                }
            }
        }
    }
}
