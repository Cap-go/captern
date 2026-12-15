package app.capgo.ringops.receiver

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationManagerCompat
import app.capgo.ringops.RingOpsApplication
import app.capgo.ringops.data.AlertLevel
import app.capgo.ringops.data.AlertMode
import app.capgo.ringops.data.RingOpsAlert
import app.capgo.ringops.notifications.AlertDispatcher
import app.capgo.ringops.service.AlarmRingingService
import kotlinx.coroutines.launch

class AlertActionReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as RingOpsApplication
        val incidentId = intent.getStringExtra(EXTRA_INCIDENT_ID).orEmpty()

        when (intent.action) {
            ACTION_ACK -> {
                AlarmRingingService.stop(context)
                NotificationManagerCompat.from(context).cancel(AlarmRingingService.NOTIFICATION_ID)
                if (incidentId.isNotBlank()) {
                    NotificationManagerCompat.from(context).cancel(incidentId.hashCode())
                    app.repository.acknowledgeAlert(incidentId)
                    val settings = app.repository.getSettings()
                    val ackUrl = intent.getStringExtra(EXTRA_ACK_URL)
                    val pendingResult = goAsync()
                    app.applicationScope.launch {
                        try {
                            app.apiClient.acknowledgeIncident(
                                incidentId = incidentId,
                                ackUrl = ackUrl,
                                serverUrl = settings.serverUrl,
                                deviceKey = settings.deviceKey
                            )
                        } finally {
                            pendingResult.finish()
                        }
                    }
                }
            }

            ACTION_SNOOZE -> {
                AlarmRingingService.stop(context)
                NotificationManagerCompat.from(context).cancel(AlarmRingingService.NOTIFICATION_ID)
                val snoozeSec = intent.getIntExtra(EXTRA_SNOOZE_SECONDS, 300).coerceAtLeast(30)
                scheduleSnooze(
                    context = context,
                    incidentId = incidentId,
                    title = intent.getStringExtra(EXTRA_TITLE) ?: "Snoozed Alert",
                    body = intent.getStringExtra(EXTRA_BODY).orEmpty(),
                    mode = intent.getStringExtra(EXTRA_MODE) ?: AlertMode.ALARM.wireValue,
                    sound = intent.getStringExtra(EXTRA_SOUND) ?: "siren",
                    caller = intent.getStringExtra(EXTRA_CALLER),
                    ackUrl = intent.getStringExtra(EXTRA_ACK_URL),
                    delaySeconds = snoozeSec
                )
            }

            ACTION_FIRE_SNOOZE -> {
                val alert = RingOpsAlert(
                    id = "snooze-$incidentId-${System.currentTimeMillis()}",
                    incidentId = incidentId,
                    title = intent.getStringExtra(EXTRA_TITLE) ?: "Snoozed On-Call Alert",
                    body = intent.getStringExtra(EXTRA_BODY).orEmpty(),
                    mode = AlertMode.fromWire(intent.getStringExtra(EXTRA_MODE)) ?: AlertMode.ALARM,
                    level = AlertLevel.CRITICAL,
                    sound = intent.getStringExtra(EXTRA_SOUND) ?: "siren",
                    caller = intent.getStringExtra(EXTRA_CALLER),
                    ackUrl = intent.getStringExtra(EXTRA_ACK_URL)
                )
                AlertDispatcher.dispatchAlert(context, alert)
            }
        }
    }

    companion object {
        const val ACTION_ACK = "app.capgo.ringops.action.ACK"
        const val ACTION_SNOOZE = "app.capgo.ringops.action.SNOOZE"
        const val ACTION_FIRE_SNOOZE = "app.capgo.ringops.action.FIRE_SNOOZE"

        const val EXTRA_INCIDENT_ID = "incident_id"
        const val EXTRA_TITLE = "title"
        const val EXTRA_BODY = "body"
        const val EXTRA_MODE = "mode"
        const val EXTRA_SOUND = "sound"
        const val EXTRA_CALLER = "caller"
        const val EXTRA_ACK_URL = "ack_url"
        const val EXTRA_SNOOZE_SECONDS = "snooze_seconds"
        const val EXTRA_TTS_TEXT = "tts_text"

        fun scheduleSnooze(
            context: Context,
            incidentId: String,
            title: String,
            body: String,
            mode: String,
            sound: String,
            caller: String?,
            ackUrl: String?,
            delaySeconds: Int
        ) {
            val alarmManager = context.getSystemService(AlarmManager::class.java) ?: return
            val fireIntent = Intent(context, AlertActionReceiver::class.java).apply {
                action = ACTION_FIRE_SNOOZE
                putExtra(EXTRA_INCIDENT_ID, incidentId)
                putExtra(EXTRA_TITLE, title)
                putExtra(EXTRA_BODY, body)
                putExtra(EXTRA_MODE, mode)
                putExtra(EXTRA_SOUND, sound)
                putExtra(EXTRA_CALLER, caller)
                putExtra(EXTRA_ACK_URL, ackUrl)
            }
            val pending = PendingIntent.getBroadcast(
                context,
                ("snooze_$incidentId").hashCode(),
                fireIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val triggerAt = System.currentTimeMillis() + delaySeconds.coerceAtLeast(30) * 1000L
            val canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarmManager.canScheduleExactAlarms()
            if (canExact) {
                alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pending)
            } else {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pending)
            }
        }
    }
}
