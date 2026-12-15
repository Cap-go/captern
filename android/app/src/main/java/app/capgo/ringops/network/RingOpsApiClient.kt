package app.capgo.ringops.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class RingOpsApiClient {
    val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()

    suspend fun pingServer(serverUrl: String): Boolean = withContext(Dispatchers.IO) {
        val base = serverUrl.trimEnd('/')
        runCatching {
            val req = Request.Builder().url("$base/ping").get().build()
            httpClient.newCall(req).execute().use { it.isSuccessful }
        }.getOrDefault(false)
    }

    suspend fun registerDevice(
        serverUrl: String,
        deviceKey: String,
        token: String
    ): Boolean = withContext(Dispatchers.IO) {
        if (deviceKey.isBlank() || token.isBlank()) return@withContext false
        val base = serverUrl.trimEnd('/')
        val bodyJson = JSONObject().apply {
            put("device_key", deviceKey)
            put("device_token", token)
            put("device_type", "android")
        }
        runCatching {
            val req = Request.Builder()
                .url("$base/register")
                .post(bodyJson.toString().toRequestBody(jsonMediaType))
                .build()
            httpClient.newCall(req).execute().use { it.isSuccessful }
        }.getOrDefault(false)
    }

    suspend fun acknowledgeIncident(
        incidentId: String,
        ackUrl: String?,
        serverUrl: String,
        deviceKey: String
    ): Boolean = withContext(Dispatchers.IO) {
        val targets = buildList {
            if (!ackUrl.isNullOrBlank() && (ackUrl.startsWith("http://") || ackUrl.startsWith("https://"))) {
                add(ackUrl)
            }
            if (serverUrl.isNotBlank() && incidentId.isNotBlank()) {
                add("${serverUrl.trimEnd('/')}/ack/$incidentId")
            }
        }
        if (targets.isEmpty()) return@withContext false

        val payload = JSONObject().apply {
            put("incident_id", incidentId)
            put("acked_by", deviceKey.ifBlank { "android-device" })
            put("source", "ringops-android")
        }.toString()

        var anyOk = false
        for (url in targets) {
            val ok = runCatching {
                val req = Request.Builder()
                    .url(url)
                    .post(payload.toRequestBody(jsonMediaType))
                    .build()
                httpClient.newCall(req).execute().use { it.isSuccessful }
            }.getOrDefault(false)
            if (ok) anyOk = true
        }
        anyOk
    }
}
