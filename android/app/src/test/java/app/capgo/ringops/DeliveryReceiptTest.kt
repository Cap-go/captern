package app.capgo.ringops

import app.capgo.ringops.data.AlertMode
import app.capgo.ringops.data.DeliveryReceipt
import app.capgo.ringops.data.DndState
import app.capgo.ringops.data.Readiness
import app.capgo.ringops.data.RelayUrls
import app.capgo.ringops.data.RingOpsAlert
import app.capgo.ringops.data.RingOpsSettings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DeliveryReceiptTest {
    @Test fun canonicalHostedRelayOnly() {
        for (old in listOf("https://api.ringops.link/", "https://ringops-relay.capgo.app")) {
            assertEquals("https://api.captern.app", RingOpsSettings.canonicalServerUrl(old))
        }
        for (custom in listOf("https://api.ringops.link/relay", "https://api.ringops.link.example.org")) {
            assertEquals(custom, RingOpsSettings.canonicalServerUrl(custom))
        }
    }

    private val ready = Readiness(
        notificationsEnabled = true,
        alarmChannelEnabled = true,
        callChannelEnabled = true,
        fullScreenAllowed = true,
        alarmVolume = 5,
        alarmVolumeMax = 7,
        dnd = DndState.OFF,
        batteryUnrestricted = false
    )

    private val alarm = RingOpsAlert(
        id = "test-1",
        incidentId = "test-1",
        title = "Captern test alarm",
        body = "Test page",
        mode = AlertMode.ALARM,
        sound = "siren"
    )

    @Test
    fun ringsAsAlarmWhenEverythingAllowsIt() {
        assertEquals("scheduled", DeliveryReceipt.alarmOutcome(AlertMode.ALARM, ready))
        assertEquals("scheduled", DeliveryReceipt.alarmOutcome(AlertMode.CALL, ready.copy(dnd = DndState.ALLOWS_ALARMS)))
        // Full-screen only changes how it looks, not whether it rings.
        assertEquals("scheduled", DeliveryReceipt.alarmOutcome(AlertMode.ALARM, ready.copy(fullScreenAllowed = false)))
    }

    @Test
    fun reportsWhyAPageDidNotRing() {
        assertEquals("skipped: mode notification", DeliveryReceipt.alarmOutcome(AlertMode.NOTIFICATION, ready))
        assertEquals(DeliveryReceipt.SKIPPED_NOTIFICATIONS_OFF, DeliveryReceipt.alarmOutcome(AlertMode.ALARM, ready.copy(notificationsEnabled = false)))
        assertEquals(DeliveryReceipt.SKIPPED_CHANNEL_OFF, DeliveryReceipt.alarmOutcome(AlertMode.ALARM, ready.copy(alarmChannelEnabled = false)))
        assertEquals(DeliveryReceipt.SKIPPED_CHANNEL_OFF, DeliveryReceipt.alarmOutcome(AlertMode.CALL, ready.copy(callChannelEnabled = false)))
        // Turning off the Call pages category does not stop alarm pages.
        assertEquals("scheduled", DeliveryReceipt.alarmOutcome(AlertMode.ALARM, ready.copy(callChannelEnabled = false)))
        assertEquals(DeliveryReceipt.SKIPPED_VOLUME_ZERO, DeliveryReceipt.alarmOutcome(AlertMode.ALARM, ready.copy(alarmVolume = 0)))
        assertEquals(DeliveryReceipt.SKIPPED_DND, DeliveryReceipt.alarmOutcome(AlertMode.CALL, ready.copy(dnd = DndState.BLOCKS_ALARMS)))
    }

    @Test
    fun buildsTheRelayReceiptBody() {
        val receipt = DeliveryReceipt.build(
            alert = alarm,
            readiness = ready.copy(fullScreenAllowed = false),
            channel = "pages_alarm",
            os = "Android 16 (API 36)",
            receivedAtMs = 1_765_000_000_123
        )
        assertTrue(receipt.rangAsAlarm)
        assertNull(receipt.problem)

        val json = receipt.toRequestJson(deviceKey = "devKey123", sentAtMs = 1_765_000_000_456)
        assertEquals("devKey123", json.getString("device_key"))
        assertEquals("fcm", json.getString("source"))
        assertEquals("alarm", json.getString("mode"))
        assertEquals("scheduled", json.getString("alarm"))
        assertEquals("full_screen_denied", json.getString("alarm_auth_here"))
        assertEquals("notifications_allowed", json.getString("alarm_auth_app"))
        assertEquals("siren", json.getString("sound"))
        assertEquals("pages_alarm", json.getString("interruption"))
        assertEquals("Android 16 (API 36)", json.getString("os"))
        assertEquals("1765000000123", json.getString("phone_received_at"))
        assertEquals("1765000000456", json.getString("phone_sent_at"))
    }

    @Test
    fun explainsANotificationOnlyDelivery() {
        val receipt = DeliveryReceipt.build(alarm, ready.copy(alarmVolume = 0), "pages_alarm", "Android 15", 1L)
        assertFalse(receipt.rangAsAlarm)
        assertTrue(receipt.deliveredAs.startsWith("Notification only."))
        assertTrue(receipt.problem!!.contains("alarm volume"))
    }

    @Test
    fun buildsRelayUrls() {
        val base = "https://api.captern.app"
        assertEquals("https://api.captern.app/abc", RelayUrls.pushUrl(base, "abc"))
        assertEquals("https://api.captern.app/test/abc?mode=call", RelayUrls.testPageUrl(base, "abc", AlertMode.CALL))
        assertEquals("https://api.captern.app/receipt/inc%201%2F2", RelayUrls.receiptUrl(base, "inc 1/2"))
        assertEquals("https://api.captern.app/ack/db-primary-1", RelayUrls.ackUrl(base, "db-primary-1"))
        assertTrue(RelayUrls.curlCommand(base, "abc").contains("\"device_key\": \"abc\""))
    }
}
