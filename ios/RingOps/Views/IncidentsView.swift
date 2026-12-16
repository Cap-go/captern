import SwiftUI

struct IncidentsView: View {
    @EnvironmentObject private var appState: AppState
    @State private var showingTest = false
    @State private var confirmClear = false

    private var open: [RingOpsAlert] {
        appState.alerts.filter { !$0.isAcknowledged }
    }

    private var history: [RingOpsAlert] {
        appState.alerts.filter { $0.isAcknowledged }
    }

    var body: some View {
        NavigationStack {
            Group {
                if appState.alerts.isEmpty {
                    emptyState
                } else {
                    list
                }
            }
            .navigationTitle("Incidents")
            .toolbar {
                if !appState.alerts.isEmpty {
                    ToolbarItem(placement: .topBarTrailing) {
                        Menu {
                            Button {
                                showingTest = true
                            } label: {
                                Label("Send a test page", systemImage: "lock.iphone")
                            }
                            Button(role: .destructive) {
                                confirmClear = true
                            } label: {
                                Label("Clear all", systemImage: "trash")
                            }
                        } label: {
                            Image(systemName: "ellipsis.circle")
                        }
                        .accessibilityLabel("More")
                    }
                }
            }
            .confirmationDialog("Clear all incidents from this iPhone?", isPresented: $confirmClear, titleVisibility: .visible) {
                Button("Clear all", role: .destructive) { appState.clearAlerts() }
            } message: {
                Text("This only removes the local history. It does not acknowledge anything on the relay.")
            }
            .sheet(isPresented: $showingTest) {
                NavigationStack {
                    ScrollView {
                        RingTestPanel()
                            .padding(20)
                    }
                    .navigationTitle("Ring test")
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .topBarTrailing) {
                            Button("Done") { showingTest = false }
                        }
                    }
                }
                .environmentObject(appState)
                .presentationDetents([.medium, .large])
            }
            .refreshable { appState.reloadFromSharedStore() }
        }
    }

    private var emptyState: some View {
        ContentUnavailableView {
            Label("No incidents", systemImage: "bell.slash")
        } description: {
            Text("Pages sent to your push URL show up here. Copy the URL from Integrate, or send a test page to check that this iPhone rings.")
        } actions: {
            Button("Send a test page") { showingTest = true }
                .buttonStyle(.bordered)
        }
    }

    private var list: some View {
        List {
            if !open.isEmpty {
                Section("Open") {
                    ForEach(open) { row($0) }
                }
            }
            if !history.isEmpty {
                Section("Acknowledged") {
                    ForEach(history) { row($0) }
                }
            }
        }
        .listStyle(.insetGrouped)
    }

    private func row(_ alert: RingOpsAlert) -> some View {
        Button {
            appState.openIncident(alert)
        } label: {
            IncidentRow(alert: alert)
        }
        .buttonStyle(.plain)
        .swipeActions(edge: .leading) {
            if !alert.isAcknowledged {
                Button {
                    appState.acknowledge(alert: alert)
                } label: {
                    Label("Acknowledge", systemImage: "checkmark")
                }
                .tint(Theme.ok)
            }
        }
        .swipeActions(edge: .trailing) {
            Button(role: .destructive) {
                appState.deleteAlert(alert)
            } label: {
                Label("Delete", systemImage: "trash")
            }
            // The app-wide ink tint is near-white in dark mode, which would hide the white icon.
            .tint(.red)
        }
    }
}

private struct IncidentRow: View {
    let alert: RingOpsAlert

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: alert.mode.symbolName)
                .font(.body)
                .foregroundStyle(alert.isAcknowledged ? Color.secondary : Theme.alarm)
                .frame(width: 24, height: 24)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline) {
                    Text(alert.title)
                        .font(.body.weight(.semibold))
                        .lineLimit(1)
                    Spacer(minLength: 8)
                    Text(alert.createdAt, format: .relative(presentation: .named))
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                if !alert.body.isEmpty {
                    Text(alert.body)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
                if alert.isTest {
                    Text("Ring test")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(.secondary)
                }
            }
        }
        .padding(.vertical, 4)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint(alert.isAcknowledged ? "Acknowledged" : "Open incident")
    }
}
