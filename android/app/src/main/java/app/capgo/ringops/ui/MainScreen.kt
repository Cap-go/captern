package app.capgo.ringops.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Link
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.VerifiedUser
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.capgo.ringops.RingOpsApplication
import app.capgo.ringops.ui.theme.ObsidianBg
import app.capgo.ringops.ui.theme.ObsidianSurface

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MainScreen(app: RingOpsApplication) {
    val alerts by app.repository.alerts.collectAsStateWithLifecycle()
    val settings by app.repository.settings.collectAsStateWithLifecycle()
    var selectedTab by remember { mutableIntStateOf(0) }
    val unackedCount = alerts.count { !it.isAcknowledged }

    val titles = listOf("RingOps Alerts", "Endpoints", "Readiness", "Settings")

    Scaffold(
        containerColor = ObsidianBg,
        topBar = {
            TopAppBar(
                title = { Text(titles[selectedTab]) },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = ObsidianSurface)
            )
        },
        bottomBar = {
            NavigationBar(containerColor = ObsidianSurface) {
                NavigationBarItem(
                    selected = selectedTab == 0,
                    onClick = { selectedTab = 0 },
                    label = { Text("Alerts") },
                    icon = {
                        BadgedBox(
                            badge = {
                                if (unackedCount > 0) {
                                    Badge { Text("$unackedCount") }
                                }
                            }
                        ) {
                            Icon(Icons.Filled.Notifications, contentDescription = "Alerts")
                        }
                    }
                )
                NavigationBarItem(
                    selected = selectedTab == 1,
                    onClick = { selectedTab = 1 },
                    label = { Text("Endpoints") },
                    icon = { Icon(Icons.Filled.Link, contentDescription = "Endpoints") }
                )
                NavigationBarItem(
                    selected = selectedTab == 2,
                    onClick = { selectedTab = 2 },
                    label = { Text("Readiness") },
                    icon = { Icon(Icons.Filled.VerifiedUser, contentDescription = "Readiness") }
                )
                NavigationBarItem(
                    selected = selectedTab == 3,
                    onClick = { selectedTab = 3 },
                    label = { Text("Settings") },
                    icon = { Icon(Icons.Filled.Settings, contentDescription = "Settings") }
                )
            }
        }
    ) { innerPadding ->
        Box(modifier = Modifier.padding(innerPadding)) {
            when (selectedTab) {
                0 -> AlertsScreen(app = app, alerts = alerts)
                1 -> EndpointsScreen(app = app, settings = settings)
                2 -> ReadinessScreen(app = app, settings = settings)
                else -> SettingsScreen(app = app, settings = settings)
            }
        }
    }
}
