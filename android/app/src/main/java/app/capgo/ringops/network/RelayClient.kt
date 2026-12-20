package app.capgo.ringops.network

import app.capgo.ringops.data.AlertMode
import app.capgo.ringops.data.DeliveryReceipt
import app.capgo.ringops.data.RelayUrls
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.net.URI
import java.util.concurrent.TimeUnit

/**
 * Calls to the Captern relay. All functions block: call them from a background thread
 * (the FCM service thread, or a coroutine on Dispatchers.IO).
 */
class RelayClient {
    private val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    /** Short timeouts for work done while a push is being handled. */
    private val quickHttp: OkHttpClient = http.newBuilder()
        .connectTimeout(4, TimeUnit.SECONDS)
        .readTimeout(4, TimeUnit.SECONDS)
        .writeTimeout(4, TimeUnit.SECONDS)
        .build()

    private val json = "application/json; charset=utf-8".toMediaType()

    sealed interface Result {
        data object Ok : Result
        data class Failed(val message: String) : Result
    }

    /** `POST /register` with this phone's FCM token. */
    fun register(baseUrl: String, deviceKey: String, token: String, autoUpgrade: Boolean): Result {
        val body = JSONObject()
            .put("device_key", deviceKey)
            .put("device_token", token)
            .put("device_type", "android")
            .put("auto_upgrade", autoUpgrade)
        return post(http, "$baseUrl/register", body, baseUrl)
    }

    /** `POST /test/:device_key`: the relay sends a test page to this phone after [delaySeconds]. */
    fun scheduleTest(baseUrl: String, deviceKey: String, mode: AlertMode, delaySeconds: Int): Result {
        val body = JSONObject().put("mode", mode.wireValue).put("delay", delaySeconds)
        return post(http, "$baseUrl/test/${RelayUrls.encodePathSegment(deviceKey)}", body, baseUrl)
    }

    /** Best effort. Posts to the sender's `ack_url` (if any) and to the relay's `/ack/:incident_id`. */
    fun acknowledge(baseUrl: String, deviceKey: String, incidentId: String, ackUrl: String?) {
        val body = JSONObject()
            .put("incident_id", incidentId)
            .put("acked_by", deviceKey)
            .put("source", "ringops-android")
        val targets = buildList {
            if (ackUrl != null && (ackUrl.startsWith("https://") || ackUrl.startsWith("http://"))) add(ackUrl)
            add(RelayUrls.ackUrl(baseUrl, incidentId))
        }
        targets.forEach { post(http, it, body, baseUrl) }
    }

    /** Best effort. Never blocks delivery for long. */
    fun sendReceipt(baseUrl: String, deviceKey: String, receipt: DeliveryReceipt) {
        post(
            quickHttp,
            RelayUrls.receiptUrl(baseUrl, receipt.incidentId),
            receipt.toRequestJson(deviceKey, System.currentTimeMillis()),
            baseUrl
        )
    }

    private fun post(client: OkHttpClient, url: String, body: JSONObject, baseUrl: String): Result {
        val request = runCatching {
            Request.Builder().url(url).post(body.toString().toRequestBody(json)).build()
        }.getOrElse { return Result.Failed("The server URL is not valid.") }
        return try {
            client.newCall(request).execute().use { resp ->
                if (resp.isSuccessful) {
                    Result.Ok
                } else {
                    val message = runCatching { JSONObject(resp.body?.string().orEmpty()).optString("message") }
                        .getOrNull()?.takeIf { it.isNotBlank() }
                    Result.Failed(message?.let { "The server answered: $it" } ?: "The server answered HTTP ${resp.code}.")
                }
            }
        } catch (_: IOException) {
            Result.Failed("Could not reach ${hostOf(baseUrl)}.")
        }
    }

    companion object {
        fun hostOf(baseUrl: String): String =
            runCatching { URI(baseUrl).host }.getOrNull() ?: baseUrl
    }
}
