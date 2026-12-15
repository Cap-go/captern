import SwiftUI
import UIKit

struct ReadinessView: View {
    @EnvironmentObject private var appState: AppState
    @ObservedObject private var soundPlayer = SoundPlayer.shared
    @State private var alarmTestMessage: String? = nil

    var body: some View {
        NavigationStack {
            List {
                Section("Permission & Bypass Checklist") {
                    ReadinessRow(
                        title: "Push Notifications",
                        detail: notifDescription,
                        isReady: appState.notificationAuthStatus == .authorized,
                        actionTitle: "Allow"
                    ) {
                        Task {
                            await appState.requestNotificationPermissions(includeCritical: false)
                        }
                    }

                    ReadinessRow(
                        title: "Time-Sensitive Delivery",
                        detail: appState.timeSensitiveAuthorized
                            ? "Enabled — breaks through scheduled summary & Focus"
                            : "Enable in iOS Settings -> Notifications -> RingOps",
                        isReady: appState.timeSensitiveAuthorized,
                        actionTitle: "Settings"
                    ) {
                        openAppSettings()
                    }

                    ReadinessRow(
                        title: "Critical Alerts Entitlement",
                        detail: appState.criticalAlertAuthorized
                            ? "Authorized — bypasses Silent switch & Focus"
                            : "Optional entitlement; falls back to Time-Sensitive + AlarmKit",
                        isReady: appState.criticalAlertAuthorized,
                        actionTitle: "Request"
                    ) {
                        Task {
                            await appState.requestNotificationPermissions(includeCritical: true)
                        }
                    }

                    ReadinessRow(
                        title: "iOS 26+ AlarmKit System Alarms",
                        detail: alarmKitDescription,
                        isReady: appState.alarmKitStatus == .authorized,
                        actionTitle: appState.alarmKitStatus == .unavailable ? "iOS 26+" : "Enable"
                    ) {
                        Task {
                            await appState.requestAlarmKitPermission()
                        }
                    }
                }

                if AlarmKitCoordinator.isSupported {
                    Section("AlarmKit Live Verification") {
                        Button {
                            Task {
                                let testAlert = RingOpsAlert(
                                    title: "RingOps AlarmKit Test",
                                    body: "System alarm ringthrough test",
                                    mode: .alarm,
                                    level: .critical,
                                    sound: "siren"
                                )
                                let ok = await AlarmKitCoordinator.scheduleImmediateAlarm(for: testAlert, delaySeconds: 2)
                                alarmTestMessage = ok
                                    ? "AlarmKit alarm scheduled to fire in 2 seconds."
                                    : "Authorize AlarmKit above before testing."
                            }
                        } label: {
                            Label("Schedule 2s AlarmKit Test", systemImage: "alarm.fill")
                        }
                        if let alarmTestMessage {
                            Text(alarmTestMessage)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                        }
                    }
                }

                Section("Bundled .caf Ringtone Tester") {
                    ForEach(RingOpsConstants.availableSounds, id: \.self) { sound in
                        let bundled = Bundle.main.url(forResource: sound, withExtension: "caf") != nil
                        HStack {
                            Image(systemName: bundled ? "waveform.circle.fill" : "exclamationmark.triangle")
                                .foregroundStyle(bundled ? .green : .orange)
                            VStack(alignment: .leading) {
                                Text("\(sound).caf")
                                    .font(.subheadline.monospaced())
                                Text(bundled ? "Bundled in app & NSE" : "Missing from bundle")
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer()
                            Button {
                                if soundPlayer.isPlaying && soundPlayer.currentSoundName == sound {
                                    soundPlayer.stop()
                                } else {
                                    soundPlayer.play(soundName: sound, loop: false)
                                }
                            } label: {
                                Image(systemName: soundPlayer.isPlaying && soundPlayer.currentSoundName == sound
                                    ? "stop.circle.fill"
                                    : "play.circle.fill")
                                    .font(.title2)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                Section("Relay Server Connection") {
                    LabeledContent("Registration", value: appState.serverRegistrationStatus)
                    LabeledContent("Health") {
                        if let ok = appState.serverReachable {
                            Label(ok ? "Reachable" : "Unreachable", systemImage: ok ? "checkmark.circle.fill" : "xmark.circle.fill")
                                .foregroundStyle(ok ? .green : .red)
                        } else {
                            Text("Not Checked").foregroundStyle(.secondary)
                        }
                    }
                    Button {
                        Task {
                            _ = await appState.checkServerHealth()
                            await appState.registerWithServer()
                        }
                    } label: {
                        Label("Ping & Re-Register Device", systemImage: "arrow.triangle.2.circlepath")
                    }
                }
            }
            .navigationTitle("Readiness")
            .refreshable {
                await appState.refreshDiagnostics()
                _ = await appState.checkServerHealth()
            }
        }
    }

    private var notifDescription: String {
        switch appState.notificationAuthStatus {
        case .authorized, .provisional, .ephemeral:
            return "Authorized to receive push alerts"
        case .denied:
            return "Denied — enable in iOS Settings"
        default:
            return "Tap Allow to prompt for push authorization"
        }
    }

    private var alarmKitDescription: String {
        switch appState.alarmKitStatus {
        case .authorized:
            return "Authorized — wakes phone through Silent & Focus"
        case .denied:
            return "Denied — enable Alarms permission in Settings"
        case .notDetermined:
            return "Tap Enable to grant system AlarmKit permission"
        case .unavailable:
            return "Requires iOS 26.0+ (using Time-Sensitive + NSE audio loop)"
        }
    }

    private func openAppSettings() {
        if let url = URL(string: UIApplication.openSettingsURLString) {
            UIApplication.shared.open(url)
        }
    }
}

private struct ReadinessRow: View {
    let title: String
    let detail: String
    let isReady: Bool
    let actionTitle: String
    let action: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: isReady ? "checkmark.circle.fill" : "exclamationmark.circle.fill")
                .font(.title3)
                .foregroundStyle(isReady ? .green : .orange)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.headline)
                Text(detail)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            Spacer()
            if !isReady {
                Button(actionTitle, action: action)
                    .buttonStyle(.bordered)
                    .controlSize(.small)
            }
        }
        .padding(.vertical, 2)
    }
}
