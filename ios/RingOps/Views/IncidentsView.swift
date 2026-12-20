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
            .safeAreaInset(edge: .top, spacing: 0) {
                if let rules = appState.settings.mutes, !rules.isEmpty {
                    TimelineView(.periodic(from: .now, by: 15)) { context in
                        let active = rules.filter { $0.value > context.date }
                        if !active.isEmpty {
                            let scope = active[""] != nil ? "All alerts" : active.count == 1 ? "1 source" : "\(active.count) sources"
                            Label("\(scope) muted · Manage in Settings", systemImage: "bell.slash.fill")
                                .font(.footnote.weight(.medium))
                                .padding(12)
                                .frame(maxWidth: .infinity)
                                .background(.orange.opacity(0.14))
                        }
                    }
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
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                BeaconBanner()
                Text("No incidents yet").font(.title2.weight(.semibold))
                Text("Connect a monitor in Integrate, or send a test page to check that this iPhone rings.")
                    .foregroundStyle(.secondary)
                Button("Send a test page") { showingTest = true }
                    .buttonStyle(PrimaryButtonStyle())
            }
            .padding(20)
            .frame(maxWidth: 560)
        }
    }

    private var list: some View {
        List {
            if !open.isEmpty {
                Section("Open (\(open.count))") {
                    ForEach(open) { row($0) }
                }
            }
            if !history.isEmpty {
                Section("Acknowledged (\(history.count))") {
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
            VStack(alignment: .leading, spacing: 6) {
                HStack(alignment: .firstTextBaseline) {
                    Text(alert.isTest ? "Ring test" : alert.mode.shortName)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(alert.isAcknowledged ? Color.secondary : Theme.alarm)
                    Spacer(minLength: 8)
                    Text(alert.createdAt, format: .relative(presentation: .named))
                        .font(.caption.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
                if let source = alert.muteSource {
                    Text(source).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Text(alert.title)
                    .font(.headline)
                    .lineLimit(2)
                if !alert.body.isEmpty {
                    Text(alert.body)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
            }
        }
        .padding(.vertical, 8)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint(alert.isAcknowledged ? "Acknowledged" : "Open incident")
    }
}
