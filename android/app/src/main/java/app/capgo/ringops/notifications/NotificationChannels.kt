package app.capgo.ringops.notifications

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.net.Uri
import app.capgo.ringops.R

object NotificationChannels {
    const val STANDARD = "ringops_standard"
    const val TIME_SENSITIVE = "ringops_time_sensitive"
    const val ALARM = "ringops_alarm"
    const val CALL = "ringops_call"
    const val SERVICE = "ringops_service"

    fun ensureCreated(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java) ?: return

        val alarmAudio = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        val standard = NotificationChannel(
            STANDARD,
            context.getString(R.string.channel_standard_name),
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = context.getString(R.string.channel_standard_desc)
        }

        val timeSensitive = NotificationChannel(
            TIME_SENSITIVE,
            context.getString(R.string.channel_time_sensitive_name),
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = context.getString(R.string.channel_time_sensitive_desc)
            enableVibration(true)
        }

        val alarm = NotificationChannel(
            ALARM,
            context.getString(R.string.channel_alarm_name),
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = context.getString(R.string.channel_alarm_desc)
            setBypassDnd(true)
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 600, 300, 600)
            setSound(Uri.parse("android.resource://${context.packageName}/${R.raw.siren}"), alarmAudio)
        }

        val call = NotificationChannel(
            CALL,
            context.getString(R.string.channel_call_name),
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = context.getString(R.string.channel_call_desc)
            setBypassDnd(true)
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 800, 400, 800)
            setSound(
                Uri.parse("android.resource://${context.packageName}/${R.raw.ringtone_classic}"),
                alarmAudio
            )
        }

        val service = NotificationChannel(
            SERVICE,
            context.getString(R.string.channel_service_name),
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = context.getString(R.string.channel_service_desc)
            setShowBadge(false)
        }

        nm.createNotificationChannels(listOf(standard, timeSensitive, alarm, call, service))
    }
}
