import SwiftUI

struct AlertsFeedView: View {
    @EnvironmentObject private var appState: AppState
    @State private var filterMode: AlertMode? = nil
    @State private var selectedAlert: RingOpsAlert? = nil

    private var filteredAlerts: [RingOpsAlert] {
        guard let filterMode else { return appState.alerts }
        return appState.alerts.filter { $0.mode == filterMode }
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack(spacing: 10) {
                        Button {
                            appState.triggerDemoAlert(mode: .alarm)
                        } label: {
                            Label("Test Alarm", systemImage: "alarm.waves.left.and.right.fill")
                                .font(.subheadline.weight(.semibold))
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(.red)

                        Button {
                            appState.triggerDemoAlert(mode: .call)
                        } label: {
                            Label("Test Call", systemImage: "phone.arrow.down.left.fill")
                                .font(.subheadline.weight(.semibold))
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(.orange)
                    }
                    .listRowInsets(EdgeInsets(top: 10, leading: 12, bottom: 10, trailing: 12))
                } header: {
                    Text("Instant On-Call Simulator")
                }

                Section {
                    Picker("Filter", selection: $filterMode) {
                        Text("All").tag(Optional<AlertMode>.none)
                        ForEach(AlertMode.allCases, id: \.self) { mode in
                            Text(mode.displayName).tag(Optional(mode))
                        }
                    }
                    .pickerStyle(.segmented)
                    .listRowBackground(Color.clear)
                }

                if filteredAlerts.isEmpty {
                    ContentUnavailableView(
                        "No Alerts Yet",
                        systemImage: "bell.slash",
                        description: Text("Send a push using your Endpoints URL or tap Test Alarm / Test Call above.")
                    )
                } else {
                    Section("Incident Timeline (\(filteredAlerts.count))") {
                        ForEach(filteredAlerts) { alert in
                            AlertRowView(alert: alert)
                                .contentShape(Rectangle())
                                .onTapGesture {
                                    selectedAlert = alert
                                }
                                .swipeActions(edge: .leading) {
                                    if !alert.isAcknowledged {
                                        Button {
                                            appState.acknowledge(alert: alert, speakSummary: false)
                                        } label: {
                                            Label("Ack", systemImage: "checkmark.circle.fill")
                                        }
                                        .tint(.green)
                                    }
                                }
                                .swipeActions(edge: .trailing) {
                                    Button(role: .destructive) {
                                        appState.deleteAlert(alert)
                                    } label: {
                                        Label("Delete", systemImage: "trash")
                                    }
                                }
                        }
                    }
                }
            }
            .navigationTitle("RingOps")
            .toolbar {
                if !appState.alerts.isEmpty {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button("Clear", role: .destructive) {
                            appState.clearAlerts()
                        }
                    }
                }
            }
            .sheet(item: $selectedAlert) { alert in
                AlertDetailSheet(alert: alert)
                    .environmentObject(appState)
            }
        }
    }
}

private struct AlertRowView: View {
    let alert: RingOpsAlert

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Image(systemName: iconName)
                    .foregroundStyle(badgeColor)
                Text(alert.title)
                    .font(.headline)
                    .lineLimit(1)
                Spacer()
                if alert.isAcknowledged {
                    Text("ACKED")
                        .font(.caption2.weight(.bold))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(Color.green.opacity(0.2))
                        .foregroundStyle(.green)
                        .clipShape(Capsule())
                } else {
                    Text(alert.mode.displayName.uppercased())
                        .font(.caption2.weight(.bold))
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(badgeColor.opacity(0.2))
                        .foregroundStyle(badgeColor)
                        .clipShape(Capsule())
                }
            }
            if let subtitle = alert.subtitle, !subtitle.isEmpty {
                Text(subtitle)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(.secondary)
            }
            if !alert.body.isEmpty {
                Text(alert.body)
                    .font(.subheadline)
                    .foregroundStyle(.primary.opacity(0.9))
                    .lineLimit(2)
            }
            HStack {
                Text(alert.createdAt, style: .relative)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                Spacer()
                Text("ID: \(alert.incidentId)")
                    .font(.caption2.monospaced())
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
        }
        .padding(.vertical, 4)
    }

    private var iconName: String {
        switch alert.mode {
        case .call: return "phone.fill"
        case .alarm: return "exclamationmark.triangle.fill"
        case .notification: return "bell.fill"
        }
    }

    private var badgeColor: Color {
        switch alert.mode {
        case .call: return .orange
        case .alarm: return .red
        case .notification: return .blue
        }
    }
}

private struct AlertDetailSheet: View {
    @EnvironmentObject private var appState: AppState
    @Environment(\.dismiss) private var dismiss
    let alert: RingOpsAlert

    var body: some View {
        NavigationStack {
            List {
                Section("Incident") {
                    LabeledContent("Title", value: alert.title)
                    if let subtitle = alert.subtitle {
                        LabeledContent("Subtitle", value: subtitle)
                    }
                    LabeledContent("Mode", value: alert.mode.displayName)
                    LabeledContent("Level", value: alert.level.displayName)
                    LabeledContent("Sound", value: alert.sound)
                    LabeledContent("Incident ID", value: alert.incidentId)
                    if let caller = alert.caller {
                        LabeledContent("Caller", value: caller)
                    }
                    if let acked = alert.acknowledgedAt {
                        LabeledContent("Acknowledged", value: acked.formatted())
                    }
                }

                if !alert.body.isEmpty {
                    Section("Payload Body") {
                        Text(alert.body)
                            .font(.body)
                            .textSelection(.enabled)
                    }
                }

                Section("Actions") {
                    if !alert.isAcknowledged {
                        Button {
                            appState.acknowledge(alert: alert, speakSummary: false)
                            dismiss()
                        } label: {
                            Label("Acknowledge Incident", systemImage: "checkmark.shield.fill")
                                .foregroundStyle(.green)
                        }
                    }

                    Button {
                        SoundPlayer.shared.speak(text: alert.spokenSummary)
                    } label: {
                        Label("Read Aloud (TTS)", systemImage: "speaker.wave.2.fill")
                    }

                    if alert.mode == .alarm || alert.mode == .call {
                        Button {
                            dismiss()
                            appState.presentOverlay(for: alert)
                        } label: {
                            Label("Open Full-Screen Overlay", systemImage: "arrow.up.left.and.arrow.down.right")
                        }
                    }
                }
            }
            .navigationTitle("Alert Details")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Done") { dismiss() }
                }
            }
        }
    }
}
