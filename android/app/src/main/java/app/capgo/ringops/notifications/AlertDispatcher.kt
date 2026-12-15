package app.capgo.ringops.notifications

import android.Manifest
import android.app.PendingIntent
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import app.capgo.ringops.R
import app.capgo.ringops.RingOpsApplication
import app.capgo.ringops.data.AlertLevel
import app.capgo.ringops.data.AlertMode
import app.capgo.ringops.data.BarkPayloadParser
import app.capgo.ringops.data.RingOpsAlert
import app.capgo.ringops.receiver.AlertActionReceiver
import app.capgo.ringops.service.AlarmRingingService
import app.capgo.ringops.ui.MainActivity

object AlertDispatcher {

    fun handleIncomingMap(context: Context, rawMap: Map<String, String>) {
        val app = context.applicationContext as RingOpsApplication
        val repo = app.repository
        val settings = repo.getSettings()

        if (BarkPayloadParser.isTruthy(rawMap["delete"])) {
            val targetId = rawMap["incident_id"]?.takeIf { it.isNotBlank() }
                ?: rawMap["id"]?.takeIf { it.isNotBlank() }
                ?: return
            repo.deleteAlert(targetId)
            NotificationManagerCompat.from(context).cancel(targetId.hashCode())
            AlarmRingingService.stopIfMatching(context, targetId)
            return
        }

        val alert = BarkPayloadParser.parseMap(
            rawMap = rawMap,
            decryptionKey = if (settings.encryptionEnabled) settings.encryptionKey else null,
            algorithm = settings.encryptionAlgorithm
        )

        dispatchAlert(context, alert)
    }

    fun dispatchAlert(context: Context, alert: RingOpsAlert) {
        val app = context.applicationContext as RingOpsApplication
        app.repository.appendAlert(alert)
        NotificationChannels.ensureCreated(context)

        if (alert.autoCopy && !alert.copyText.isNullOrBlank()) {
            val cm = context.getSystemService(ClipboardManager::class.java)
            cm?.setPrimaryClip(ClipData.newPlainText("RingOps", alert.copyText))
        }

        if (alert.mode == AlertMode.ALARM || alert.mode == AlertMode.CALL) {
            val intent = AlarmRingingService.createStartIntent(context, alert)
            ContextCompat.startForegroundService(context, intent)
            return
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }

        val channelId = if (alert.level == AlertLevel.TIME_SENSITIVE) {
            NotificationChannels.TIME_SENSITIVE
        } else {
            NotificationChannels.STANDARD
        }

        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            context,
            alert.id.hashCode(),
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val ackIntent = Intent(context, AlertActionReceiver::class.java).apply {
            action = AlertActionReceiver.ACTION_ACK
            putExtra(AlertActionReceiver.EXTRA_INCIDENT_ID, alert.incidentId)
            putExtra(AlertActionReceiver.EXTRA_ACK_URL, alert.ackUrl)
        }
        val ackPending = PendingIntent.getBroadcast(
            context,
            (alert.incidentId + "_ack").hashCode(),
            ackIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val builder = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_ringops)
            .setContentTitle(alert.title)
            .setContentText(alert.body.ifBlank { alert.subtitle ?: "RingOps Alert" })
            .setSubText(alert.subtitle)
            .setStyle(NotificationCompat.BigTextStyle().bigText(alert.body))
            .setPriority(
                if (alert.level == AlertLevel.TIME_SENSITIVE) {
                    NotificationCompat.PRIORITY_HIGH
                } else {
                    NotificationCompat.PRIORITY_DEFAULT
                }
            )
            .setAutoCancel(true)
            .setContentIntent(openPending)
            .addAction(0, "Acknowledge", ackPending)

        NotificationManagerCompat.from(context).notify(alert.incidentId.hashCode(), builder.build())
    }
}
