package app.capgo.ringops.data

import android.content.Context
import androidx.core.content.edit
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject
import java.security.SecureRandom

/** Incidents, settings and delivery receipts, kept in app-private SharedPreferences. */
class AlertRepository(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val lock = Any()

    private val _alerts = MutableStateFlow(loadAlertsLocked())
    val alerts: StateFlow<List<RingOpsAlert>> = _alerts.asStateFlow()

    private val _settings = MutableStateFlow(loadSettingsLocked())
    val settings: StateFlow<RingOpsSettings> = _settings.asStateFlow()

    private val _receipts = MutableStateFlow(loadReceiptsLocked())
    val receipts: StateFlow<Map<String, DeliveryReceipt>> = _receipts.asStateFlow()

    var hasCompletedOnboarding: Boolean
        get() = prefs.getBoolean(KEY_ONBOARDING_DONE, false)
        set(value) = prefs.edit { putBoolean(KEY_ONBOARDING_DONE, value) }

    var notificationPermissionAsked: Boolean
        get() = prefs.getBoolean(KEY_NOTIFICATION_ASKED, false)
        set(value) = prefs.edit { putBoolean(KEY_NOTIFICATION_ASKED, value) }

    // Incidents

    /** Adds a page, or replaces the one with the same incident ID (an update from the sender). */
    fun upsertAlert(alert: RingOpsAlert) = mutateAlerts { list ->
        val rest = list.filterNot { it.id == alert.id || it.incidentId == alert.incidentId }
        (listOf(alert) + rest).sortedByDescending { it.createdAtMs }.take(MAX_ALERTS)
    }

    fun deleteAlert(idOrIncidentId: String) = mutateAlerts { list ->
        list.filterNot { it.matches(idOrIncidentId) }
    }

    fun acknowledgeAlert(idOrIncidentId: String) = mutateAlerts { list ->
        list.map {
            if (it.matches(idOrIncidentId) && !it.isAcknowledged) {
                it.copy(acknowledgedAtMs = System.currentTimeMillis(), snoozedUntilMs = null)
            } else {
                it
            }
        }
    }

    fun setSnoozed(idOrIncidentId: String, untilMs: Long?) = mutateAlerts { list ->
        list.map { if (it.matches(idOrIncidentId)) it.copy(snoozedUntilMs = untilMs) else it }
    }

    fun clearAlerts() = mutateAlerts { emptyList() }

    fun findAlert(idOrIncidentId: String): RingOpsAlert? =
        _alerts.value.firstOrNull { it.matches(idOrIncidentId) }

    private fun RingOpsAlert.matches(idOrIncidentId: String) =
        id == idOrIncidentId || incidentId == idOrIncidentId

    private fun mutateAlerts(transform: (List<RingOpsAlert>) -> List<RingOpsAlert>) {
        synchronized(lock) {
            val next = transform(loadAlertsLocked())
            saveAlertsLocked(next)
            _alerts.value = next
        }
    }

    // Receipts

    fun saveReceipt(receipt: DeliveryReceipt) {
        synchronized(lock) {
            val next = (loadReceiptsLocked() + (receipt.incidentId to receipt))
                .values.sortedByDescending { it.receivedAtMs }.take(MAX_RECEIPTS)
                .associateBy { it.incidentId }
            val arr = JSONArray()
            next.values.forEach { r ->
                arr.put(
                    JSONObject()
                        .put("incidentId", r.incidentId)
                        .put("source", r.source)
                        .put("mode", r.mode.wireValue)
                        .put("alarm", r.alarm)
                        .put("fullScreenAllowed", r.fullScreenAllowed)
                        .put("notificationsEnabled", r.notificationsEnabled)
                        .put("sound", r.sound)
                        .put("channel", r.channel)
                        .put("os", r.os)
                        .put("receivedAtMs", r.receivedAtMs)
                )
            }
            prefs.edit { putString(KEY_RECEIPTS, arr.toString()) }
            _receipts.value = next
        }
    }

    private fun loadReceiptsLocked(): Map<String, DeliveryReceipt> {
        val raw = prefs.getString(KEY_RECEIPTS, null) ?: return emptyMap()
        return runCatching {
            val arr = JSONArray(raw)
            (0 until arr.length()).map { i ->
                val o = arr.getJSONObject(i)
                DeliveryReceipt(
                    incidentId = o.getString("incidentId"),
                    source = o.optString("source"),
                    mode = AlertMode.fromWire(o.optString("mode")) ?: AlertMode.NOTIFICATION,
                    alarm = o.optString("alarm"),
                    fullScreenAllowed = o.optBoolean("fullScreenAllowed"),
                    notificationsEnabled = o.optBoolean("notificationsEnabled"),
                    sound = o.optString("sound"),
                    channel = o.optString("channel"),
                    os = o.optString("os"),
                    receivedAtMs = o.optLong("receivedAtMs")
                )
            }.associateBy { it.incidentId }
        }.getOrElse { emptyMap() }
    }

    // Settings

    fun getSettings(): RingOpsSettings = _settings.value

    fun updateSettings(transform: (RingOpsSettings) -> RingOpsSettings): RingOpsSettings {
        synchronized(lock) {
            val next = transform(loadSettingsLocked())
            prefs.edit {
                putString(KEY_SERVER_URL, next.serverUrl)
                putString(KEY_DEVICE_KEY, next.deviceKey)
                putString(KEY_FCM_TOKEN, next.fcmToken)
                putBoolean(KEY_ENCRYPTION_ENABLED, next.encryptionEnabled)
                putString(KEY_ENCRYPTION_ALG, next.encryptionAlgorithm.name)
                putString(KEY_ENCRYPTION_KEY, next.encryptionKey)
                putBoolean("autoUpgrade", next.autoUpgrade)
                putString("muteDeadlines", JSONObject(next.mutes).toString())
                putBoolean(KEY_READ_ALOUD, next.readAloudOnAcknowledge)
            }
            _settings.value = next
            return next
        }
    }

    private fun loadSettingsLocked(): RingOpsSettings {
        var deviceKey = prefs.getString(KEY_DEVICE_KEY, null)
        if (deviceKey.isNullOrBlank()) {
            deviceKey = generateDeviceKey()
            prefs.edit { putString(KEY_DEVICE_KEY, deviceKey) }
        }
        val alg = runCatching { EncryptionAlgorithm.valueOf(prefs.getString(KEY_ENCRYPTION_ALG, null) ?: "") }
            .getOrDefault(EncryptionAlgorithm.AES_CBC)
        return RingOpsSettings(
            serverUrl = RingOpsSettings.canonicalServerUrl(
                prefs.getString(KEY_SERVER_URL, null) ?: RingOpsSettings.DEFAULT_SERVER_URL
            ),
            deviceKey = deviceKey,
            fcmToken = prefs.getString(KEY_FCM_TOKEN, "") ?: "",
            encryptionEnabled = prefs.getBoolean(KEY_ENCRYPTION_ENABLED, false),
            encryptionAlgorithm = alg,
            encryptionKey = prefs.getString(KEY_ENCRYPTION_KEY, "") ?: "",
            autoUpgrade = prefs.getBoolean("autoUpgrade", true),
            mutes = JSONObject(prefs.getString("muteDeadlines", "{}") ?: "{}").let { json ->
                json.keys().asSequence().associateWith { json.optLong(it) }
                    .filterValues { it > System.currentTimeMillis() }
            },
            readAloudOnAcknowledge = prefs.getBoolean(KEY_READ_ALOUD, true)
        )
    }

    // Alerts persistence

    private fun loadAlertsLocked(): List<RingOpsAlert> {
        val raw = prefs.getString(KEY_ALERTS, null) ?: return emptyList()
        return runCatching {
            val arr = JSONArray(raw)
            (0 until arr.length()).map { i ->
                val o = arr.getJSONObject(i)
                RingOpsAlert(
                    id = o.getString("id"),
                    incidentId = o.optString("incidentId", o.getString("id")),
                    title = o.optString("title", "Captern"),
                    subtitle = o.optStringOrNull("subtitle"),
                    body = o.optString("body", ""),
                    mode = AlertMode.fromWire(o.optString("mode")) ?: AlertMode.NOTIFICATION,
                    level = AlertLevel.fromWire(o.optString("level")) ?: AlertLevel.ACTIVE,
                    volume = o.optDouble("volume", 1.0).toFloat(),
                    sound = o.optString("sound", "chime"),
                    group = o.optStringOrNull("group"),
                    caller = o.optStringOrNull("caller"),
                    url = o.optStringOrNull("url"),
                    copyText = o.optStringOrNull("copyText"),
                    autoCopy = o.optBoolean("autoCopy", false),
                    ackUrl = o.optStringOrNull("ackUrl"),
                    snoozeSeconds = o.optInt("snoozeSeconds", 300),
                    tts = o.optStringOrNull("tts"),
                    createdAtMs = o.optLong("createdAtMs", System.currentTimeMillis()),
                    acknowledgedAtMs = o.optLongOrNull("acknowledgedAtMs"),
                    snoozedUntilMs = o.optLongOrNull("snoozedUntilMs")
                )
            }.sortedByDescending { it.createdAtMs }
        }.getOrElse { emptyList() }
    }

    private fun saveAlertsLocked(alerts: List<RingOpsAlert>) {
        val arr = JSONArray()
        for (a in alerts) {
            arr.put(
                JSONObject().apply {
                    put("id", a.id)
                    put("incidentId", a.incidentId)
                    put("title", a.title)
                    put("subtitle", a.subtitle ?: JSONObject.NULL)
                    put("body", a.body)
                    put("mode", a.mode.wireValue)
                    put("level", a.level.wireValue)
                    put("volume", a.volume.toDouble())
                    put("sound", a.sound)
                    put("group", a.group ?: JSONObject.NULL)
                    put("caller", a.caller ?: JSONObject.NULL)
                    put("url", a.url ?: JSONObject.NULL)
                    put("copyText", a.copyText ?: JSONObject.NULL)
                    put("autoCopy", a.autoCopy)
                    put("ackUrl", a.ackUrl ?: JSONObject.NULL)
                    put("snoozeSeconds", a.snoozeSeconds)
                    put("tts", a.tts ?: JSONObject.NULL)
                    put("createdAtMs", a.createdAtMs)
                    put("acknowledgedAtMs", a.acknowledgedAtMs ?: JSONObject.NULL)
                    put("snoozedUntilMs", a.snoozedUntilMs ?: JSONObject.NULL)
                }
            )
        }
        prefs.edit { putString(KEY_ALERTS, arr.toString()) }
    }

    private fun JSONObject.optStringOrNull(key: String): String? =
        if (isNull(key)) null else optString(key).takeIf { it.isNotBlank() }

    private fun JSONObject.optLongOrNull(key: String): Long? =
        if (has(key) && !isNull(key)) getLong(key) else null

    companion object {
        private const val PREFS_NAME = "ringops_store"
        private const val MAX_ALERTS = 250
        private const val MAX_RECEIPTS = 50
        private const val KEY_ALERTS = "alerts_json"
        private const val KEY_RECEIPTS = "receipts_json"
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_DEVICE_KEY = "device_key"
        private const val KEY_FCM_TOKEN = "fcm_token"
        private const val KEY_ENCRYPTION_ENABLED = "encryption_enabled"
        private const val KEY_ENCRYPTION_ALG = "encryption_alg"
        private const val KEY_ENCRYPTION_KEY = "encryption_key"
        private const val KEY_READ_ALOUD = "auto_speak"
        private const val KEY_ONBOARDING_DONE = "onboarding_done"
        private const val KEY_NOTIFICATION_ASKED = "notification_permission_asked"

        fun generateDeviceKey(): String {
            val alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"
            val rng = SecureRandom()
            return buildString(22) {
                repeat(22) { append(alphabet[rng.nextInt(alphabet.length)]) }
            }
        }
    }
}
