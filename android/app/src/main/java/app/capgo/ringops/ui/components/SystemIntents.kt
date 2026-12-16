package app.capgo.ringops.ui.components

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.os.Build
import android.provider.Settings
import androidx.core.net.toUri
import app.capgo.ringops.notifications.NotificationChannels

/** Opens system screens. Each falls back to the app's settings page if the screen is missing. */
object SystemIntents {
    fun openUrl(context: Context, url: String) {
        start(context, Intent(Intent.ACTION_VIEW, url.toUri()))
    }

    fun share(context: Context, text: String, title: String) {
        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
        start(context, Intent.createChooser(send, title))
    }

    fun copy(context: Context, label: String, text: String) {
        context.getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText(label, text))
    }

    fun appNotificationSettings(context: Context) {
        start(
            context,
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        )
    }

    /** The Alarm pages channel, or the Call pages channel when [alarm] is false. */
    fun pageChannelSettings(context: Context, alarm: Boolean) {
        start(
            context,
            Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                .putExtra(Settings.EXTRA_CHANNEL_ID, if (alarm) NotificationChannels.ALARM else NotificationChannels.CALL)
        )
    }

    /** Android 14+: the "Full screen notifications" switch for this app. */
    fun fullScreenIntentSettings(context: Context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            start(context, Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, "package:${context.packageName}".toUri()))
        } else {
            appNotificationSettings(context)
        }
    }

    fun doNotDisturbSettings(context: Context) {
        start(context, Intent("android.settings.ZEN_MODE_SETTINGS"))
    }

    fun appDetails(context: Context) {
        start(context, Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, "package:${context.packageName}".toUri()))
    }

    /** Raises the alarm volume to the maximum, the level an alarm clock uses. */
    fun raiseAlarmVolume(context: Context) {
        val audio = context.getSystemService(AudioManager::class.java) ?: return
        runCatching {
            audio.setStreamVolume(
                AudioManager.STREAM_ALARM,
                audio.getStreamMaxVolume(AudioManager.STREAM_ALARM),
                AudioManager.FLAG_SHOW_UI
            )
        }.onFailure { start(context, Intent(Settings.ACTION_SOUND_SETTINGS)) }
    }

    private fun start(context: Context, intent: Intent) {
        if (context !is android.app.Activity) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try {
            context.startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            if (intent.action != Settings.ACTION_APPLICATION_DETAILS_SETTINGS) appDetails(context)
        } catch (_: SecurityException) {
            if (intent.action != Settings.ACTION_APPLICATION_DETAILS_SETTINGS) appDetails(context)
        }
    }
}
