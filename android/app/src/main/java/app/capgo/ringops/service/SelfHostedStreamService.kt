package app.capgo.ringops.service

import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import app.capgo.ringops.R
import app.capgo.ringops.RingOpsApplication
import app.capgo.ringops.data.BarkPayloadParser
import app.capgo.ringops.notifications.AlertDispatcher
import app.capgo.ringops.notifications.NotificationChannels
import app.capgo.ringops.ui.MainActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.BufferedReader
import java.io.InputStreamReader
import java.util.concurrent.TimeUnit

/**
 * Optional persistent SSE listener connecting to GET /stream/:device_key
 * for de-Googled / self-hosted Android devices without Firebase Play Services.
 */
class SelfHostedStreamService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var streamJob: Job? = null

    private val sseClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS) // SSE long-lived stream
        .build()

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopSelf()
            return START_NOT_STICKY
        }

        NotificationChannels.ensureCreated(this)
        val openPending = PendingIntent.getActivity(
            this,
            901,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(this, NotificationChannels.SERVICE)
            .setSmallIcon(R.drawable.ic_stat_ringops)
            .setContentTitle("RingOps Self-Hosted Stream")
            .setContentText("Listening for real-time on-call alerts")
            .setOngoing(true)
            .setContentIntent(openPending)
            .build()

        val fgsType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING
        } else {
            0
        }
        ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, fgsType)
        ensureStreaming()
        return START_STICKY
    }

    private fun ensureStreaming() {
        if (streamJob?.isActive == true) return
        streamJob = scope.launch {
            var backoffMs = 2000L
            while (isActive) {
                val app = applicationContext as RingOpsApplication
                val settings = app.repository.getSettings()
                if (!settings.selfHostedStreamEnabled || settings.deviceKey.isBlank()) {
                    delay(5000)
                    continue
                }

                val url = "${settings.serverUrl.trimEnd('/')}/stream/${settings.deviceKey}"
                val connected = runCatching {
                    val req = Request.Builder()
                        .url(url)
                        .header("Accept", "text/event-stream")
                        .build()

                    sseClient.newCall(req).execute().use { response ->
                        if (!response.isSuccessful) {
                            return@runCatching false
                        }
                        backoffMs = 2000L
                        val body = response.body ?: return@runCatching false
                        val reader = BufferedReader(InputStreamReader(body.byteStream()))
                        var currentEvent = "message"
                        val dataBuf = StringBuilder()

                        while (isActive) {
                            val line = reader.readLine() ?: break
                            when {
                                line.startsWith("event:") -> {
                                    currentEvent = line.substringAfter("event:").trim()
                                }
                                line.startsWith("data:") -> {
                                    dataBuf.append(line.substringAfter("data:").trim())
                                }
                                line.isBlank() -> {
                                    if (dataBuf.isNotEmpty()) {
                                        val payload = dataBuf.toString()
                                        dataBuf.setLength(0)
                                        if (currentEvent == "push" || currentEvent == "message") {
                                            runCatching {
                                                val alert = BarkPayloadParser.parseJson(
                                                    payload,
                                                    decryptionKey = if (settings.encryptionEnabled) settings.encryptionKey else null,
                                                    algorithm = settings.encryptionAlgorithm
                                                )
                                                AlertDispatcher.dispatchAlert(applicationContext, alert)
                                            }
                                        }
                                    }
                                    currentEvent = "message"
                                }
                            }
                        }
                        true
                    }
                }.getOrDefault(false)

                if (!connected) {
                    delay(backoffMs)
                    backoffMs = (backoffMs * 2).coerceAtMost(60_000L)
                } else {
                    delay(2000L)
                }
            }
        }
    }

    override fun onDestroy() {
        streamJob?.cancel()
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        private const val NOTIFICATION_ID = 4099
        private const val ACTION_START = "app.capgo.ringops.stream.START"
        private const val ACTION_STOP = "app.capgo.ringops.stream.STOP"

        fun start(context: Context) {
            val intent = Intent(context, SelfHostedStreamService::class.java).apply {
                action = ACTION_START
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun stop(context: Context) {
            val intent = Intent(context, SelfHostedStreamService::class.java).apply {
                action = ACTION_STOP
            }
            context.startService(intent)
        }
    }
}
