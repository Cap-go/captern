package app.capgo.ringops.service

import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat
import app.capgo.ringops.R
import app.capgo.ringops.data.AlertMode
import app.capgo.ringops.data.RingOpsAlert
import app.capgo.ringops.notifications.NotificationChannels
import app.capgo.ringops.receiver.AlertActionReceiver
import app.capgo.ringops.ui.AlertFullScreenActivity
import app.capgo.ringops.ui.IncomingCallActivity

class AlarmRingingService : Service() {

    private var mediaPlayer: MediaPlayer? = null
    private var vibrator: Vibrator? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var activeIncidentId: String? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private val autoStopRunnable = Runnable { stopSelf() }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                val targetId = intent.getStringExtra(EXTRA_INCIDENT_ID)
                if (targetId == null || targetId == activeIncidentId) {
                    stopSelf()
                }
                return START_NOT_STICKY
            }
        }

        val id = intent?.getStringExtra(EXTRA_ID) ?: return START_NOT_STICKY
        val incidentId = intent.getStringExtra(EXTRA_INCIDENT_ID) ?: id
        val title = intent.getStringExtra(EXTRA_TITLE) ?: "RingOps Alert"
        val subtitle = intent.getStringExtra(EXTRA_SUBTITLE)
        val body = intent.getStringExtra(EXTRA_BODY).orEmpty()
        val mode = AlertMode.fromWire(intent.getStringExtra(EXTRA_MODE)) ?: AlertMode.ALARM
        val sound = intent.getStringExtra(EXTRA_SOUND) ?: "siren"
        val volume = intent.getFloatExtra(EXTRA_VOLUME, 1.0f).coerceIn(0.1f, 1.0f)
        val caller = intent.getStringExtra(EXTRA_CALLER) ?: title
        val ackUrl = intent.getStringExtra(EXTRA_ACK_URL)
        val snoozeSeconds = intent.getIntExtra(EXTRA_SNOOZE_SECONDS, 300)
        val repeatSeconds = intent.getIntExtra(EXTRA_REPEAT_SECONDS, 60).coerceIn(15, 300)
        val tts = intent.getStringExtra(EXTRA_TTS)

        activeIncidentId = incidentId
        NotificationChannels.ensureCreated(this)

        val targetActivity = if (mode == AlertMode.CALL) {
            IncomingCallActivity::class.java
        } else {
            AlertFullScreenActivity::class.java
        }

        val fullScreenIntent = Intent(this, targetActivity).apply {
            this.flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_SINGLE_TOP or
                Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_ID, id)
            putExtra(EXTRA_INCIDENT_ID, incidentId)
            putExtra(EXTRA_TITLE, title)
            putExtra(EXTRA_SUBTITLE, subtitle)
            putExtra(EXTRA_BODY, body)
            putExtra(EXTRA_MODE, mode.wireValue)
            putExtra(EXTRA_SOUND, sound)
            putExtra(EXTRA_CALLER, caller)
            putExtra(EXTRA_ACK_URL, ackUrl)
            putExtra(EXTRA_SNOOZE_SECONDS, snoozeSeconds)
            putExtra(EXTRA_TTS, tts)
        }

        val fullScreenPending = PendingIntent.getActivity(
            this,
            incidentId.hashCode(),
            fullScreenIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val ackIntent = Intent(this, AlertActionReceiver::class.java).apply {
            action = AlertActionReceiver.ACTION_ACK
            putExtra(AlertActionReceiver.EXTRA_INCIDENT_ID, incidentId)
            putExtra(AlertActionReceiver.EXTRA_ACK_URL, ackUrl)
            putExtra(AlertActionReceiver.EXTRA_TTS_TEXT, tts ?: "$title. $body")
        }
        val ackPending = PendingIntent.getBroadcast(
            this,
            (incidentId + "_ack").hashCode(),
            ackIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val declineIntent = Intent(this, AlertActionReceiver::class.java).apply {
            action = AlertActionReceiver.ACTION_SNOOZE
            putExtra(AlertActionReceiver.EXTRA_INCIDENT_ID, incidentId)
            putExtra(AlertActionReceiver.EXTRA_TITLE, title)
            putExtra(AlertActionReceiver.EXTRA_BODY, body)
            putExtra(AlertActionReceiver.EXTRA_MODE, mode.wireValue)
            putExtra(AlertActionReceiver.EXTRA_SOUND, sound)
            putExtra(AlertActionReceiver.EXTRA_CALLER, caller)
            putExtra(AlertActionReceiver.EXTRA_ACK_URL, ackUrl)
            putExtra(AlertActionReceiver.EXTRA_SNOOZE_SECONDS, snoozeSeconds)
        }
        val declinePending = PendingIntent.getBroadcast(
            this,
            (incidentId + "_snooze").hashCode(),
            declineIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val channelId = if (mode == AlertMode.CALL) {
            NotificationChannels.CALL
        } else {
            NotificationChannels.ALARM
        }

        val builder = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(R.drawable.ic_stat_ringops)
            .setContentTitle(if (mode == AlertMode.CALL) "$caller — $title" else title)
            .setContentText(body.ifBlank { subtitle ?: "On-call response required" })
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(
                if (mode == AlertMode.CALL) {
                    NotificationCompat.CATEGORY_CALL
                } else {
                    NotificationCompat.CATEGORY_ALARM
                }
            )
            .setFullScreenIntent(fullScreenPending, true)
            .setContentIntent(fullScreenPending)
            .setOngoing(true)
            .setAutoCancel(false)

        if (mode == AlertMode.CALL) {
            val callerPerson = Person.Builder()
                .setName(caller)
                .setImportant(true)
                .build()
            builder.setStyle(
                NotificationCompat.CallStyle.forIncomingCall(
                    callerPerson,
                    declinePending,
                    ackPending
                )
            )
        } else {
            builder
                .addAction(0, "Acknowledge", ackPending)
                .addAction(0, "Snooze ${snoozeSeconds / 60}m", declinePending)
        }

        val fgsType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
        } else {
            0
        }
        ServiceCompat.startForeground(this, NOTIFICATION_ID, builder.build(), fgsType)

        acquireWakeLock(repeatSeconds * 1000L + 10_000L)
        startAlarmAudio(sound, volume)
        startVibration()

        mainHandler.removeCallbacks(autoStopRunnable)
        mainHandler.postDelayed(autoStopRunnable, repeatSeconds * 1000L)

        // Immediately launch lock-screen / full-screen UI when permitted
        runCatching { startActivity(fullScreenIntent) }
        return START_NOT_STICKY
    }

    private fun acquireWakeLock(timeoutMs: Long) {
        val pm = getSystemService(PowerManager::class.java) ?: return
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RingOps:AlarmWakeLock").apply {
            setReferenceCounted(false)
            acquire(timeoutMs)
        }
    }

    private fun startAlarmAudio(soundName: String, volume: Float) {
        mediaPlayer?.runCatching {
            if (isPlaying) stop()
            release()
        }
        val rawResId = resolveRawResource(soundName)
        val uri = Uri.parse("android.resource://$packageName/$rawResId")
        val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        mediaPlayer = MediaPlayer().apply {
            setAudioAttributes(attrs)
            setDataSource(applicationContext, uri)
            isLooping = true
            setVolume(volume, volume)
            prepare()
            start()
        }
    }

    private fun resolveRawResource(soundName: String): Int =
        when (soundName.lowercase()) {
            "alarm_urgent" -> R.raw.alarm_urgent
            "ringtone_classic" -> R.raw.ringtone_classic
            "ringtone_modern" -> R.raw.ringtone_modern
            "pager_beep" -> R.raw.pager_beep
            "chime" -> R.raw.chime
            else -> R.raw.siren
        }

    private fun startVibration() {
        val vib = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            getSystemService(VibratorManager::class.java)?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            getSystemService(Vibrator::class.java)
        }
        vibrator = vib
        val pattern = longArrayOf(0, 600, 350, 600, 350)
        val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .build()
        @Suppress("DEPRECATION")
        vib?.vibrate(VibrationEffect.createWaveform(pattern, 0), attrs)
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(autoStopRunnable)
        mediaPlayer?.runCatching {
            if (isPlaying) stop()
            release()
        }
        mediaPlayer = null
        vibrator?.cancel()
        vibrator = null
        wakeLock?.let { if (it.isHeld) it.release() }
        wakeLock = null
        super.onDestroy()
    }

    companion object {
        const val NOTIFICATION_ID = 4100
        private const val ACTION_START = "app.capgo.ringops.alarm.START"
        private const val ACTION_STOP = "app.capgo.ringops.alarm.STOP"

        const val EXTRA_ID = "id"
        const val EXTRA_INCIDENT_ID = "incident_id"
        const val EXTRA_TITLE = "title"
        const val EXTRA_SUBTITLE = "subtitle"
        const val EXTRA_BODY = "body"
        const val EXTRA_MODE = "mode"
        const val EXTRA_SOUND = "sound"
        const val EXTRA_VOLUME = "volume"
        const val EXTRA_CALLER = "caller"
        const val EXTRA_ACK_URL = "ack_url"
        const val EXTRA_SNOOZE_SECONDS = "snooze_seconds"
        const val EXTRA_REPEAT_SECONDS = "repeat_seconds"
        const val EXTRA_TTS = "tts"

        fun createStartIntent(context: Context, alert: RingOpsAlert): Intent =
            Intent(context, AlarmRingingService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_ID, alert.id)
                putExtra(EXTRA_INCIDENT_ID, alert.incidentId)
                putExtra(EXTRA_TITLE, alert.title)
                putExtra(EXTRA_SUBTITLE, alert.subtitle)
                putExtra(EXTRA_BODY, alert.body)
                putExtra(EXTRA_MODE, alert.mode.wireValue)
                putExtra(EXTRA_SOUND, alert.sound)
                putExtra(EXTRA_VOLUME, alert.volume)
                putExtra(EXTRA_CALLER, alert.caller)
                putExtra(EXTRA_ACK_URL, alert.ackUrl)
                putExtra(EXTRA_SNOOZE_SECONDS, alert.snoozeSeconds)
                putExtra(EXTRA_REPEAT_SECONDS, alert.repeatSeconds)
                putExtra(EXTRA_TTS, alert.tts)
            }

        fun stop(context: Context) {
            context.stopService(Intent(context, AlarmRingingService::class.java))
        }

        fun stopIfMatching(context: Context, incidentId: String) {
            val intent = Intent(context, AlarmRingingService::class.java).apply {
                action = ACTION_STOP
                putExtra(EXTRA_INCIDENT_ID, incidentId)
            }
            context.startService(intent)
        }
    }
}
