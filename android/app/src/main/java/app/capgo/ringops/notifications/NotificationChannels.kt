package app.capgo.ringops.notifications

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import androidx.core.net.toUri
import app.capgo.ringops.R
import app.capgo.ringops.data.AlertMode

/**
 * Channel settings are fixed once created, so a change in sound or importance needs a new ID.
 * Alarm and call pages use alarm audio attributes: they play on the alarm stream, which the
 * ringer switch and silent mode do not mute, and Do Not Disturb treats them as alarms.
 */
object NotificationChannels {
    const val ALARM = "pages_alarm"
    const val CALL = "pages_call"
    const val NOTIFICATION = "pages_notification"
    const val ON_SCREEN = "pages_on_screen"

    private val retired = listOf(
        "ringops_standard", "ringops_time_sensitive", "ringops_alarm", "ringops_call", "ringops_service"
    )

    fun forMode(mode: AlertMode): String = when (mode) {
        AlertMode.ALARM -> ALARM
        AlertMode.CALL -> CALL
        AlertMode.NOTIFICATION -> NOTIFICATION
    }

    fun ensureCreated(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java) ?: return
        retired.forEach { nm.deleteNotificationChannel(it) }

        val alarmAudio = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        val notificationAudio = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        fun rawUri(res: Int) = "android.resource://${context.packageName}/$res".toUri()

        val alarm = NotificationChannel(
            ALARM, context.getString(R.string.channel_alarm_name), NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = context.getString(R.string.channel_alarm_desc)
            setSound(rawUri(R.raw.siren), alarmAudio)
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 600, 300, 600)
            setBypassDnd(true)
            lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
        }
        val call = NotificationChannel(
            CALL, context.getString(R.string.channel_call_name), NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = context.getString(R.string.channel_call_desc)
            setSound(rawUri(R.raw.ringtone_classic), alarmAudio)
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 800, 400, 800)
            setBypassDnd(true)
            lockscreenVisibility = android.app.Notification.VISIBILITY_PUBLIC
        }
        val notification = NotificationChannel(
            NOTIFICATION, context.getString(R.string.channel_notification_name), NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = context.getString(R.string.channel_notification_desc)
            setSound(rawUri(R.raw.chime), notificationAudio)
            enableVibration(true)
        }
        val onScreen = NotificationChannel(
            ON_SCREEN, context.getString(R.string.channel_on_screen_name), NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = context.getString(R.string.channel_on_screen_desc)
            setSound(null, null)
            enableVibration(false)
            setShowBadge(false)
        }
        nm.createNotificationChannels(listOf(alarm, call, notification, onScreen))
    }
}
