package app.capgo.ringops.data

enum class AlertMode(val wireValue: String, val displayName: String) {
    NOTIFICATION("notification", "Notification"),
    ALARM("alarm", "Alarm"),
    CALL("call", "Incoming Call");

    companion object {
        fun fromWire(value: String?): AlertMode? =
            entries.firstOrNull { it.wireValue.equals(value?.trim(), ignoreCase = true) }
    }
}

enum class AlertLevel(val wireValue: String, val displayName: String) {
    CRITICAL("critical", "Critical"),
    TIME_SENSITIVE("timeSensitive", "Time Sensitive"),
    ACTIVE("active", "Active"),
    PASSIVE("passive", "Passive");

    companion object {
        fun fromWire(value: String?): AlertLevel? {
            val clean = value?.trim()?.lowercase() ?: return null
            return when (clean) {
                "critical" -> CRITICAL
                "timesensitive", "time-sensitive" -> TIME_SENSITIVE
                "active" -> ACTIVE
                "passive" -> PASSIVE
                else -> null
            }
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
    val repeatSeconds: Int = 60,
    val snoozeSeconds: Int = 300,
    val tts: String? = null,
    val createdAtMs: Long = System.currentTimeMillis(),
    val acknowledgedAtMs: Long? = null
) {
    val isAcknowledged: Boolean
        get() = acknowledgedAtMs != null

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
    val serverUrl: String = "https://ringops-relay.capgo.app",
    val deviceKey: String = "",
    val fcmToken: String = "",
    val defaultSound: String = "siren",
    val selfHostedStreamEnabled: Boolean = false,
    val encryptionEnabled: Boolean = false,
    val encryptionAlgorithm: EncryptionAlgorithm = EncryptionAlgorithm.AES_CBC,
    val encryptionKey: String = "",
    val autoSpeakOnAnswer: Boolean = true
)

object RingOpsSounds {
    val availableSounds = listOf(
        "siren",
        "alarm_urgent",
        "ringtone_classic",
        "ringtone_modern",
        "pager_beep",
        "chime"
    )
}
