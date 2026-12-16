package app.capgo.ringops.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.VerifiedUser
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.capgo.ringops.AppState
import app.capgo.ringops.ui.incidents.IncidentScreen
import app.capgo.ringops.ui.incidents.IncidentsScreen
import app.capgo.ringops.ui.integrate.IntegrateScreen
import app.capgo.ringops.ui.onboarding.OnboardingScreen
import app.capgo.ringops.ui.settings.SettingsScreen
import app.capgo.ringops.ui.setup.SetupScreen

private enum class Tab(val label: String, val icon: ImageVector) {
    INCIDENTS("Incidents", Icons.Outlined.Notifications),
    INTEGRATE("Integrate", Icons.Outlined.Link),
    SETUP("Setup", Icons.Outlined.VerifiedUser),
    SETTINGS("Settings", Icons.Outlined.Settings)
}

@Composable
fun RingOpsApp(state: AppState) {
    val onboardingDone by state.onboardingDone.collectAsStateWithLifecycle()
    val presented by state.presentedIncidentId.collectAsStateWithLifecycle()
    // The incident screen covers the rest without removing it, so onboarding keeps its step.
    Box(Modifier.fillMaxSize()) {
        if (onboardingDone) MainTabs(state) else OnboardingScreen(state)
        presented?.let { IncidentScreen(state, it) }
    }
}

@Composable
private fun MainTabs(state: AppState) {
    var tab by rememberSaveable { mutableStateOf(Tab.INCIDENTS) }
    val alerts by state.alerts.collectAsStateWithLifecycle()
    val openCount = alerts.count { !it.isAcknowledged && !it.isTest }

    Scaffold(
        contentWindowInsets = WindowInsets(0),
        containerColor = MaterialTheme.colorScheme.background,
        bottomBar = {
            NavigationBar {
                Tab.entries.forEach { item ->
                    NavigationBarItem(
                        selected = tab == item,
                        onClick = { tab = item },
                        label = { Text(item.label) },
                        icon = {
                            if (item == Tab.INCIDENTS && openCount > 0) {
                                BadgedBox(badge = { Badge { Text("$openCount") } }) { Icon(item.icon, contentDescription = null) }
                            } else {
                                Icon(item.icon, contentDescription = null)
                            }
                        }
                    )
                }
            }
        }
    ) { padding ->
        Box(
            Modifier
                .fillMaxSize()
                .padding(padding)
        ) {
            when (tab) {
                Tab.INCIDENTS -> IncidentsScreen(state)
                Tab.INTEGRATE -> IntegrateScreen(state)
                Tab.SETUP -> SetupScreen(state)
                Tab.SETTINGS -> SettingsScreen(state)
            }
        }
    }
}
