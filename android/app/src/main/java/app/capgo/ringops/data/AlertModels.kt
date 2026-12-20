package app.capgo.ringops.data

enum class AlertMode(val wireValue: String, val displayName: String, val shortName: String) {
    NOTIFICATION("notification", "Notification", "Notification"),
    ALARM("alarm", "Alarm", "Alarm"),
    CALL("call", "Incoming call", "Call");

    val rings: Boolean
        get() = this == ALARM || this == CALL

    companion object {
        fun fromWire(value: String?): AlertMode? =
            entries.firstOrNull { it.wireValue.equals(value?.trim(), ignoreCase = true) }
    }
}

enum class AlertLevel(val wireValue: String) {
    CRITICAL("critical"),
    TIME_SENSITIVE("timeSensitive"),
    ACTIVE("active"),
    PASSIVE("passive");

    companion object {
        fun fromWire(value: String?): AlertLevel? =
            when (value?.trim()?.lowercase()) {
                "critical" -> CRITICAL
                "timesensitive", "time-sensitive" -> TIME_SENSITIVE
                "active" -> ACTIVE
                "passive" -> PASSIVE
                else -> null
            }
    }
}

enum class EncryptionAlgorithm(val displayName: String) {
    AES_CBC("AES-CBC"),
    AES_GCM("AES-GCM")
}

data class RingOpsAlert(
    val id: String,
    val incidentId: String,
    val title: String,
    val subtitle: String? = null,
    val body: String,
    val mode: AlertMode = AlertMode.NOTIFICATION,
    val level: AlertLevel = AlertLevel.ACTIVE,
    val volume: Float = 1.0f,
    val sound: String = "chime",
    val caller: String? = null,
    val group: String? = null,
    val url: String? = null,
    val copyText: String? = null,
    val autoCopy: Boolean = false,
    val ackUrl: String? = null,
    val snoozeSeconds: Int = 300,
    val tts: String? = null,
    val createdAtMs: Long = System.currentTimeMillis(),
    val acknowledgedAtMs: Long? = null,
    val snoozedUntilMs: Long? = null
) {
    val muteSource: String?
        get() = group?.trim()?.takeIf { it.isNotEmpty() }?.let { "Group · $it" }
            ?: caller?.trim()?.takeIf { it.isNotEmpty() }?.let { "Caller · $it" }

    val isAcknowledged: Boolean
        get() = acknowledgedAtMs != null

    /** Test pages sent by the relay's `/test` endpoint use `test-` incident IDs. */
    val isTest: Boolean
        get() = incidentId.startsWith("test-")

    /** Snoozed and waiting to ring again. A snooze lost to a reboot no longer counts. */
    val isSnoozed: Boolean
        get() = !isAcknowledged && (snoozedUntilMs ?: 0L) > System.currentTimeMillis()

    val snoozeMinutes: Int
        get() = (snoozeSeconds / 60).coerceAtLeast(1)

    val spokenSummary: String
        get() {
            if (!tts.isNullOrBlank() && tts != "1" && !tts.equals("true", ignoreCase = true)) {
                return tts
            }
            return listOfNotNull(
                title.takeIf { it.isNotBlank() },
                subtitle?.takeIf { it.isNotBlank() },
                body.takeIf { it.isNotBlank() }
            ).joinToString(". ")
        }
}

data class RingOpsSettings(
    val serverUrl: String = DEFAULT_SERVER_URL,
    val deviceKey: String = "",
    val fcmToken: String = "",
    val encryptionEnabled: Boolean = false,
    val encryptionAlgorithm: EncryptionAlgorithm = EncryptionAlgorithm.AES_CBC,
    val encryptionKey: String = "",
    val readAloudOnAcknowledge: Boolean = true,
    val autoUpgrade: Boolean = true,
    val mutes: Map<String, Long> = emptyMap()
) {
    fun isMuted(alert: RingOpsAlert, now: Long = System.currentTimeMillis()): Boolean =
        (mutes[""] ?: 0L) > now || (alert.muteSource?.let { mutes[it] } ?: 0L) > now

    /** Server URL without trailing slashes or spaces. */
    val baseUrl: String
        get() = serverUrl.trim().trimEnd('/')

    companion object {
        const val DEFAULT_SERVER_URL = "https://api.captern.app"

        fun canonicalServerUrl(value: String): String = when (value.trim().trimEnd('/').lowercase()) {
            "https://api.ringops.link", "https://ringops-relay.capgo.app", DEFAULT_SERVER_URL -> DEFAULT_SERVER_URL
            else -> value
        }
    }
}

object RingOpsSounds {
    val available = listOf(
        "siren",
        "alarm_urgent",
        "ringtone_classic",
        "ringtone_modern",
        "pager_beep",
        "chime"
    )

    fun displayName(raw: String): String =
        raw.replace('_', ' ').replaceFirstChar { it.uppercase() }
}
