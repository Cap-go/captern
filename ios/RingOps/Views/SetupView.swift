import SwiftUI
import UserNotifications

/// What has to be true for a page to reach this iPhone, with the fix next to each item.
struct SetupView: View {
    @EnvironmentObject private var appState: AppState

    var body: some View {
        NavigationStack {
            List {
                Section {
                    RingTestPanel()
                        .padding(.vertical, 8)
                } header: {
                    Text("Ring test")
                } footer: {
                    Text("Run it again after changing Focus, notification, or alarm settings.")
                }

                Section {
                    CheckRow(
                        title: "Notifications",
                        detail: notificationsDetail,
                        state: appState.notificationsAllowed ? .ok : .action,
                        actionTitle: appState.notificationAuthStatus == .notDetermined ? "Allow" : "Settings"
                    ) {
                        if appState.notificationAuthStatus == .notDetermined {
                            Task { await appState.requestNotificationPermission() }
                        } else {
                            appState.openSystemSettings()
                        }
                    }

                    CheckRow(
                        title: "Time Sensitive",
                        detail: appState.timeSensitiveSetting == .enabled
                            ? "Pages show up during Focus and scheduled summaries."
                            : "Turn on Time Sensitive Notifications for RingOps so Focus does not hold pages back.",
                        state: appState.timeSensitiveSetting == .enabled ? .ok : .action,
                        actionTitle: "Settings"
                    ) {
                        appState.openSystemSettings()
                    }

                    CheckRow(
                        title: "Ring through Silent mode",
                        detail: alarmsDetail,
                        state: alarmsState,
                        actionTitle: appState.alarmKitStatus == .notDetermined ? "Allow" : "Settings"
                    ) {
                        if appState.alarmKitStatus == .notDetermined {
                            Task { await appState.requestAlarmPermission() }
                        } else {
                            appState.openSystemSettings()
                        }
                    }

                    CheckRow(
                        title: "Critical Alerts",
                        detail: appState.criticalAlertSetting == .enabled
                            ? "Allowed. Pages marked critical play at full volume."
                            : "Not available. Apple grants this permission to each app individually, and RingOps does not have it yet, so iOS cannot show the request. Allowing alarms above covers the same need on iOS 26 and later.",
                        state: appState.criticalAlertSetting == .enabled ? .ok : .info,
                        actionTitle: nil,
                        action: nil
                    )
                } header: {
                    Text("Permissions")
                } footer: {
                    Text("Do not swipe RingOps away in the app switcher. iOS does not wake an app you force-quit, so a page then arrives as a plain notification, and Silent mode mutes it.")
                }

                Section {
                    LabeledContent("Server", value: URL(string: appState.baseURL)?.host ?? appState.baseURL)
                    LabeledContent("Status") { registrationLabel }
                    Button("Register again") {
                        Task { await appState.registerWithServer() }
                    }
                } header: {
                    Text("Relay")
                } footer: {
                    Text("The relay holds this iPhone's push token so your monitoring can reach it. Change the server in Settings to use your own.")
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("Setup")
            .refreshable {
                await appState.refreshDiagnostics()
                await appState.registerWithServer()
            }
            .task { await appState.refreshDiagnostics() }
        }
    }

    private var notificationsDetail: String {
        switch appState.notificationAuthStatus {
        case .authorized, .provisional, .ephemeral:
            return "Allowed. RingOps can reach you while it is closed."
        case .denied:
            return "Off. RingOps cannot reach you until you turn notifications on in Settings."
        default:
            return "Needed for every page. iOS asks once."
        }
    }

    private var alarmsState: CheckRow.State {
        switch appState.alarmKitStatus {
        case .authorized: return .ok
        case .unavailable: return .info
        default: return .action
        }
    }

    private var alarmsDetail: String {
        switch appState.alarmKitStatus {
        case .authorized:
            return "Allowed. Alarm and call pages ring full screen through Silent mode and Focus."
        case .denied:
            return "Off. Alarm pages follow the Silent switch. Turn on Alarms for RingOps in Settings."
        case .notDetermined:
            return "Lets alarm and call pages ring like your alarm clock, even in Silent mode."
        case .unavailable:
            return "Needs iOS 26 or later. On this version, keep the ringer on while you are on call."
        }
    }

    @ViewBuilder
    private var registrationLabel: some View {
        switch appState.registration {
        case .registered: StatusDot(color: Theme.ok, label: "Registered")
        case .registering: StatusDot(color: .secondary, label: "Registering")
        case .waitingForToken: StatusDot(color: Theme.warning, label: "Waiting for Apple")
        case .failed: StatusDot(color: Theme.alarm, label: "Not registered")
        }
    }
}

private struct CheckRow: View {
    enum State { case ok, action, info }

    let title: String
    let detail: String
    let state: State
    let actionTitle: String?
    let action: (() -> Void)?

    init(title: String, detail: String, state: State, actionTitle: String?, action: (() -> Void)?) {
        self.title = title
        self.detail = detail
        self.state = state
        self.actionTitle = actionTitle
        self.action = action
    }

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: symbol)
                .font(.body)
                .foregroundStyle(color)
                .frame(width: 24, height: 22)
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.body.weight(.semibold))
                Text(detail)
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            if state == .action, let actionTitle, let action {
                Button(actionTitle, action: action)
                    .buttonStyle(.bordered)
                    .controlSize(.small)
            }
        }
        .padding(.vertical, 4)
    }

    private var symbol: String {
        switch state {
        case .ok: return "checkmark.circle.fill"
        case .action: return "exclamationmark.circle.fill"
        case .info: return "info.circle"
        }
    }

    private var color: Color {
        switch state {
        case .ok: return Theme.ok
        case .action: return Theme.warning
        case .info: return .secondary
        }
    }
}
