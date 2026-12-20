package app.capgo.ringops

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import app.capgo.ringops.data.AlertMode
import app.capgo.ringops.data.AlertRepository
import app.capgo.ringops.data.Readiness
import app.capgo.ringops.data.RelayUrls
import app.capgo.ringops.data.RingOpsAlert
import app.capgo.ringops.data.RingOpsSettings
import app.capgo.ringops.network.RelayClient
import app.capgo.ringops.notifications.PageActions
import app.capgo.ringops.notifications.ReadinessReader
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlin.coroutines.resume

/** App-wide UI state: relay registration, permissions, the ring test and the open incident. */
class AppState(private val app: RingOpsApplication) {

    sealed interface Registration {
        data object WaitingForToken : Registration
        data object Registering : Registration
        data object Registered : Registration
        data class Failed(val message: String) : Registration
    }

    enum class NotificationPermission { GRANTED, NOT_ASKED, DENIED }

    /** A ring test the user started from this phone. */
    data class RingTest(val mode: AlertMode, val startedAtMs: Long, val fireAtMs: Long?)

    private val repo = app.repository

    val alerts: StateFlow<List<RingOpsAlert>> = repo.alerts
    val settings: StateFlow<RingOpsSettings> = repo.settings
    val receipts = repo.receipts

    private val _registration = MutableStateFlow<Registration>(Registration.WaitingForToken)
    val registration: StateFlow<Registration> = _registration.asStateFlow()

    private val _readiness = MutableStateFlow(ReadinessReader.read(app))
    val readiness: StateFlow<Readiness> = _readiness.asStateFlow()

    private val _notificationPermission = MutableStateFlow(readNotificationPermission())
    val notificationPermission: StateFlow<NotificationPermission> = _notificationPermission.asStateFlow()

    private val _ringTest = MutableStateFlow<RingTest?>(null)
    val ringTest: StateFlow<RingTest?> = _ringTest.asStateFlow()

    private val _presentedIncidentId = MutableStateFlow<String?>(null)
    val presentedIncidentId: StateFlow<String?> = _presentedIncidentId.asStateFlow()

    private val _onboardingDone = MutableStateFlow(repo.hasCompletedOnboarding)
    val onboardingDone: StateFlow<Boolean> = _onboardingDone.asStateFlow()

    val baseUrl: String get() = settings.value.baseUrl
    val pushUrl: String get() = RelayUrls.pushUrl(baseUrl, settings.value.deviceKey)
    val serverHost: String get() = RelayClient.hostOf(baseUrl)

    fun testPageUrl(mode: AlertMode): String = RelayUrls.testPageUrl(baseUrl, settings.value.deviceKey, mode)

    // Permissions

    fun refreshReadiness() {
        _readiness.value = ReadinessReader.read(app)
        _notificationPermission.value = readNotificationPermission()
    }

    fun onNotificationPermissionResult() {
        repo.notificationPermissionAsked = true
        refreshReadiness()
    }

    private fun readNotificationPermission(): NotificationPermission {
        val enabled = ReadinessReader.read(app).notificationsEnabled
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(app, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
            if (!granted) return if (repo.notificationPermissionAsked) NotificationPermission.DENIED else NotificationPermission.NOT_ASKED
        }
        return if (enabled) NotificationPermission.GRANTED else NotificationPermission.DENIED
    }

    // Onboarding

    fun completeOnboarding() {
        repo.hasCompletedOnboarding = true
        _onboardingDone.value = true
        _ringTest.value = null
    }

    fun showOnboardingAgain() {
        repo.hasCompletedOnboarding = false
        _onboardingDone.value = false
    }

    // Relay registration

    val firebaseAvailable: Boolean
        get() = FirebaseApp.getApps(app).isNotEmpty()

    private val registerMutex = Mutex()
    private var registerJob: Job? = null

    /** Registers again, for example after the server URL or device key changed. */
    fun register() {
        registerJob = app.scope.launch { registerMutex.withLock { registerNow() } }
    }

    /** Registers unless already registered or registering. */
    fun registerIfNeeded() {
        if (_registration.value is Registration.Registered || registerJob?.isActive == true) return
        register()
    }

    fun onNewToken(token: String) {
        repo.updateSettings { it.copy(fcmToken = token) }
        register()
    }

    private suspend fun registerNow() {
        if (!firebaseAvailable) {
            _registration.value = Registration.Failed("This build has no Firebase configuration, so it cannot receive pages.")
            return
        }
        var token = repo.getSettings().fcmToken
        if (token.isBlank()) {
            _registration.value = Registration.WaitingForToken
            token = fetchToken() ?: run {
                _registration.value = Registration.Failed("Could not get a push token from Google. Check the network connection.")
                return
            }
            repo.updateSettings { it.copy(fcmToken = token) }
        }
        _registration.value = Registration.Registering
        val s = repo.getSettings()
        _registration.value = when (val result = app.relay.register(s.baseUrl, s.deviceKey, token, s.autoUpgrade)) {
            RelayClient.Result.Ok -> Registration.Registered
            is RelayClient.Result.Failed -> Registration.Failed(result.message)
        }
    }

    private suspend fun fetchToken(): String? = withContext(Dispatchers.Main) {
        suspendCancellableCoroutine { cont ->
            runCatching {
                FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                    cont.resume(if (task.isSuccessful) task.result?.takeIf { it.isNotBlank() } else null)
                }
            }.onFailure { cont.resume(null) }
        }
    }

    fun setServerUrl(url: String) {
        repo.updateSettings { it.copy(serverUrl = url.trim()) }
        register()
    }

    fun rotateDeviceKey() {
        repo.updateSettings { it.copy(deviceKey = AlertRepository.generateDeviceKey()) }
        register()
    }

    fun updateSettings(transform: (RingOpsSettings) -> RingOpsSettings) {
        repo.updateSettings(transform)
    }

    // Ring test

    /** Marks the start of a test opened from the test link in the browser. */
    fun beginRingTest(mode: AlertMode) {
        _ringTest.value = RingTest(mode, System.currentTimeMillis(), null)
    }

    /** Asks the relay to send a test page to this phone after [delaySeconds]. Returns an error message. */
    suspend fun scheduleRingTest(mode: AlertMode, delaySeconds: Int): String? = withContext(Dispatchers.IO) {
        if (_registration.value !is Registration.Registered) registerMutex.withLock { registerNow() }
        val started = System.currentTimeMillis()
        val s = repo.getSettings()
        when (val result = app.relay.scheduleTest(s.baseUrl, s.deviceKey, mode, delaySeconds)) {
            RelayClient.Result.Ok -> {
                _ringTest.value = RingTest(mode, started, started + delaySeconds * 1000L)
                null
            }
            is RelayClient.Result.Failed -> result.message
        }
    }

    fun clearRingTest() {
        _ringTest.value = null
    }

    // Incidents

    fun openIncident(idOrIncidentId: String) {
        _presentedIncidentId.value = idOrIncidentId
    }

    fun closeIncident() {
        _presentedIncidentId.value = null
        app.speaker.stop()
    }

    fun acknowledge(alert: RingOpsAlert) {
        PageActions.acknowledge(app, alert.incidentId)
    }

    fun snooze(alert: RingOpsAlert) {
        PageActions.snooze(app, alert.incidentId)
    }

    fun delete(alert: RingOpsAlert) {
        PageActions.delete(app, alert.incidentId)
    }

    fun clearAll() {
        alerts.value.forEach { PageActions.delete(app, it.incidentId) }
        repo.clearAlerts()
    }

    fun readAloud(alert: RingOpsAlert) {
        app.speaker.speak(alert.spokenSummary)
    }
}

/** The newest test page received after the current ring test started. */
fun receivedTestAlert(alerts: List<RingOpsAlert>, test: AppState.RingTest?): RingOpsAlert? {
    test ?: return null
    return alerts.firstOrNull { it.isTest && it.createdAtMs >= test.startedAtMs - 2_000 }
}
