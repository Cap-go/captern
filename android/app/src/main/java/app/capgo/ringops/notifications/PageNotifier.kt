package app.capgo.ringops.notifications

import android.annotation.SuppressLint
import android.app.Notification
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.net.toUri
import app.capgo.ringops.R
import app.capgo.ringops.data.AlertLevel
import app.capgo.ringops.data.AlertMode
import app.capgo.ringops.data.RelayUrls
import app.capgo.ringops.data.RingOpsAlert
import app.capgo.ringops.receiver.PageActionReceiver
import app.capgo.ringops.ring.RingingActivity
import app.capgo.ringops.ui.MainActivity

/**
 * Posts pages. An alarm or call page is an insistent alarm-category notification with a
 * full-screen intent: its sound loops on the alarm stream until the notification is
 * cancelled, and on a locked phone it opens [RingingActivity]. No foreground service.
 */
object PageNotifier {
    const val EXTRA_INCIDENT_ID = "app.capgo.ringops.extra.INCIDENT_ID"

    fun notificationId(incidentId: String): Int = incidentId.hashCode()

    /** Shows a page and returns the channel it was posted to. */
    fun show(context: Context, alert: RingOpsAlert): String =
        if ((context.applicationContext as app.capgo.ringops.RingOpsApplication).repository.getSettings().isMuted(alert)) {
            "muted"
        } else if (alert.mode.rings) {
            postRinging(context, alert, loud = true)
        } else {
            postNotification(context, alert)
        }

    /**
     * [loud] posts the insistent alarm notification. Otherwise posts a silent one, used while
     * [RingingActivity] is on screen and plays the page's own sound. Cancelling first makes
     * sure the system stops the looping notification sound.
     */
    fun postRinging(context: Context, alert: RingOpsAlert, loud: Boolean): String {
        val channel = if (loud) NotificationChannels.forMode(alert.mode) else NotificationChannels.ON_SCREEN
        val ringing = activityIntent(context, RingingActivity::class.java, alert.incidentId)
        val builder = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_stat_ringops)
            .setContentTitle(alert.title)
            .setContentText(alert.body.ifBlank { alert.subtitle.orEmpty() })
            .setSubText(if (alert.mode == AlertMode.CALL) "Call page" else "Alarm page")
            .setStyle(NotificationCompat.BigTextStyle().bigText(alert.body))
            // Alarm category for calls too: Do Not Disturb lets alarms through by default,
            // while calls depend on the caller being a starred contact.
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            // Its own group: Android otherwise bundles it with earlier Captern notifications
            // into an automatic group whose members are posted silent, and the page does not
            // ring while the phone is unlocked.
            .setGroup(ringingGroup(alert.incidentId))
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_ALL)
            .setPriority(if (loud) NotificationCompat.PRIORITY_MAX else NotificationCompat.PRIORITY_LOW)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(!loud)
            .setWhen(alert.createdAtMs)
            .setShowWhen(true)
            .setContentIntent(ringing)
            .addAction(0, "Acknowledge", PageActionReceiver.pendingIntent(context, PageActionReceiver.ACTION_ACK, alert.incidentId))
            .addAction(
                0,
                "Snooze ${alert.snoozeMinutes} min",
                PageActionReceiver.pendingIntent(context, PageActionReceiver.ACTION_SNOOZE, alert.incidentId)
            )
        if (loud) builder.setFullScreenIntent(ringing, true)
        val notification = builder.build()
        if (loud) notification.flags = notification.flags or Notification.FLAG_INSISTENT

        cancel(context, alert.incidentId)
        notify(context, alert.incidentId, notification)
        return channel
    }

    private fun postNotification(context: Context, alert: RingOpsAlert): String {
        val channel = NotificationChannels.NOTIFICATION
        val builder = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_stat_ringops)
            .setContentTitle(alert.title)
            .setContentText(alert.body.ifBlank { alert.subtitle.orEmpty() })
            .setSubText(alert.subtitle)
            .setStyle(NotificationCompat.BigTextStyle().bigText(alert.body))
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setSilent(alert.level == AlertLevel.PASSIVE)
            .setAutoCancel(true)
            .setWhen(alert.createdAtMs)
            .setShowWhen(true)
            .setContentIntent(activityIntent(context, MainActivity::class.java, alert.incidentId))
            .addAction(0, "Acknowledge", PageActionReceiver.pendingIntent(context, PageActionReceiver.ACTION_ACK, alert.incidentId))
        notify(context, alert.incidentId, builder.build())
        return channel
    }

    private fun ringingGroup(incidentId: String) = "app.capgo.ringops.ringing.$incidentId"

    fun cancel(context: Context, incidentId: String) {
        NotificationManagerCompat.from(context).cancel(notificationId(incidentId))
    }

    @SuppressLint("MissingPermission") // Checked: areNotificationsEnabled covers POST_NOTIFICATIONS.
    private fun notify(context: Context, incidentId: String, notification: Notification) {
        val nm = NotificationManagerCompat.from(context)
        if (!nm.areNotificationsEnabled()) return
        runCatching { nm.notify(notificationId(incidentId), notification) }
    }

    private fun activityIntent(context: Context, target: Class<*>, incidentId: String): PendingIntent {
        val intent = Intent(context, target)
            .setData(incidentUri(incidentId))
            .putExtra(EXTRA_INCIDENT_ID, incidentId)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(
            context,
            notificationId(incidentId),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    /** Makes each incident's PendingIntents distinct without relying on request codes. */
    fun incidentUri(incidentId: String) = "ringops-incident:${RelayUrls.encodePathSegment(incidentId)}".toUri()
}
