import SwiftUI

@main
struct RingOpsApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate
    @StateObject private var appState = AppState.shared
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            MainTabView()
                .environmentObject(appState)
                .preferredColorScheme(.dark)
                .onOpenURL { url in
                    if let parsed = BarkPayloadParser.parseBarkURL(url.absoluteString) {
                        appState.presentOverlay(for: parsed)
                    }
                }
                .onChange(of: scenePhase) { _, newPhase in
                    if newPhase == .active {
                        appState.reloadFromSharedStore()
                        Task {
                            await appState.refreshDiagnostics()
                        }
                    }
                }
                .fullScreenCover(item: $appState.activeOverlayAlert) { alert in
                    if alert.mode == .call {
                        IncomingCallView(alert: alert)
                            .environmentObject(appState)
                    } else {
                        AlarmAlertView(alert: alert)
                            .environmentObject(appState)
                    }
                }
        }
    }
}
