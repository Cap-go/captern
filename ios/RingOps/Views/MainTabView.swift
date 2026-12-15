import SwiftUI

struct MainTabView: View {
    @EnvironmentObject private var appState: AppState
    @State private var selectedTab = 0

    var body: some View {
        TabView(selection: $selectedTab) {
            AlertsFeedView()
                .tabItem {
                    Label("Alerts", systemImage: "bell.badge.fill")
                }
                .tag(0)
                .badge(unacknowledgedCount)

            EndpointsView()
                .tabItem {
                    Label("Endpoints", systemImage: "link.badge.plus")
                }
                .tag(1)

            ReadinessView()
                .tabItem {
                    Label("Readiness", systemImage: "checkmark.shield.fill")
                }
                .tag(2)

            SettingsView()
                .tabItem {
                    Label("Settings", systemImage: "gearshape.2.fill")
                }
                .tag(3)
        }
        .tint(Color(red: 0.94, green: 0.27, blue: 0.27))
    }

    private var unacknowledgedCount: Int {
        appState.alerts.filter { !$0.isAcknowledged }.count
    }
}
