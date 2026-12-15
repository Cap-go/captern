import SwiftUI

struct MainTabView: View {
    @EnvironmentObject private var appState: AppState

    var body: some View {
        TabView {
            IncidentsView()
                .tabItem { Label("Incidents", systemImage: "bell.badge") }
                .badge(appState.openIncidentCount)

            IntegrateView()
                .tabItem { Label("Integrate", systemImage: "link") }

            SetupView()
                .tabItem { Label("Setup", systemImage: "checkmark.shield") }

            SettingsView()
                .tabItem { Label("Settings", systemImage: "gearshape") }
        }
    }
}
