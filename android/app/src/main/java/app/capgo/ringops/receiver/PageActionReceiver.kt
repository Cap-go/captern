package app.capgo.ringops.receiver

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import app.capgo.ringops.notifications.PageActions
import app.capgo.ringops.notifications.PageNotifier

/** Acknowledge and Snooze buttons on page notifications, and the snooze alarm. */
class PageActionReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val incidentId = intent.getStringExtra(PageNotifier.EXTRA_INCIDENT_ID)?.takeIf { it.isNotBlank() } ?: return
        when (intent.action) {
            ACTION_ACK -> {
                val pending = goAsync()
                PageActions.acknowledge(context, incidentId).invokeOnCompletion { pending.finish() }
            }
            ACTION_SNOOZE -> PageActions.snooze(context, incidentId)
            ACTION_SNOOZE_END -> PageActions.snoozeEnded(context, incidentId)
        }
    }

    companion object {
        const val ACTION_ACK = "app.capgo.ringops.action.ACK"
        const val ACTION_SNOOZE = "app.capgo.ringops.action.SNOOZE"
        const val ACTION_SNOOZE_END = "app.capgo.ringops.action.SNOOZE_END"

        fun pendingIntent(context: Context, action: String, incidentId: String): PendingIntent {
            val intent = Intent(context, PageActionReceiver::class.java)
                .setAction(action)
                .setData(PageNotifier.incidentUri(incidentId))
                .putExtra(PageNotifier.EXTRA_INCIDENT_ID, incidentId)
            return PendingIntent.getBroadcast(
                context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }
    }
}
