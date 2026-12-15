import SwiftUI

@main
struct RingOpsApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    @StateObject private var appState = AppState.shared
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environmentObject(appState)
                .tint(Theme.ink)
                .onOpenURL { url in
                    // ringops://incident/<id> opens an incident; Bark-style URLs open a preview.
                    if url.host == "incident", let id = url.pathComponents.dropFirst().first {
                        appState.openIncident(idOrIncidentId: id)
                    } else if let parsed = BarkPayloadParser.parseBarkURL(url.absoluteString) {
                        appState.openIncident(parsed)
                    }
                }
                .onChange(of: scenePhase) { _, newPhase in
                    if newPhase == .active {
                        appState.handleBecameActive()
                    }
                }
        }
    }
}

struct RootView: View {
    @EnvironmentObject private var appState: AppState

    var body: some View {
        Group {
            if appState.hasCompletedOnboarding {
                MainTabView()
            } else {
                OnboardingView()
            }
        }
        .fullScreenCover(item: $appState.presentedIncident) { alert in
            IncidentView(alertId: alert.id, fallback: alert)
                .environmentObject(appState)
                .tint(Theme.ink)
        }
    }
}
