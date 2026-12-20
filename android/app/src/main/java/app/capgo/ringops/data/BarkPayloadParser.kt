package app.capgo.ringops.data

import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Turns the relay's FCM data map (Bark-compatible fields plus Captern on-call fields)
 * into a [RingOpsAlert]. Decrypts `ciphertext` first when the user set a key.
 */
object BarkPayloadParser {

    fun isTruthy(value: String?): Boolean {
        val clean = value?.trim()?.lowercase() ?: return false
        return clean == "1" || clean == "true" || clean == "yes"
    }

    fun inferMode(mode: String?, call: String?, level: String?): AlertMode {
        AlertMode.fromWire(mode)?.let { return it }
        if (isTruthy(call)) return AlertMode.CALL
        if (level?.trim()?.equals("critical", ignoreCase = true) == true) return AlertMode.ALARM
        return AlertMode.NOTIFICATION
    }

    fun normalizeLevel(level: String?, mode: AlertMode): AlertLevel {
        AlertLevel.fromWire(level)?.let { return it }
        return if (mode == AlertMode.ALARM || mode == AlertMode.CALL) {
            AlertLevel.CRITICAL
        } else {
            AlertLevel.ACTIVE
        }
    }

    fun normalizeVolume(raw: String?): Float {
        val parsed = raw?.trim()?.toFloatOrNull() ?: return 1.0f
        if (!parsed.isFinite()) return 1.0f
        if (parsed <= 0f) return 0f
        if (parsed > 0f && parsed < 1f) return parsed
        if (parsed >= 10f) return 1.0f
        return parsed / 10f
    }

    fun normalizeSound(raw: String?, mode: AlertMode): String {
        val cleaned = raw
            ?.trim()
            ?.removeSuffix(".caf")
            ?.removeSuffix(".wav")
            ?.removeSuffix(".mp3")
            ?.lowercase()
        if (!cleaned.isNullOrBlank() && RingOpsSounds.available.contains(cleaned)) {
            return cleaned
        }
        return when (mode) {
            AlertMode.CALL -> "ringtone_classic"
            AlertMode.ALARM -> "siren"
            AlertMode.NOTIFICATION -> "chime"
        }
    }

    private fun deriveAesKey(key: String): ByteArray {
        val utf8 = key.toByteArray(StandardCharsets.UTF_8)
        if (utf8.size == 16 || utf8.size == 24 || utf8.size == 32) {
            return utf8
        }
        return MessageDigest.getInstance("SHA-256").digest(utf8)
    }

    fun encryptJson(
        json: JSONObject,
        key: String,
        algorithm: EncryptionAlgorithm = EncryptionAlgorithm.AES_CBC
    ): Pair<String, String> {
        val keySpec = SecretKeySpec(deriveAesKey(key), "AES")
        val plain = json.toString().toByteArray(StandardCharsets.UTF_8)
        val rng = SecureRandom()

        return when (algorithm) {
            EncryptionAlgorithm.AES_GCM -> {
                val iv = ByteArray(12).also { rng.nextBytes(it) }
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.ENCRYPT_MODE, keySpec, GCMParameterSpec(128, iv))
                val encrypted = cipher.doFinal(plain)
                Base64.getEncoder().encodeToString(encrypted) to Base64.getEncoder().encodeToString(iv)
            }
            EncryptionAlgorithm.AES_CBC -> {
                val iv = ByteArray(16).also { rng.nextBytes(it) }
                val cipher = Cipher.getInstance("AES/CBC/PKCS5Padding")
                cipher.init(Cipher.ENCRYPT_MODE, keySpec, IvParameterSpec(iv))
                val encrypted = cipher.doFinal(plain)
                Base64.getEncoder().encodeToString(encrypted) to Base64.getEncoder().encodeToString(iv)
            }
        }
    }

    fun decryptJson(
        ciphertextBase64: String,
        ivInput: String?,
        key: String,
        algorithm: EncryptionAlgorithm = EncryptionAlgorithm.AES_CBC
    ): JSONObject {
        val cipherBytes = Base64.getDecoder().decode(ciphertextBase64.trim())
        val keySpec = SecretKeySpec(deriveAesKey(key), "AES")

        val plainBytes = when (algorithm) {
            EncryptionAlgorithm.AES_GCM -> {
                val ivBytes = decodeIv(ivInput, 12)
                    ?: throw IllegalArgumentException("GCM requires 12-byte IV")
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.DECRYPT_MODE, keySpec, GCMParameterSpec(128, ivBytes))
                cipher.doFinal(cipherBytes)
            }
            EncryptionAlgorithm.AES_CBC -> {
                val ivBytes = decodeIv(ivInput, 16) ?: ByteArray(16)
                val cipher = Cipher.getInstance("AES/CBC/PKCS5Padding")
                cipher.init(Cipher.DECRYPT_MODE, keySpec, IvParameterSpec(ivBytes))
                cipher.doFinal(cipherBytes)
            }
        }

        return JSONObject(String(plainBytes, StandardCharsets.UTF_8))
    }

    private fun decodeIv(raw: String?, expectedLen: Int): ByteArray? {
        if (raw.isNullOrBlank()) return null
        val trimmed = raw.trim()
        val utf8 = trimmed.toByteArray(StandardCharsets.UTF_8)
        if (utf8.size == expectedLen) return utf8
        return runCatching {
            val decoded = Base64.getDecoder().decode(trimmed)
            if (decoded.size == expectedLen) decoded else null
        }.getOrNull()
    }

    fun parseMap(
        rawMap: Map<String, String>,
        decryptionKey: String? = null,
        algorithm: EncryptionAlgorithm = EncryptionAlgorithm.AES_CBC
    ): RingOpsAlert {
        val merged = rawMap.toMutableMap()
        val ciphertext = merged["ciphertext"]
        if (!ciphertext.isNullOrBlank() && !decryptionKey.isNullOrBlank()) {
            runCatching {
                val decrypted = decryptJson(ciphertext, merged["iv"], decryptionKey, algorithm)
                val keys = decrypted.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    merged[k] = decrypted.optString(k, "")
                }
            }
        }

        val mode = inferMode(merged["mode"], merged["call"], merged["level"])
        val level = normalizeLevel(merged["level"], mode)
        val title = merged["title"]?.takeIf { it.isNotBlank() } ?: when (mode) {
            AlertMode.CALL -> "Incoming page"
            AlertMode.ALARM -> "Alarm page"
            AlertMode.NOTIFICATION -> "Captern"
        }
        val id = merged["id"]?.takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString()
        val incidentId = merged["incident_id"]?.takeIf { it.isNotBlank() } ?: id
        val caller = merged["caller"]?.takeIf { it.isNotBlank() }
            ?: if (mode == AlertMode.CALL) title else null

        val snoozeSec = merged["snooze"]?.toIntOrNull()?.takeIf { it > 0 } ?: 300

        return RingOpsAlert(
            id = id,
            incidentId = incidentId,
            title = title,
            subtitle = merged["subtitle"]?.takeIf { it.isNotBlank() },
            body = merged["body"].orEmpty(),
            mode = mode,
            level = level,
            volume = normalizeVolume(merged["volume"]),
            sound = normalizeSound(merged["sound"], mode),
            caller = caller,
            group = merged["group"],
            url = merged["url"]?.takeIf { it.isNotBlank() },
            copyText = merged["copy"]?.takeIf { it.isNotBlank() },
            autoCopy = isTruthy(merged["autoCopy"]),
            ackUrl = merged["ack_url"]?.takeIf { it.isNotBlank() },
            snoozeSeconds = snoozeSec,
            tts = merged["tts"]?.takeIf { it.isNotBlank() }
        )
    }

    fun parseJson(
        jsonString: String,
        decryptionKey: String? = null,
        algorithm: EncryptionAlgorithm = EncryptionAlgorithm.AES_CBC
    ): RingOpsAlert {
        val obj = JSONObject(jsonString)
        val map = mutableMapOf<String, String>()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            if (!obj.isNull(k)) {
                map[k] = obj.opt(k)?.toString().orEmpty()
            }
        }
        return parseMap(map, decryptionKey, algorithm)
    }
}
