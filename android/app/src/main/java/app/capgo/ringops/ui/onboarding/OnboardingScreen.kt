package app.capgo.ringops.ui.onboarding

import android.Manifest
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.outlined.Fullscreen
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.NotificationsActive
import androidx.compose.material.icons.outlined.PhoneAndroid
import androidx.compose.material.icons.outlined.PanTool
import androidx.compose.material.icons.outlined.Repeat
import androidx.compose.material.icons.automirrored.outlined.VolumeOff
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Error
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.capgo.ringops.AppState
import app.capgo.ringops.AppState.NotificationPermission
import app.capgo.ringops.receivedTestAlert
import app.capgo.ringops.ui.components.BrandMark
import app.capgo.ringops.ui.components.Fact
import app.capgo.ringops.ui.components.PrimaryButton
import app.capgo.ringops.ui.components.SecondaryButton
import app.capgo.ringops.ui.components.SystemIntents
import app.capgo.ringops.ui.components.okColor
import app.capgo.ringops.ui.components.warningColor
import app.capgo.ringops.ui.setup.RingTestPanel

private enum class Step { WELCOME, NOTIFICATIONS, FULL_SCREEN, TEST }

/**
 * First run: what RingOps does, one page per permission with the reason before Android
 * asks, then a ring test with the app closed. Every permission can be skipped.
 */
@Composable
fun OnboardingScreen(state: AppState) {
    // Android 14 introduced the full-screen permission; before that it is granted at install.
    val steps = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        listOf(Step.WELCOME, Step.NOTIFICATIONS, Step.FULL_SCREEN, Step.TEST)
    } else {
        listOf(Step.WELCOME, Step.NOTIFICATIONS, Step.TEST)
    }
    var step by rememberSaveable { mutableStateOf(Step.WELCOME) }
    val index = steps.indexOf(step)
    fun next() {
        step = steps[(index + 1).coerceAtMost(steps.lastIndex)]
    }

    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        state.refreshReadiness()
        state.registerIfNeeded()
    }
    BackHandler(enabled = index > 0) { step = steps[index - 1] }

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(Modifier.fillMaxSize()) {
            if (step != Step.WELCOME) {
                Column(
                    Modifier
                        .statusBarsPadding()
                        .padding(horizontal = 12.dp, vertical = 4.dp)
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = { step = steps[index - 1] }) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                        }
                        Spacer(Modifier.weight(1f))
                        Text(
                            "Step $index of ${steps.size - 1}",
                            style = MaterialTheme.typography.labelLarge,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(end = 12.dp)
                        )
                    }
                    LinearProgressIndicator(
                        progress = { index.toFloat() / (steps.size - 1) },
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 12.dp),
                        drawStopIndicator = {}
                    )
                }
            }
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .then(if (step == Step.WELCOME) Modifier.statusBarsPadding() else Modifier)
                    .padding(horizontal = 24.dp)
                    .padding(top = if (step == Step.WELCOME) 64.dp else 28.dp, bottom = 24.dp)
                    .widthIn(max = 560.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp)
            ) {
                when (step) {
                    Step.WELCOME -> Welcome()
                    Step.NOTIFICATIONS -> NotificationsPage(state)
                    Step.FULL_SCREEN -> FullScreenPage(state)
                    Step.TEST -> TestPage(state)
                }
            }
            Surface(color = MaterialTheme.colorScheme.surfaceContainer) {
                Column(
                    Modifier
                        .fillMaxWidth()
                        .navigationBarsPadding()
                        .padding(horizontal = 24.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Footer(state, step, onNext = ::next)
                }
            }
        }
    }
}

@Composable
private fun Welcome() {
    BrandMark(size = 72.dp)
    Text("Get paged when production breaks.", style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
    Text(
        "RingOps gives this phone a private push URL. When your monitoring calls it, the phone rings like an alarm or an incoming call, even when it is locked and RingOps is closed.",
        style = MaterialTheme.typography.bodyLarge,
        color = MaterialTheme.colorScheme.onSurfaceVariant
    )
    Column(verticalArrangement = Arrangement.spacedBy(14.dp), modifier = Modifier.padding(top = 8.dp)) {
        Fact(Icons.Outlined.NotificationsActive, "Allow notifications and full-screen alerts. We explain each one before Android asks.")
        Fact(Icons.Outlined.Lock, "Send a test page and check that it rings with the app closed.")
        Fact(Icons.Outlined.Link, "Copy your push URL into Grafana, Alertmanager, Uptime Kuma or any webhook.")
    }
    Text("Setup takes about two minutes.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun NotificationsPage(state: AppState) {
    val permission by state.notificationPermission.collectAsStateWithLifecycle()
    PermissionPage(
        icon = Icons.Outlined.NotificationsActive,
        title = "Allow notifications",
        reason = "Pages from your monitoring arrive as notifications. Without this permission, RingOps cannot reach you while the app is closed.",
        facts = listOf(
            Icons.AutoMirrored.Outlined.VolumeOff to "Alarm and call pages play on the alarm volume, so they ring when the phone is on silent.",
            Icons.Outlined.Repeat to "A page keeps ringing until you acknowledge or snooze it.",
            Icons.Outlined.PanTool to "RingOps only sends what your monitoring sends. No marketing notifications."
        ),
        status = when (permission) {
            NotificationPermission.GRANTED -> true to "Notifications are allowed."
            NotificationPermission.DENIED -> false to "Notifications are off for RingOps. Turn them on in settings, or RingOps cannot reach you."
            NotificationPermission.NOT_ASKED -> null
        }
    )
}

@Composable
private fun FullScreenPage(state: AppState) {
    val readiness by state.readiness.collectAsStateWithLifecycle()
    PermissionPage(
        icon = Icons.Outlined.Fullscreen,
        title = "Allow full-screen alerts",
        reason = "With full-screen alerts allowed, an alarm or call page takes over the lock screen like your alarm clock, so you can acknowledge it without unlocking.",
        facts = listOf(
            Icons.Outlined.PhoneAndroid to "Without it, pages show as a banner and still ring.",
            Icons.Outlined.Tune to "Only pages sent with mode alarm or call use it. Plain notifications stay a banner.",
            Icons.Outlined.Settings to "Android opens a settings page for this. Turn on the switch, then come back."
        ),
        status = if (readiness.fullScreenAllowed) true to "Full-screen alerts are allowed." else null
    )
}

@Composable
private fun TestPage(state: AppState) {
    Icon(Icons.Outlined.Lock, contentDescription = null, modifier = Modifier.size(40.dp), tint = MaterialTheme.colorScheme.primary)
    Text("Test it with the app closed", style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
    Text(
        "A page never arrives while you are looking at RingOps. Open the test link, lock your phone, and check that it rings. When it does, acknowledge it on the lock screen.",
        style = MaterialTheme.typography.bodyLarge,
        color = MaterialTheme.colorScheme.onSurfaceVariant
    )
    Spacer(Modifier.height(4.dp))
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) { RingTestPanel(state) }
}

@Composable
private fun PermissionPage(
    icon: ImageVector,
    title: String,
    reason: String,
    facts: List<Pair<ImageVector, String>>,
    status: Pair<Boolean, String>?
) {
    Icon(icon, contentDescription = null, modifier = Modifier.size(40.dp), tint = MaterialTheme.colorScheme.primary)
    Text(title, style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
    Text(reason, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
    Column(verticalArrangement = Arrangement.spacedBy(14.dp), modifier = Modifier.padding(top = 4.dp)) {
        facts.forEach { (factIcon, text) -> Fact(factIcon, text) }
    }
    status?.let { (granted, text) ->
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(
                if (granted) Icons.Filled.CheckCircle else Icons.Filled.Error,
                contentDescription = null,
                tint = if (granted) okColor() else warningColor(),
                modifier = Modifier.size(20.dp)
            )
            Spacer(Modifier.size(8.dp))
            Text(
                text,
                style = MaterialTheme.typography.titleSmall,
                color = if (granted) okColor() else warningColor()
            )
        }
    }
}

@Composable
private fun Footer(state: AppState, step: Step, onNext: () -> Unit) {
    val context = LocalContext.current
    val permission by state.notificationPermission.collectAsStateWithLifecycle()
    val readiness by state.readiness.collectAsStateWithLifecycle()
    val alerts by state.alerts.collectAsStateWithLifecycle()
    val test by state.ringTest.collectAsStateWithLifecycle()
    val requestNotifications = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        state.onNotificationPermissionResult()
    }

    when (step) {
        Step.WELCOME -> PrimaryButton("Set up RingOps", onClick = onNext)
        Step.NOTIFICATIONS -> when (permission) {
            NotificationPermission.GRANTED -> PrimaryButton("Continue", onClick = onNext)
            NotificationPermission.DENIED -> {
                PrimaryButton("Open settings", onClick = { SystemIntents.appNotificationSettings(context) })
                SecondaryButton("Continue without it", onClick = onNext)
            }
            NotificationPermission.NOT_ASKED -> {
                PrimaryButton("Allow notifications", onClick = {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        requestNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
                    }
                })
                SecondaryButton("Not now", onClick = onNext)
            }
        }
        Step.FULL_SCREEN -> if (readiness.fullScreenAllowed) {
            PrimaryButton("Continue", onClick = onNext)
        } else {
            PrimaryButton("Allow full-screen alerts", onClick = { SystemIntents.fullScreenIntentSettings(context) })
            SecondaryButton("Not now", onClick = onNext)
        }
        Step.TEST -> {
            val passed = receivedTestAlert(alerts, test)?.isAcknowledged == true
            if (passed) {
                PrimaryButton("Finish setup", onClick = { state.completeOnboarding() })
            } else {
                SecondaryButton("Finish without testing", onClick = { state.completeOnboarding() })
            }
        }
    }
}
