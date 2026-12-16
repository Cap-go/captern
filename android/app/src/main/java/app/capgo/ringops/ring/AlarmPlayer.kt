package app.capgo.ringops.ring

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.net.toUri
import app.capgo.ringops.R

/** Plays a page sound on the alarm stream, which silent mode does not mute. */
class AlarmPlayer(private val context: Context) {
    private var player: MediaPlayer? = null
    private var vibrator: Vibrator? = null

    val isPlaying: Boolean
        get() = player?.isPlaying == true

    fun start(sound: String, volume: Float = 1f, loop: Boolean = true, vibrate: Boolean = true) {
        stop()
        val attrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        player = runCatching {
            MediaPlayer().apply {
                setAudioAttributes(attrs)
                setDataSource(context, "android.resource://${context.packageName}/${rawResource(sound)}".toUri())
                isLooping = loop
                // A page sent with a low volume still has to be heard.
                val v = volume.coerceIn(0.3f, 1f)
                setVolume(v, v)
                setOnCompletionListener { if (!loop) stop() }
                prepare()
                start()
            }
        }.getOrNull()
        if (vibrate) startVibration()
    }

    fun stop() {
        player?.runCatching {
            if (isPlaying) stop()
            release()
        }
        player = null
        vibrator?.cancel()
        vibrator = null
    }

    private fun startVibration() {
        val vib = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            context.getSystemService(VibratorManager::class.java)?.defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Vibrator::class.java)
        } ?: return
        vibrator = vib
        val effect = VibrationEffect.createWaveform(longArrayOf(0, 600, 400, 600, 400), 0)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            vib.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM))
        } else {
            @Suppress("DEPRECATION")
            vib.vibrate(effect, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build())
        }
    }

    companion object {
        fun rawResource(sound: String): Int = when (sound.lowercase()) {
            "alarm_urgent" -> R.raw.alarm_urgent
            "ringtone_classic" -> R.raw.ringtone_classic
            "ringtone_modern" -> R.raw.ringtone_modern
            "pager_beep" -> R.raw.pager_beep
            "chime" -> R.raw.chime
            else -> R.raw.siren
        }
    }
}
