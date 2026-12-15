package app.capgo.ringops

import android.app.Application
import app.capgo.ringops.data.AlertRepository
import app.capgo.ringops.network.RingOpsApiClient
import app.capgo.ringops.notifications.NotificationChannels
import app.capgo.ringops.service.SelfHostedStreamService
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

class RingOpsApplication : Application() {
    val applicationScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    lateinit var repository: AlertRepository
        private set
    val apiClient: RingOpsApiClient by lazy { RingOpsApiClient() }

    override fun onCreate() {
        super.onCreate()
        repository = AlertRepository(this)
        NotificationChannels.ensureCreated(this)
        if (repository.getSettings().selfHostedStreamEnabled) {
            SelfHostedStreamService.start(this)
        }
    }
}
