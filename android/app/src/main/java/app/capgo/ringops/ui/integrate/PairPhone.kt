package app.capgo.ringops.ui.integrate

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.QrCodeScanner
import androidx.compose.material3.*
import androidx.compose.runtime.*
import app.capgo.ringops.data.RingOpsSettings
import app.capgo.ringops.ui.components.SectionFooter
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException

internal fun pairingId(text: String): String? =
    Regex("captern:pair:v1:([a-f0-9]{64})").matchEntire(text)?.groupValues?.get(1)

private val pairingClient by lazy { OkHttpClient.Builder().followRedirects(false).build() }

private suspend fun approve(id: String, key: String) = withContext(Dispatchers.IO) {
    val body = JSONObject().put("action", "approve").put("id", id).put("key", key)
    val request = Request.Builder().url("https://api.captern.app/pair")
        .post(body.toString().toRequestBody("application/json".toMediaType())).build()
    try {
        pairingClient.newCall(request).execute().use {
            when (it.code) {
                200 -> "Approved. Continue in your browser."
                404 -> "This phone isn’t registered yet. Check Setup, then scan again."
                409, 410 -> "Code expired or already used. Get a new code in your browser."
                else -> "Couldn’t pair. Please scan a new code."
            }
        }
    } catch (_: IOException) {
        "Check your connection and try again."
    }
}

@Composable
fun PairPhone(baseUrl: String, key: String) {
    if (baseUrl != RingOpsSettings.DEFAULT_SERVER_URL) return
    var pending by remember(key) { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf("Open Captern setup in your browser and scan its QR code.") }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val scanner = rememberLauncherForActivityResult(ScanContract()) { result ->
        pending = result.contents?.let(::pairingId)
        if (pending == null) message = if (result.contents == null)
            "Scan cancelled. Allow camera access or copy your push URL below."
        else "Use the QR code on the Captern setup page."
    }
    Button(onClick = {
        scanner.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            .setBeepEnabled(false).setOrientationLocked(false).setPrompt("Scan your Captern setup code"))
    }, enabled = !busy) {
        Icon(Icons.Outlined.QrCodeScanner, contentDescription = null)
        Text("  Scan setup QR code")
    }
    SectionFooter(message)
    pending?.let { id ->
        AlertDialog(
            onDismissRequest = { pending = null },
            title = { Text("Pair with " + id.take(6).uppercase() + "?") },
            text = { Text("Check that this code matches your trusted Captern browser. It will receive your private device key and can page this phone.") },
            dismissButton = { TextButton(onClick = { pending = null }) { Text("Cancel") } },
            confirmButton = {
                Button(onClick = {
                    pending = null
                    busy = true
                    message = "Connecting…"
                    scope.launch {
                        try { message = approve(id, key) } finally { busy = false }
                    }
                }) { Text("Pair phone") }
            }
        )
    }
}
