package app.capgo.ringops

import android.app.Application
import app.capgo.ringops.data.AlertRepository
import app.capgo.ringops.network.RelayClient
import app.capgo.ringops.notifications.NotificationChannels
import app.capgo.ringops.tts.IncidentSpeaker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

class RingOpsApplication : Application() {
    /** Work that must outlive a screen, such as relay calls after Acknowledge. */
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    lateinit var repository: AlertRepository
        private set
    val relay: RelayClient by lazy { RelayClient() }
    val speaker: IncidentSpeaker by lazy { IncidentSpeaker(this) }
    val appState: AppState by lazy { AppState(this) }

    override fun onCreate() {
        super.onCreate()
        repository = AlertRepository(this)
        NotificationChannels.ensureCreated(this)
    }
}
