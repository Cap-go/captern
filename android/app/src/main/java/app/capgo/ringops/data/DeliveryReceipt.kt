package app.capgo.ringops.data

import org.json.JSONObject

/** Whether Do Not Disturb lets an alarm-category notification make sound. */
enum class DndState { OFF, ALLOWS_ALARMS, BLOCKS_ALARMS }

/**
 * What decides whether an alarm or call page can ring out loud on this phone.
 * Read from the system when a page arrives and when the Setup tab is shown.
 */
data class Readiness(
    val notificationsEnabled: Boolean,
    val alarmChannelEnabled: Boolean,
    val callChannelEnabled: Boolean,
    val fullScreenAllowed: Boolean,
    val alarmVolume: Int,
    val alarmVolumeMax: Int,
    val dnd: DndState,
    val batteryUnrestricted: Boolean
) {
    val alarmVolumePercent: Int
        get() = if (alarmVolumeMax <= 0) 0 else (alarmVolume * 100 / alarmVolumeMax)
}

/**
 * What the phone did with a page. Kept on the phone for the incident screen and sent to
 * the relay (`POST /receipt/:incident_id`) so the web ring test page can show how a page
 * was delivered.
 */
data class DeliveryReceipt(
    val incidentId: String,
    val source: String,
    val mode: AlertMode,
    /** `scheduled` when the page rang as an alarm, otherwise `skipped: <reason>`. */
    val alarm: String,
    val fullScreenAllowed: Boolean,
    val notificationsEnabled: Boolean,
    val sound: String,
    val channel: String,
    val os: String,
    val receivedAtMs: Long
) {
    val rangAsAlarm: Boolean
        get() = alarm == RANG_AS_ALARM

    /** One sentence for the incident screen. */
    val deliveredAs: String
        get() = when {
            alarm == "muted" -> "Muted on this phone"
            !mode.rings -> "Notification"
            rangAsAlarm && fullScreenAllowed -> "Alarm on the lock screen. Rings when the phone is on silent."
            rangAsAlarm -> "Alarm as a banner. Allow full-screen alerts in Setup to show it on the lock screen."
            else -> "Notification only. ${problem ?: ""}".trim()
        }

    /** Why an alarm or call page did not ring, with the fix. Null when it rang. */
    val problem: String?
        get() = when (alarm) {
            "muted" -> "Muted on this phone."
            SKIPPED_NOTIFICATIONS_OFF -> "Notifications are off for Captern. Turn them on in Setup, then test again."
            SKIPPED_CHANNEL_OFF -> "The ${if (mode == AlertMode.CALL) "Call pages" else "Alarm pages"} notification category is off or silent. Turn it on in Setup, then test again."
            SKIPPED_VOLUME_ZERO -> "The alarm volume is at zero. Turn it up in Setup, then test again."
            SKIPPED_DND -> "Do Not Disturb blocks alarms. Allow alarms in Do Not Disturb, then test again."
            else -> null
        }

    /** Body of `POST /receipt/:incident_id`. Field names match the iOS app and the relay. */
    fun toRequestJson(deviceKey: String, sentAtMs: Long): JSONObject =
        JSONObject().apply {
            put("device_key", deviceKey)
            put("source", source)
            put("mode", mode.wireValue)
            put("alarm", alarm)
            put("alarm_auth_here", if (fullScreenAllowed) "full_screen_allowed" else "full_screen_denied")
            put("alarm_auth_app", if (notificationsEnabled) "notifications_allowed" else "notifications_denied")
            put("sound", sound)
            put("interruption", channel)
            put("os", os)
            put("phone_received_at", receivedAtMs.toString())
            put("phone_sent_at", sentAtMs.toString())
        }

    companion object {
        /**
         * The relay and its test page treat `scheduled` as "rang as a system alarm"
         * (the AlarmKit outcome on iOS). Android reports the same value when the page
         * rang on the alarm stream, which silent mode does not mute.
         */
        const val RANG_AS_ALARM = "scheduled"
        const val SKIPPED_NOTIFICATIONS_OFF = "skipped: notifications_off"
        const val SKIPPED_CHANNEL_OFF = "skipped: alarm_channel_off"
        const val SKIPPED_VOLUME_ZERO = "skipped: alarm_volume_zero"
        const val SKIPPED_DND = "skipped: do_not_disturb"

        fun alarmOutcome(mode: AlertMode, readiness: Readiness): String = when {
            !mode.rings -> "skipped: mode ${mode.wireValue}"
            !readiness.notificationsEnabled -> SKIPPED_NOTIFICATIONS_OFF
            !(if (mode == AlertMode.CALL) readiness.callChannelEnabled else readiness.alarmChannelEnabled) -> SKIPPED_CHANNEL_OFF
            readiness.alarmVolume <= 0 -> SKIPPED_VOLUME_ZERO
            readiness.dnd == DndState.BLOCKS_ALARMS -> SKIPPED_DND
            else -> RANG_AS_ALARM
        }

        fun build(
            alert: RingOpsAlert,
            readiness: Readiness,
            channel: String,
            os: String,
            receivedAtMs: Long,
            source: String = "fcm"
        ): DeliveryReceipt = DeliveryReceipt(
            incidentId = alert.incidentId,
            source = source,
            mode = alert.mode,
            alarm = if (channel == "muted") "muted" else alarmOutcome(alert.mode, readiness),
            fullScreenAllowed = readiness.fullScreenAllowed,
            notificationsEnabled = readiness.notificationsEnabled,
            sound = if (channel == "muted") "none" else alert.sound,
            channel = channel,
            os = os,
            receivedAtMs = receivedAtMs
        )
    }
}

/** URLs and snippets shown on the Integrate and Setup tabs. */
object RelayUrls {
    fun pushUrl(baseUrl: String, deviceKey: String): String = "$baseUrl/$deviceKey"

    fun testPageUrl(baseUrl: String, deviceKey: String, mode: AlertMode): String =
        "$baseUrl/test/$deviceKey?mode=${mode.wireValue}"

    fun quickTestUrl(baseUrl: String, deviceKey: String): String =
        "${pushUrl(baseUrl, deviceKey)}/Database%20down/Primary%20is%20not%20responding?mode=alarm"

    fun curlCommand(baseUrl: String, deviceKey: String): String =
        """
        curl -X POST $baseUrl/push \
          -H 'Content-Type: application/json' \
          -d '{
            "device_key": "$deviceKey",
            "title": "Database down",
            "body": "Primary is not responding",
            "mode": "alarm",
            "incident_id": "db-primary-1"
          }'
        """.trimIndent()

    fun receiptUrl(baseUrl: String, incidentId: String): String =
        "$baseUrl/receipt/${encodePathSegment(incidentId)}"

    fun ackUrl(baseUrl: String, incidentId: String): String =
        "$baseUrl/ack/${encodePathSegment(incidentId)}"

    fun encodePathSegment(value: String): String =
        java.net.URLEncoder.encode(value, "UTF-8").replace("+", "%20")
}
