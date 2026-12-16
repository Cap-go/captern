package app.capgo.ringops.notifications

import android.app.NotificationManager
import android.content.Context
import android.media.AudioManager
import android.os.Build
import android.os.PowerManager
import androidx.core.app.NotificationManagerCompat
import app.capgo.ringops.data.DndState
import app.capgo.ringops.data.Readiness

object ReadinessReader {
    fun read(context: Context): Readiness {
        val nm = context.getSystemService(NotificationManager::class.java)
        val audio = context.getSystemService(AudioManager::class.java)
        val power = context.getSystemService(PowerManager::class.java)
        return Readiness(
            notificationsEnabled = NotificationManagerCompat.from(context).areNotificationsEnabled(),
            alarmChannelEnabled = channelRings(nm, NotificationChannels.ALARM),
            callChannelEnabled = channelRings(nm, NotificationChannels.CALL),
            fullScreenAllowed = fullScreenAllowed(context),
            alarmVolume = audio?.getStreamVolume(AudioManager.STREAM_ALARM) ?: 0,
            alarmVolumeMax = audio?.getStreamMaxVolume(AudioManager.STREAM_ALARM) ?: 0,
            dnd = dndState(nm),
            batteryUnrestricted = power?.isIgnoringBatteryOptimizations(context.packageName) == true
        )
    }

    /** Before Android 14 the permission is granted at install. */
    fun fullScreenAllowed(context: Context): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            context.getSystemService(NotificationManager::class.java)?.canUseFullScreenIntent() == true
        } else {
            true
        }

    private fun channelRings(nm: NotificationManager?, id: String): Boolean {
        // Channels are created at app start; a missing one is recreated with sound on.
        val channel = nm?.getNotificationChannel(id) ?: return true
        return channel.importance >= NotificationManager.IMPORTANCE_DEFAULT && channel.sound != null
    }

    private fun dndState(nm: NotificationManager?): DndState {
        nm ?: return DndState.OFF
        return when (nm.currentInterruptionFilter) {
            NotificationManager.INTERRUPTION_FILTER_NONE -> DndState.BLOCKS_ALARMS
            NotificationManager.INTERRUPTION_FILTER_ALARMS -> DndState.ALLOWS_ALARMS
            NotificationManager.INTERRUPTION_FILTER_PRIORITY -> {
                if (nm.getNotificationChannel(NotificationChannels.ALARM)?.canBypassDnd() == true) {
                    return DndState.ALLOWS_ALARMS
                }
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return DndState.ALLOWS_ALARMS
                val policy = runCatching { nm.notificationPolicy }.getOrNull() ?: return DndState.ALLOWS_ALARMS
                if (policy.priorityCategories and NotificationManager.Policy.PRIORITY_CATEGORY_ALARMS != 0) {
                    DndState.ALLOWS_ALARMS
                } else {
                    DndState.BLOCKS_ALARMS
                }
            }
            else -> DndState.OFF
        }
    }
}
