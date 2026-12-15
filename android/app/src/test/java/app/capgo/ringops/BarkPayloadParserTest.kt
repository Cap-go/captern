package app.capgo.ringops

import app.capgo.ringops.data.AlertLevel
import app.capgo.ringops.data.AlertMode
import app.capgo.ringops.data.BarkPayloadParser
import app.capgo.ringops.data.EncryptionAlgorithm
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test

class BarkPayloadParserTest {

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
    fun parsesBarkV1UrlAndRingOpsParams() {
        val alert = BarkPayloadParser.parseBarkUrl(
            "https://relay.example.com/devKey1/DB%20Down/Primary%20Postgres?mode=call&call=1&sound=ringtone_classic&incident_id=inc-500&tts=1"
        )
        assertNotNull(alert)
        assertEquals("DB Down", alert?.title)
        assertEquals("Primary Postgres", alert?.body)
        assertEquals(AlertMode.CALL, alert?.mode)
        assertEquals("ringtone_classic", alert?.sound)
        assertEquals("inc-500", alert?.incidentId)
        assertEquals("1", alert?.tts)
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
