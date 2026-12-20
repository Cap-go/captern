package app.capgo.ringops

import app.capgo.ringops.data.AlertLevel
import app.capgo.ringops.data.AlertMode
import app.capgo.ringops.data.BarkPayloadParser
import app.capgo.ringops.data.EncryptionAlgorithm
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BarkPayloadParserTest {
    @Test
    fun timedMutesIsolateGroupsAndCallers() {
        val page = BarkPayloadParser.parseMap(mapOf("group" to " staging ", "caller" to "Grafana", "mode" to "alarm"))
        val prod = page.copy(group = "production")
        val caller = page.copy(group = null)
        val anonymous = page.copy(group = " ", caller = null)
        val settings = app.capgo.ringops.data.RingOpsSettings(mutes = mapOf(page.muteSource!! to 200L))
        assertTrue(settings.isMuted(page, 100))
        assertFalse(settings.isMuted(prod, 100))
        assertFalse(settings.isMuted(caller, 100))
        assertFalse(settings.isMuted(anonymous, 100))
        assertFalse(settings.isMuted(page, 200))
        val both = settings.copy(mutes = settings.mutes + ("" to 150L))
        assertTrue(both.isMuted(anonymous, 100))
        assertFalse(both.isMuted(prod, 150))
        assertTrue(both.isMuted(page, 150))
        assertTrue(settings.copy(mutes = mapOf(caller.muteSource!! to 300L)).isMuted(caller, 100))
    }


    @Test
    fun infersModeAndLevelCorrectly() {
        assertEquals(AlertMode.NOTIFICATION, BarkPayloadParser.inferMode(null, null, null))
        assertEquals(AlertMode.CALL, BarkPayloadParser.inferMode(null, "1", null))
        assertEquals(AlertMode.ALARM, BarkPayloadParser.inferMode(null, null, "critical"))
        assertEquals(AlertMode.ALARM, BarkPayloadParser.inferMode("alarm", "1", "active"))
        assertEquals(AlertMode.NOTIFICATION, BarkPayloadParser.inferMode("notification", "1", "critical"))
        assertEquals(AlertLevel.TIME_SENSITIVE, BarkPayloadParser.normalizeLevel("timeSensitive", AlertMode.NOTIFICATION))
    }

    @Test
    fun normalizesBarkVolumeScale() {
        assertEquals(1.0f, BarkPayloadParser.normalizeVolume(null), 0.001f)
        assertEquals(0.0f, BarkPayloadParser.normalizeVolume("0"), 0.001f)
        assertEquals(0.5f, BarkPayloadParser.normalizeVolume("5"), 0.001f)
        assertEquals(1.0f, BarkPayloadParser.normalizeVolume("10"), 0.001f)
        assertEquals(0.75f, BarkPayloadParser.normalizeVolume("0.75"), 0.001f)
    }

    @Test
    fun parsesRelayFcmDataPayload() {
        // Shape built by server/src/fcm.ts buildFcmPayload: every value is a string.
        val alert = BarkPayloadParser.parseMap(
            mapOf(
                "id" to "test-abc123",
                "incident_id" to "test-abc123",
                "title" to "Captern test call",
                "body" to "Test page from your Captern setup.",
                "mode" to "call",
                "level" to "critical",
                "volume" to "10",
                "sound" to "ringtone_classic",
                "call" to "1",
                "repeat" to "60",
                "snooze" to "300",
                "isArchive" to "1",
                "autoCopy" to "0",
                "delete" to "0",
                "timestamp" to "1765000000",
                "caller" to "Captern test",
                "ack_url" to "https://hooks.example.com/ack",
                "url" to "https://runbooks.example.com/db",
                "tts" to "This is a Captern test call."
            )
        )
        assertEquals("test-abc123", alert.incidentId)
        assertEquals(AlertMode.CALL, alert.mode)
        assertEquals(AlertLevel.CRITICAL, alert.level)
        assertEquals(1.0f, alert.volume, 0.001f)
        assertEquals("ringtone_classic", alert.sound)
        assertEquals("Captern test", alert.caller)
        assertEquals("https://hooks.example.com/ack", alert.ackUrl)
        assertEquals("https://runbooks.example.com/db", alert.url)
        assertEquals(5, alert.snoozeMinutes)
        assertEquals("This is a Captern test call.", alert.spokenSummary)
        assertTrue(alert.isTest)
        assertFalse(alert.autoCopy)
    }

    @Test
    fun fillsDefaultsForMinimalPayload() {
        val alert = BarkPayloadParser.parseMap(mapOf("body" to "Disk 91% full", "level" to "critical"))
        assertEquals(AlertMode.ALARM, alert.mode)
        assertEquals("Alarm page", alert.title)
        assertEquals("siren", alert.sound)
        assertEquals(alert.id, alert.incidentId)
        assertEquals(300, alert.snoozeSeconds)
        assertFalse(alert.isTest)
        assertEquals("Alarm page. Disk 91% full", alert.spokenSummary)
    }

    @Test
    fun rejectsUnknownSoundNames() {
        assertEquals("chime", BarkPayloadParser.normalizeSound("../../etc", AlertMode.NOTIFICATION))
        assertEquals("pager_beep", BarkPayloadParser.normalizeSound("pager_beep.caf", AlertMode.ALARM))
    }

    @Test
    fun encryptsAndDecryptsAesCbcAndAesGcmPayloads() {
        val key = "0123456789abcdef"
        val json = JSONObject().apply {
            put("title", "SEV-1 API Outage")
            put("body", "503 rate exceeded")
            put("mode", "alarm")
            put("sound", "alarm_urgent")
        }

        val (cbcCipher, cbcIv) = BarkPayloadParser.encryptJson(json, key, EncryptionAlgorithm.AES_CBC)
        val parsedCbc = BarkPayloadParser.parseMap(
            rawMap = mapOf("ciphertext" to cbcCipher, "iv" to cbcIv),
            decryptionKey = key,
            algorithm = EncryptionAlgorithm.AES_CBC
        )
        assertEquals("SEV-1 API Outage", parsedCbc.title)
        assertEquals("503 rate exceeded", parsedCbc.body)
        assertEquals(AlertMode.ALARM, parsedCbc.mode)
        assertEquals("alarm_urgent", parsedCbc.sound)

        val (gcmCipher, gcmIv) = BarkPayloadParser.encryptJson(json, key, EncryptionAlgorithm.AES_GCM)
        val parsedGcm = BarkPayloadParser.parseMap(
            rawMap = mapOf("ciphertext" to gcmCipher, "iv" to gcmIv),
            decryptionKey = key,
            algorithm = EncryptionAlgorithm.AES_GCM
        )
        assertEquals("SEV-1 API Outage", parsedGcm.title)
        assertEquals(AlertMode.ALARM, parsedGcm.mode)
    }
}
