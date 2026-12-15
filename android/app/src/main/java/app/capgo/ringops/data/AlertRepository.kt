package app.capgo.ringops.data

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject
import java.security.SecureRandom

class AlertRepository(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val lock = Any()

    private val _alerts = MutableStateFlow(loadAlertsLocked())
    val alerts: StateFlow<List<RingOpsAlert>> = _alerts.asStateFlow()

    private val _settings = MutableStateFlow(loadSettingsLocked())
    val settings: StateFlow<RingOpsSettings> = _settings.asStateFlow()

    fun appendAlert(alert: RingOpsAlert) {
        synchronized(lock) {
            val list = loadAlertsLocked().filterNot { it.id == alert.id }.toMutableList()
            list.add(0, alert)
            val trimmed = list.sortedByDescending { it.createdAtMs }.take(250)
            saveAlertsLocked(trimmed)
            _alerts.value = trimmed
        }
    }

    fun deleteAlert(idOrIncidentId: String) {
        synchronized(lock) {
            val filtered = loadAlertsLocked().filterNot {
                it.id == idOrIncidentId || it.incidentId == idOrIncidentId
            }
            saveAlertsLocked(filtered)
            _alerts.value = filtered
        }
    }

    fun acknowledgeAlert(idOrIncidentId: String): RingOpsAlert? {
        synchronized(lock) {
            var updated: RingOpsAlert? = null
            val list = loadAlertsLocked().map { item ->
                if (item.id == idOrIncidentId || item.incidentId == idOrIncidentId) {
                    val acked = item.copy(acknowledgedAtMs = System.currentTimeMillis())
                    updated = acked
                    acked
                } else {
                    item
                }
            }
            saveAlertsLocked(list)
            _alerts.value = list
            return updated
        }
    }

    fun clearAlerts() {
        synchronized(lock) {
            saveAlertsLocked(emptyList())
            _alerts.value = emptyList()
        }
    }

    fun findAlert(idOrIncidentId: String): RingOpsAlert? =
        _alerts.value.firstOrNull { it.id == idOrIncidentId || it.incidentId == idOrIncidentId }

    fun getSettings(): RingOpsSettings = _settings.value

    fun updateSettings(transform: (RingOpsSettings) -> RingOpsSettings): RingOpsSettings {
        synchronized(lock) {
            val next = transform(loadSettingsLocked())
            saveSettingsLocked(next)
            _settings.value = next
            return next
        }
    }

    fun regenerateDeviceKey(): RingOpsSettings =
        updateSettings { it.copy(deviceKey = generateDeviceKey()) }

    private fun loadAlertsLocked(): List<RingOpsAlert> {
        val raw = prefs.getString(KEY_ALERTS, null) ?: return emptyList()
        return runCatching {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val o = arr.getJSONObject(i)
                    add(
                        RingOpsAlert(
                            id = o.getString("id"),
                            incidentId = o.optString("incidentId", o.getString("id")),
                            title = o.optString("title", "RingOps"),
                            subtitle = o.optString("subtitle").takeIf { it.isNotBlank() },
                            body = o.optString("body", ""),
                            mode = AlertMode.fromWire(o.optString("mode")) ?: AlertMode.NOTIFICATION,
                            level = AlertLevel.fromWire(o.optString("level")) ?: AlertLevel.ACTIVE,
                            volume = o.optDouble("volume", 1.0).toFloat(),
                            sound = o.optString("sound", "chime"),
                            caller = o.optString("caller").takeIf { it.isNotBlank() },
                            group = o.optString("group").takeIf { it.isNotBlank() },
                            url = o.optString("url").takeIf { it.isNotBlank() },
                            copyText = o.optString("copyText").takeIf { it.isNotBlank() },
                            autoCopy = o.optBoolean("autoCopy", false),
                            ackUrl = o.optString("ackUrl").takeIf { it.isNotBlank() },
                            repeatSeconds = o.optInt("repeatSeconds", 60),
                            snoozeSeconds = o.optInt("snoozeSeconds", 300),
                            tts = o.optString("tts").takeIf { it.isNotBlank() },
                            createdAtMs = o.optLong("createdAtMs", System.currentTimeMillis()),
                            acknowledgedAtMs = if (o.has("acknowledgedAtMs") && !o.isNull("acknowledgedAtMs")) {
                                o.getLong("acknowledgedAtMs")
                            } else {
                                null
                            }
                        )
                    )
                }
            }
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
                    put("caller", a.caller ?: JSONObject.NULL)
                    put("group", a.group ?: JSONObject.NULL)
                    put("url", a.url ?: JSONObject.NULL)
                    put("copyText", a.copyText ?: JSONObject.NULL)
                    put("autoCopy", a.autoCopy)
                    put("ackUrl", a.ackUrl ?: JSONObject.NULL)
                    put("repeatSeconds", a.repeatSeconds)
                    put("snoozeSeconds", a.snoozeSeconds)
                    put("tts", a.tts ?: JSONObject.NULL)
                    put("createdAtMs", a.createdAtMs)
                    put("acknowledgedAtMs", a.acknowledgedAtMs ?: JSONObject.NULL)
                }
            )
        }
        prefs.edit().putString(KEY_ALERTS, arr.toString()).apply()
    }

    private fun loadSettingsLocked(): RingOpsSettings {
        var deviceKey = prefs.getString(KEY_DEVICE_KEY, null)
        if (deviceKey.isNullOrBlank()) {
            deviceKey = generateDeviceKey()
            prefs.edit().putString(KEY_DEVICE_KEY, deviceKey).apply()
        }
        val algName = prefs.getString(KEY_ENCRYPTION_ALG, EncryptionAlgorithm.AES_CBC.name)
        val alg = runCatching { EncryptionAlgorithm.valueOf(algName ?: "") }
            .getOrDefault(EncryptionAlgorithm.AES_CBC)
        return RingOpsSettings(
            serverUrl = prefs.getString(KEY_SERVER_URL, "https://ringops-relay.capgo.app")
                ?: "https://ringops-relay.capgo.app",
            deviceKey = deviceKey,
            fcmToken = prefs.getString(KEY_FCM_TOKEN, "") ?: "",
            defaultSound = prefs.getString(KEY_DEFAULT_SOUND, "siren") ?: "siren",
            selfHostedStreamEnabled = prefs.getBoolean(KEY_SELF_HOSTED_STREAM, false),
            encryptionEnabled = prefs.getBoolean(KEY_ENCRYPTION_ENABLED, false),
            encryptionAlgorithm = alg,
            encryptionKey = prefs.getString(KEY_ENCRYPTION_KEY, "") ?: "",
            autoSpeakOnAnswer = prefs.getBoolean(KEY_AUTO_SPEAK, true)
        )
    }

    private fun saveSettingsLocked(settings: RingOpsSettings) {
        prefs.edit()
            .putString(KEY_SERVER_URL, settings.serverUrl)
            .putString(KEY_DEVICE_KEY, settings.deviceKey)
            .putString(KEY_FCM_TOKEN, settings.fcmToken)
            .putString(KEY_DEFAULT_SOUND, settings.defaultSound)
            .putBoolean(KEY_SELF_HOSTED_STREAM, settings.selfHostedStreamEnabled)
            .putBoolean(KEY_ENCRYPTION_ENABLED, settings.encryptionEnabled)
            .putString(KEY_ENCRYPTION_ALG, settings.encryptionAlgorithm.name)
            .putString(KEY_ENCRYPTION_KEY, settings.encryptionKey)
            .putBoolean(KEY_AUTO_SPEAK, settings.autoSpeakOnAnswer)
            .apply()
    }

    companion object {
        private const val PREFS_NAME = "ringops_store"
        private const val KEY_ALERTS = "alerts_json"
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_DEVICE_KEY = "device_key"
        private const val KEY_FCM_TOKEN = "fcm_token"
        private const val KEY_DEFAULT_SOUND = "default_sound"
        private const val KEY_SELF_HOSTED_STREAM = "self_hosted_stream"
        private const val KEY_ENCRYPTION_ENABLED = "encryption_enabled"
        private const val KEY_ENCRYPTION_ALG = "encryption_alg"
        private const val KEY_ENCRYPTION_KEY = "encryption_key"
        private const val KEY_AUTO_SPEAK = "auto_speak"

        fun generateDeviceKey(): String {
            val alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"
            val rng = SecureRandom()
            return buildString(22) {
                repeat(22) {
                    append(alphabet[rng.nextInt(alphabet.length)])
                }
            }
        }
    }
}
