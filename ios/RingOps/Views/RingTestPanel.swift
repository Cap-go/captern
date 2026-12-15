import Combine
import SwiftUI

/// Sends a real page to this phone from outside the app and tracks it until it is acknowledged.
/// Two ways in: open the test link (Safari or another device), or ask the relay to ring in 20 s.
struct RingTestPanel: View {
    @EnvironmentObject private var appState: AppState
    @State private var mode: AlertMode = .alarm
    @State private var isScheduling = false
    @State private var errorMessage: String?
    @State private var now = Date()

    private let timer = Timer.publish(every: 1, on: .main, in: .common).autoconnect()
    private let inAppDelay = 20

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if let received = appState.receivedTestAlert {
                resultView(received)
            } else if let test = appState.ringTest {
                waitingView(test)
            } else {
                startView
            }
            if let errorMessage {
                Label(errorMessage, systemImage: "exclamationmark.triangle")
                    .font(.footnote)
                    .foregroundStyle(Theme.alarm)
            }
        }
        .onReceive(timer) { now = $0 }
    }

    // MARK: Start

    private var startView: some View {
        VStack(alignment: .leading, spacing: 16) {
            Picker("Test type", selection: $mode) {
                Text("Alarm").tag(AlertMode.alarm)
                Text("Incoming call").tag(AlertMode.call)
            }
            .pickerStyle(.segmented)

            registrationLine

            Button {
                openTestLink()
            } label: {
                Label("Open test link in Safari", systemImage: "safari")
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(appState.registration != .registered)

            Button {
                Task { await ringFromApp() }
            } label: {
                if isScheduling {
                    ProgressView()
                } else {
                    Text("Ring me in \(inAppDelay) seconds")
                }
            }
            .buttonStyle(SecondaryButtonStyle())
            .disabled(appState.registration != .registered || isScheduling)

            if let url = appState.testPageURL(mode: mode) {
                ShareLink(item: url) {
                    Label("Send the test link to your computer", systemImage: "square.and.arrow.up")
                        .font(.subheadline)
                }
                .disabled(appState.registration != .registered)
            }
        }
    }

    @ViewBuilder
    private var registrationLine: some View {
        switch appState.registration {
        case .registered:
            StatusDot(color: Theme.ok, label: "This iPhone is registered with \(URL(string: appState.baseURL)?.host ?? appState.baseURL)")
        case .registering:
            HStack(spacing: 8) {
                ProgressView().controlSize(.small)
                Text("Registering this iPhone…").font(.footnote).foregroundStyle(.secondary)
            }
        case .waitingForToken:
            HStack(spacing: 8) {
                ProgressView().controlSize(.small)
                Text("Waiting for a push token from Apple…").font(.footnote).foregroundStyle(.secondary)
            }
        case let .failed(message):
            VStack(alignment: .leading, spacing: 6) {
                StatusDot(color: Theme.alarm, label: message)
                Button("Try again") { Task { await appState.registerWithServer() } }
                    .font(.footnote.weight(.semibold))
            }
        }
    }

    // MARK: Waiting

    private func waitingView(_ test: AppState.RingTest) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            if let fireAt = test.fireAt, fireAt > now {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text("\(Int(ceil(fireAt.timeIntervalSince(now))))")
                        .font(.system(size: 48, weight: .bold, design: .rounded).monospacedDigit())
                    Text("seconds").font(.headline).foregroundStyle(.secondary)
                }
                Text("Lock your iPhone now with the side button, and do not swipe RingOps away. The test \(test.mode.shortName.lowercased()) rings when the countdown ends.")
                    .font(.body)
            } else {
                HStack(spacing: 10) {
                    ProgressView()
                    Text("Waiting for the test page…").font(.headline)
                }
                Text(test.fireAt == nil
                    ? "Lock your iPhone while the test page counts down in Safari. When it rings, tap the alert to come back here."
                    : "It should ring any moment. When it does, tap the alert to come back here.")
                    .font(.body)
            }

            if isOverdue(test) {
                troubleshooting
            }

            Button("Cancel test") { appState.clearRingTest() }
                .font(.subheadline)
        }
    }

    private func isOverdue(_ test: AppState.RingTest) -> Bool {
        let reference = test.fireAt ?? test.startedAt.addingTimeInterval(TimeInterval(30))
        return now.timeIntervalSince(reference) > 45
    }

    private var troubleshooting: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Nothing yet?").font(.subheadline.weight(.semibold))
            Text("Check that notifications are allowed, that Focus allows Time Sensitive notifications, and that the phone has a network connection. The test page in Safari shows the delivery error if Apple rejected the push.")
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(UIColor.tertiarySystemFill))
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    // MARK: Result

    private func resultView(_ alert: RingOpsAlert) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            if let receipt = DeliveryReceipts.receipt(for: alert.incidentId), !receipt.rangAsAlarm {
                VStack(alignment: .leading, spacing: 4) {
                    Label("It arrived as a notification only", systemImage: "speaker.slash.fill")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.warning)
                    Text("Silent mode mutes plain notifications. Allow Alarms for RingOps in Setup so pages ring like an alarm clock, then test again.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
            if alert.isAcknowledged {
                Label("It rang and you acknowledged it", systemImage: "checkmark.circle.fill")
                    .font(.headline)
                    .foregroundStyle(Theme.ok)
                Text("Received \(alert.createdAt.formatted(date: .omitted, time: .standard)). The relay recorded your acknowledgement, so the full path works.")
                    .font(.body)
                Button("Run another test") { appState.clearRingTest() }
                    .font(.subheadline)
            } else {
                Label("Your phone received the test", systemImage: "bell.badge.fill")
                    .font(.headline)
                Text("Open it and tap Acknowledge to finish.")
                    .font(.body)
                Button("Open test page") { appState.openIncident(alert) }
                    .buttonStyle(PrimaryButtonStyle())
            }
        }
    }

    // MARK: Actions

    private func openTestLink() {
        errorMessage = nil
        guard let url = appState.testPageURL(mode: mode) else { return }
        appState.beginRingTest(mode: mode)
        UIApplication.shared.open(url)
    }

    private func ringFromApp() async {
        errorMessage = nil
        isScheduling = true
        defer { isScheduling = false }
        do {
            try await appState.scheduleRingTest(mode: mode, delay: inAppDelay)
        } catch {
            errorMessage = error.localizedDescription
        }
    }
}
