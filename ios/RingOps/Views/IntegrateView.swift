import SwiftUI
import UIKit

struct IntegrateView: View {
    @EnvironmentObject private var appState: AppState
    @State private var copied: String?

    @State private var showKey = false

    @ViewBuilder
    private func preview(_ value: String) -> some View {
        if showKey {
            Text(value).textSelection(.enabled)
        } else {
            Text(value.replacingOccurrences(of: appState.settings.deviceKey, with: "••••••••"))
        }
    }

    private var quickURL: String {
        "\(appState.pushURL)/Database%20down/Primary%20is%20not%20responding?mode=alarm"
    }

    private var curlCommand: String {
        """
        curl -X POST \(appState.baseURL)/push \\
          -H 'Content-Type: application/json' \\
          -d '{
            "device_key": "\(appState.settings.deviceKey)",
            "title": "Database down",
            "body": "Primary is not responding",
            "mode": "notification"
          }'
        """
    }

    var body: some View {
        NavigationStack {
            List {
                if appState.baseURL == RingOpsConstants.defaultServerURL {
                    PhonePairingView(deviceKey: appState.settings.deviceKey)
                }
                Section {
                    preview(appState.pushURL)
                        .font(.callout.monospaced())
                        .privacySensitive()
                        .padding(.vertical, 4)
                    Button {
                        showKey.toggle()
                    } label: {
                        Label(showKey ? "Hide device key" : "Show device key", systemImage: showKey ? "eye.slash" : "eye")
                            .font(.subheadline)
                    }
                    .buttonStyle(.borderless)
                    HStack(spacing: 12) {
                        Button {
                            copy(appState.pushURL, label: "push URL")
                        } label: {
                            Label(copied == "push URL" ? "Copied" : "Copy", systemImage: copied == "push URL" ? "checkmark" : "doc.on.doc")
                        }
                        .buttonStyle(.bordered)
                        if let url = URL(string: appState.pushURL) {
                            ShareLink(item: url) {
                                Label("Share", systemImage: "square.and.arrow.up")
                            }
                            .buttonStyle(.bordered)
                        }
                    }
                } header: {
                    Label("Private push URL", systemImage: "lock")
                } footer: {
                    Text("Copy and Share include the full key. Anyone with this URL can page this iPhone. Keep it in your monitoring tool's secrets. If it leaks, rotate the device key in Settings.")
                }

                Section {
                    snippet(quickURL, label: "GET URL")
                } header: {
                    Text("Quick test from a browser or script")
                } footer: {
                    Text("Notifications escalate to an alarm after 1 minute unless acknowledged or disabled. Use ?auto_upgrade=false for notification only or ?mode=alarm to ring immediately.")
                }

                Section {
                    snippet(curlCommand, label: "cURL")
                } header: {
                    Text("JSON request")
                } footer: {
                    Text("Compatible with Bark clients. Send the same incident_id again to update an alert instead of creating a new one.")
                }

                Section("Fields") {
                    FieldRow(name: "mode", detail: "notification, alarm, or call")
                    FieldRow(name: "auto_upgrade", detail: "false for notification only")
                    FieldRow(name: "upgrade_after", detail: "1–86400 seconds, default 60")
                    FieldRow(name: "upgrade_to", detail: "alarm or call")
                    FieldRow(name: "title, body", detail: "What is wrong, shown on the lock screen")
                    FieldRow(name: "incident_id", detail: "Your ID for the incident, used for acknowledgement")
                    FieldRow(name: "ack_url", detail: "Called with a POST when someone acknowledges")
                    FieldRow(name: "group", detail: "Stable name for muting one source, such as staging")
                    FieldRow(name: "caller", detail: "Name shown for call pages")
                    FieldRow(name: "url", detail: "Runbook or dashboard link on the incident screen")
                    Link(destination: URL(string: "https://captern.app/docs/integrations")!) {
                        Label("Monitoring integrations", systemImage: "link")
                    }
                    Link(destination: URL(string: "https://captern.app/docs/api")!) {
                        Label("Full API reference", systemImage: "book")
                    }
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("Integrate")
            .onDisappear { showKey = false }
        }
    }

    private func snippet(_ text: String, label: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            ScrollView(.horizontal, showsIndicators: false) {
                preview(text)
                    .font(.footnote.monospaced())
                    .privacySensitive()
                    .fixedSize()
                    .padding(.vertical, 4)
            }
            Button {
                copy(text, label: label)
            } label: {
                Label(copied == label ? "Copied" : "Copy \(label)", systemImage: copied == label ? "checkmark" : "doc.on.doc")
                    .font(.subheadline)
            }
        }
    }

    private func copy(_ value: String, label: String) {
        UIPasteboard.general.string = value
        copied = label
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
            if copied == label { copied = nil }
        }
    }
}

private struct FieldRow: View {
    let name: String
    let detail: String

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(name).font(.callout.monospaced().weight(.medium))
            Text(detail).font(.subheadline).foregroundStyle(.secondary)
        }
        .padding(.vertical, 2)
    }
}
