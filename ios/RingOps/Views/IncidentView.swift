import SwiftUI

/// Shown when the person taps a page (or returns to the app right after one rang).
/// It answers "what is wrong?" first, then offers Acknowledge as the main action.
struct IncidentView: View {
    @EnvironmentObject private var appState: AppState
    @Environment(\.dismiss) private var dismiss

    let alertId: String
    let fallback: RingOpsAlert
    @State private var snoozed = false

    private var alert: RingOpsAlert {
        appState.alerts.first { $0.id == alertId } ?? fallback
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    header
                    MuteControls(alert: alert)
                    if !alert.body.isEmpty {
                        Text(alert.body)
                            .font(.body)
                            .foregroundStyle(.primary)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    details
                    if alert.isTest {
                        testNote
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 8)
                .padding(.bottom, 24)
            }
            .safeAreaInset(edge: .bottom) { actions }
            .background(Color(UIColor.systemGroupedBackground))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    HStack(spacing: 8) {
                        BrandMark(size: 22)
                        Text("Captern").font(.headline)
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Close") {
                        SoundPlayer.shared.stop()
                        dismiss()
                    }
                }
            }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: alert.mode.symbolName)
                Text(alert.isAcknowledged ? "Acknowledged" : (alert.isTest ? "Test \(alert.mode.shortName.lowercased())" : "Open incident"))
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(alert.isAcknowledged ? Theme.ok : Theme.alarm)

            Text(alert.title)
                .font(.title.weight(.bold))
                .fixedSize(horizontal: false, vertical: true)

            if let subtitle = alert.subtitle, !subtitle.isEmpty {
                Text(subtitle)
                    .font(.headline)
                    .foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }

    /// How this page reached the phone, from the receipt the extension or the app wrote.
    private var deliveryDescription: String {
        guard let receipt = DeliveryReceipts.receipt(for: alert.incidentId) else {
            return "Notification"
        }
        if receipt.alarm == "muted" { return "Muted on this phone" }
        if receipt.rangAsAlarm {
            return "System alarm (rings through Silent mode)"
        }
        return "Notification only. Allow Alarms in Setup so pages ring through Silent mode."
    }

    private var details: some View {
        VStack(spacing: 0) {
            DetailRow(label: "Received", value: alert.createdAt.formatted(date: .abbreviated, time: .standard))
            if let caller = alert.caller, !caller.isEmpty {
                Divider()
                DetailRow(label: "From", value: caller)
            }
            Divider()
            DetailRow(label: "Type", value: alert.mode.displayName)
            if let acked = alert.acknowledgedAt {
                Divider()
                DetailRow(label: "Acknowledged", value: acked.formatted(date: .omitted, time: .standard))
            }
            if alert.mode == .alarm || alert.mode == .call {
                Divider()
                DetailRow(label: "Delivered as", value: deliveryDescription)
            }
            Divider()
            DetailRow(label: "Incident ID", value: alert.incidentId, monospaced: true)
            if let link = alert.url, let url = URL(string: link) {
                Divider()
                Link(destination: url) {
                    HStack {
                        Text("Open runbook or dashboard")
                        Spacer()
                        Image(systemName: "arrow.up.right")
                    }
                    .padding(.vertical, 12)
                }
            }
        }
        .padding(.horizontal, 16)
        .background(Color(UIColor.secondarySystemGroupedBackground))
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private var testNote: some View {
        Label {
            Text(alert.isAcknowledged
                ? "Your phone received the test and the relay recorded your acknowledgement. Real pages will reach you the same way."
                : "This page came from a ring test. Acknowledge it to confirm the full path works.")
        } icon: {
            Image(systemName: "checkmark.seal")
        }
        .font(.subheadline)
        .foregroundStyle(.secondary)
    }

    private var actions: some View {
        VStack(spacing: 10) {
            if alert.isAcknowledged {
                Button("Done") { dismiss() }
                    .buttonStyle(PrimaryButtonStyle())
            } else {
                Button {
                    appState.acknowledge(alert: alert)
                } label: {
                    Label("Acknowledge", systemImage: "checkmark")
                }
                .buttonStyle(PrimaryButtonStyle())

                HStack(spacing: 10) {
                    Button {
                        appState.snooze(alert: alert)
                        snoozed = true
                    } label: {
                        Text(snoozed ? "Snoozed" : "Snooze \(max(1, alert.snoozeSeconds / 60)) min")
                    }
                    .buttonStyle(SecondaryButtonStyle())
                    .disabled(snoozed)

                    Button {
                        SoundPlayer.shared.speak(text: alert.spokenSummary)
                    } label: {
                        Label("Read aloud", systemImage: "speaker.wave.2")
                    }
                    .buttonStyle(SecondaryButtonStyle())
                }
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 12)
        .padding(.bottom, 8)
        .background(.bar)
    }
}

private struct DetailRow: View {
    let label: String
    let value: String
    var monospaced = false

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 16) {
            Text(label)
                .foregroundStyle(.secondary)
            Spacer(minLength: 8)
            Text(value)
                .font(monospaced ? .callout.monospaced() : .body)
                .multilineTextAlignment(.trailing)
                .textSelection(.enabled)
        }
        .padding(.vertical, 12)
    }
}
