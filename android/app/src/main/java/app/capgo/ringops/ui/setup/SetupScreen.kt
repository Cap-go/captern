package app.capgo.ringops.ui.setup

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.capgo.ringops.AppState
import app.capgo.ringops.AppState.NotificationPermission
import app.capgo.ringops.AppState.Registration
import app.capgo.ringops.data.DndState
import app.capgo.ringops.network.RelayClient
import app.capgo.ringops.ui.components.CheckRow
import app.capgo.ringops.ui.components.CheckState
import app.capgo.ringops.ui.components.DetailRow
import app.capgo.ringops.ui.components.SectionCard
import app.capgo.ringops.ui.components.SectionFooter
import app.capgo.ringops.ui.components.SectionHeader
import app.capgo.ringops.ui.components.StatusDot
import app.capgo.ringops.ui.components.SystemIntents
import app.capgo.ringops.ui.components.TabPage
import app.capgo.ringops.ui.components.alarmColor
import app.capgo.ringops.ui.components.okColor
import app.capgo.ringops.ui.components.warningColor

/** What has to be true for a page to reach this phone, with the fix next to each item. */
@Composable
fun SetupScreen(state: AppState) {
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        state.refreshReadiness()
        state.registerIfNeeded()
    }
    TabPage(title = "Setup") {
        item {
            SectionHeader("Ring test")
            SectionCard {
                Box(Modifier.padding(vertical = 12.dp)) { RingTestPanel(state) }
            }
            SectionFooter("Run it again after changing Do Not Disturb, notification or volume settings.")
        }
        item {
            SectionHeader("Permissions")
            SectionCard { PermissionChecklist(state) }
            SectionFooter(
                "Do not force stop Captern in system settings. Android does not deliver pages to a force-stopped app until you open it again."
            )
        }
        item {
            SectionHeader("Relay")
            SectionCard { RelayStatus(state) }
            SectionFooter(
                "The relay holds this phone's push token so your monitoring can reach it. Change the server in Settings to use your own."
            )
        }
    }
}

@Composable
fun PermissionChecklist(state: AppState) {
    val context = LocalContext.current
    val readiness by state.readiness.collectAsStateWithLifecycle()
    val permission by state.notificationPermission.collectAsStateWithLifecycle()
    val requestNotifications = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {
        state.onNotificationPermissionResult()
    }

    CheckRow(
        title = "Notifications",
        detail = when (permission) {
            NotificationPermission.GRANTED -> "Allowed. Captern can reach you while it is closed."
            NotificationPermission.DENIED -> "Off. Captern cannot reach you until you turn notifications on in settings."
            NotificationPermission.NOT_ASKED -> "Needed for every page. Android asks once."
        },
        state = if (permission == NotificationPermission.GRANTED) CheckState.OK else CheckState.ACTION,
        actionTitle = if (permission == NotificationPermission.NOT_ASKED) "Allow" else "Settings",
        onAction = {
            if (permission == NotificationPermission.NOT_ASKED && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                requestNotifications.launch(Manifest.permission.POST_NOTIFICATIONS)
            } else {
                SystemIntents.appNotificationSettings(context)
            }
        }
    )
    HorizontalDivider()
    CheckRow(
        title = "Full-screen alerts",
        detail = if (readiness.fullScreenAllowed) {
            "Allowed. Alarm and call pages take over the lock screen."
        } else {
            "Off. Pages show as a banner instead of taking over the lock screen. They still ring."
        },
        state = if (readiness.fullScreenAllowed) CheckState.OK else CheckState.ACTION,
        actionTitle = "Allow",
        onAction = { SystemIntents.fullScreenIntentSettings(context) }
    )
    HorizontalDivider()
    CheckRow(
        title = "Alarm pages sound",
        detail = if (readiness.alarmChannelEnabled && readiness.callChannelEnabled) {
            "On. Alarm and call pages play on the alarm volume, so they ring when the phone is on silent."
        } else {
            "The Alarm pages or Call pages notification category is off or silent. Turn it back on so pages ring."
        },
        state = if (readiness.alarmChannelEnabled && readiness.callChannelEnabled) CheckState.OK else CheckState.ACTION,
        actionTitle = "Settings",
        onAction = { SystemIntents.pageChannelSettings(context, alarm = !readiness.alarmChannelEnabled || readiness.callChannelEnabled) }
    )
    HorizontalDivider()
    CheckRow(
        title = "Alarm volume",
        detail = if (readiness.alarmVolume > 0) {
            "At ${readiness.alarmVolumePercent}%. Silent mode does not change it."
        } else {
            "Off. Pages cannot ring until you turn up the alarm volume."
        },
        state = if (readiness.alarmVolume > 0) CheckState.OK else CheckState.ACTION,
        actionTitle = "Turn up",
        onAction = {
            SystemIntents.raiseAlarmVolume(context)
            state.refreshReadiness()
        }
    )
    HorizontalDivider()
    CheckRow(
        title = "Do Not Disturb",
        detail = when (readiness.dnd) {
            DndState.OFF -> "Off."
            DndState.ALLOWS_ALARMS -> "On, and it allows alarms, so pages still ring."
            DndState.BLOCKS_ALARMS -> "On, and it blocks alarms. Allow alarms in Do Not Disturb, or pages stay silent."
        },
        state = if (readiness.dnd == DndState.BLOCKS_ALARMS) CheckState.ACTION else CheckState.OK,
        actionTitle = "Settings",
        onAction = { SystemIntents.doNotDisturbSettings(context) }
    )
    HorizontalDivider()
    CheckRow(
        title = "Battery",
        detail = if (readiness.batteryUnrestricted) {
            "Unrestricted. Android does not delay pages to save battery."
        } else {
            "Optimized. Pages normally arrive on time. If they arrive late on this phone, set battery use to Unrestricted."
        },
        state = if (readiness.batteryUnrestricted) CheckState.OK else CheckState.INFO,
        actionTitle = "Settings",
        onAction = { SystemIntents.appDetails(context) }
    )
}

@Composable
private fun RelayStatus(state: AppState) {
    val registration by state.registration.collectAsStateWithLifecycle()
    val settings by state.settings.collectAsStateWithLifecycle()
    DetailRow("Server", RelayClient.hostOf(settings.baseUrl))
    HorizontalDivider()
    Row(modifier = Modifier.padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("Status", style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.weight(1f))
        when (registration) {
            Registration.Registered -> StatusDot(okColor(), "Registered")
            Registration.Registering -> StatusDot(MaterialTheme.colorScheme.onSurfaceVariant, "Registering")
            Registration.WaitingForToken -> StatusDot(warningColor(), "Waiting for Google")
            is Registration.Failed -> StatusDot(alarmColor(), "Not registered")
        }
    }
    (registration as? Registration.Failed)?.let {
        Text(it.message, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    HorizontalDivider()
    TextButton(onClick = { state.register() }, modifier = Modifier.padding(vertical = 4.dp)) { Text("Register again") }
}
