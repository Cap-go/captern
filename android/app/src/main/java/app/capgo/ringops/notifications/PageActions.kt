package app.capgo.ringops.notifications

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import app.capgo.ringops.RingOpsApplication
import app.capgo.ringops.receiver.PageActionReceiver
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** Acknowledge and snooze, shared by the notification actions, the ringing screen and the app. */
object PageActions {

    /** Marks the page acknowledged here, stops it ringing, and tells the relay and the sender. */
    fun acknowledge(context: Context, incidentId: String): Job {
        val app = context.applicationContext as RingOpsApplication
        val alert = app.repository.findAlert(incidentId)
        app.repository.acknowledgeAlert(incidentId)
        PageNotifier.cancel(context, incidentId)
        cancelSnoozeAlarm(context, incidentId)
        val settings = app.repository.getSettings()
        return app.scope.launch {
            app.relay.acknowledge(settings.baseUrl, settings.deviceKey, alert?.incidentId ?: incidentId, alert?.ackUrl)
        }
    }

    /** Stops the page now and rings it again after its snooze delay, unless acknowledged first. */
    fun snooze(context: Context, incidentId: String) {
        val app = context.applicationContext as RingOpsApplication
        val alert = app.repository.findAlert(incidentId) ?: return
        val triggerAt = System.currentTimeMillis() + alert.snoozeSeconds.coerceAtLeast(60) * 1000L
        app.repository.setSnoozed(incidentId, triggerAt)
        PageNotifier.cancel(context, incidentId)

        val alarmManager = context.getSystemService(AlarmManager::class.java) ?: return
        val pending = snoozePendingIntent(context, incidentId)
        // Exact when the user allows it (granted by default before Android 14). Otherwise
        // Android may deliver the snoozed page a few minutes late while the phone is idle.
        val canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarmManager.canScheduleExactAlarms()
        if (canExact) {
            alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pending)
        } else {
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pending)
        }
    }

    /** Called by the snooze alarm. */
    fun snoozeEnded(context: Context, incidentId: String) {
        val app = context.applicationContext as RingOpsApplication
        val alert = app.repository.findAlert(incidentId) ?: return
        if (alert.isAcknowledged) return
        app.repository.setSnoozed(incidentId, null)
        PageNotifier.show(context, alert.copy(snoozedUntilMs = null))
    }

    fun delete(context: Context, incidentId: String) {
        val app = context.applicationContext as RingOpsApplication
        app.repository.deleteAlert(incidentId)
        PageNotifier.cancel(context, incidentId)
        cancelSnoozeAlarm(context, incidentId)
    }

    private fun cancelSnoozeAlarm(context: Context, incidentId: String) {
        context.getSystemService(AlarmManager::class.java)?.cancel(snoozePendingIntent(context, incidentId))
    }

    private fun snoozePendingIntent(context: Context, incidentId: String): PendingIntent {
        val intent = Intent(context, PageActionReceiver::class.java)
            .setAction(PageActionReceiver.ACTION_SNOOZE_END)
            .setData(PageNotifier.incidentUri(incidentId))
            .putExtra(PageNotifier.EXTRA_INCIDENT_ID, incidentId)
        return PendingIntent.getBroadcast(
            context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }
}
