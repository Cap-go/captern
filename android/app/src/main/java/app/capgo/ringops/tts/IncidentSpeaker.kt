package app.capgo.ringops.tts

import android.content.Context
import android.speech.tts.TextToSpeech
import java.util.Locale

/** Reads a page aloud. Lives for the whole process so speech continues after a screen closes. */
class IncidentSpeaker(context: Context) {
    private var ready = false
    private var pendingText: String? = null
    private val tts: TextToSpeech = TextToSpeech(context.applicationContext) { status ->
        if (status == TextToSpeech.SUCCESS) onReady()
    }

    private fun onReady() {
        tts.language = Locale.getDefault()
        ready = true
        pendingText?.let {
            pendingText = null
            speak(it)
        }
    }

    fun speak(text: String) {
        if (text.isBlank()) return
        if (!ready) {
            pendingText = text
            return
        }
        tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "ringops-${System.currentTimeMillis()}")
    }

    fun stop() {
        pendingText = null
        if (ready) tts.stop()
    }
}
