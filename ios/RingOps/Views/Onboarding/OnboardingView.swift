import SwiftUI

/// First run: explain what RingOps does, ask for each permission with the reason,
/// then prove it rings with the app closed.
struct OnboardingView: View {
    @EnvironmentObject private var appState: AppState

    enum Step: Hashable {
        case welcome, notifications, alarms, test
    }

    @State private var step: Step = .welcome
    @State private var isRequesting = false

    private var steps: [Step] {
        AlarmKitCoordinator.isSupported ? [.welcome, .notifications, .alarms, .test] : [.welcome, .notifications, .test]
    }

    var body: some View {
        VStack(spacing: 0) {
            if step != .welcome {
                progress
                    .padding(.horizontal, 24)
                    .padding(.top, 12)
            }
            ScrollView {
                content
                    .padding(.horizontal, 24)
                    .padding(.top, step == .welcome ? 72 : 32)
                    .padding(.bottom, 24)
                    .frame(maxWidth: 560)
                    .frame(maxWidth: .infinity)
            }
            .scrollBounceBehavior(.basedOnSize)
            footer
        }
        .background(Color(UIColor.systemBackground))
        .animation(.easeOut(duration: 0.25), value: step)
    }

    // MARK: Progress

    private var progress: some View {
        let index = steps.firstIndex(of: step) ?? 0
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Button {
                    if index > 0 { step = steps[index - 1] }
                } label: {
                    Image(systemName: "chevron.left")
                        .font(.body.weight(.semibold))
                        .frame(width: 44, height: 44, alignment: .leading)
                }
                .accessibilityLabel("Back")
                Spacer()
                Text("Step \(index) of \(steps.count - 1)")
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(.secondary)
            }
            GeometryReader { geo in
                ZStack(alignment: .leading) {
                    Capsule().fill(Color(UIColor.tertiarySystemFill))
                    Capsule().fill(Theme.ink)
                        .frame(width: geo.size.width * CGFloat(index) / CGFloat(max(1, steps.count - 1)))
                }
            }
            .frame(height: 4)
        }
    }

    // MARK: Content

    @ViewBuilder
    private var content: some View {
        switch step {
        case .welcome: welcome
        case .notifications: notifications
        case .alarms: alarms
        case .test: test
        }
    }

    private var welcome: some View {
        VStack(alignment: .leading, spacing: 20) {
            BrandMark(size: 72)
            Text("Get paged when production breaks.")
                .font(.largeTitle.weight(.bold))
                .fixedSize(horizontal: false, vertical: true)
            Text("RingOps gives this iPhone a private push URL. When your monitoring calls it, the phone rings like an alarm or an incoming call, even when it is locked and RingOps is closed.")
                .font(.body)
                .foregroundStyle(.secondary)
            VStack(alignment: .leading, spacing: 14) {
                Fact(symbol: "bell.badge", text: "Allow notifications and alarms. We explain each one before iOS asks.")
                Fact(symbol: "lock.iphone", text: "Send a test page and check that it rings with the app closed.")
                Fact(symbol: "link", text: "Copy your push URL into Grafana, Alertmanager, Uptime Kuma or any webhook.")
            }
            .padding(.top, 8)
            Text("Setup takes about two minutes.")
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
    }

    private var notifications: some View {
        PermissionPage(
            symbol: "bell.badge",
            title: "Allow notifications",
            reason: "Pages from your monitoring arrive as notifications. Without this permission, RingOps cannot reach you while the app is closed.",
            facts: [
                ("clock.badge.exclamationmark", "Pages are marked Time Sensitive, so they show up during Focus and scheduled summaries."),
                ("waveform", "Each page plays a ringtone for up to 30 seconds."),
                ("hand.raised", "RingOps only sends what your monitoring sends. No marketing notifications."),
            ],
            status: notificationStatus
        )
    }

    private var alarms: some View {
        PermissionPage(
            symbol: "alarm",
            title: "Allow alarms",
            reason: "With alarms allowed, an alarm or call page rings like your alarm clock: full screen on the lock screen, through Silent mode and Focus, until you stop it.",
            facts: [
                ("speaker.slash", "Without it, the Silent switch mutes notification sounds."),
                ("slider.horizontal.3", "Only pages sent with mode alarm or call use it. Plain notifications stay quiet."),
            ],
            status: alarmStatus
        )
    }

    private var test: some View {
        VStack(alignment: .leading, spacing: 20) {
            Image(systemName: "lock.iphone")
                .font(.system(size: 40, weight: .regular))
                .foregroundStyle(Theme.ink)
            Text("Test it with the app closed")
                .font(.largeTitle.weight(.bold))
                .fixedSize(horizontal: false, vertical: true)
            Text("A page never arrives while you are looking at RingOps. Open the test link, lock your phone, and check that it rings. When it does, tap the alert: RingOps opens on the incident so you can acknowledge it.")
                .font(.body)
                .foregroundStyle(.secondary)
            RingTestPanel()
                .padding(.top, 4)
        }
    }

    // MARK: Status lines

    private var notificationStatus: PermissionPage.Status? {
        switch appState.notificationAuthStatus {
        case .authorized, .provisional, .ephemeral:
            return .granted("Notifications are allowed.")
        case .denied:
            return .denied("Notifications are off for RingOps. Turn them on in Settings, or RingOps cannot reach you.")
        default:
            return nil
        }
    }

    private var alarmStatus: PermissionPage.Status? {
        switch appState.alarmKitStatus {
        case .authorized: return .granted("Alarms are allowed.")
        case .denied: return .denied("Alarms are off for RingOps. Pages will follow the Silent switch.")
        default: return nil
        }
    }

    // MARK: Footer

    private var footer: some View {
        VStack(spacing: 8) {
            switch step {
            case .welcome:
                Button("Set up RingOps") { step = .notifications }
                    .buttonStyle(PrimaryButtonStyle())
            case .notifications:
                permissionButtons(
                    granted: appState.notificationsAllowed,
                    denied: appState.notificationAuthStatus == .denied,
                    allowTitle: "Allow notifications",
                    request: { await appState.requestNotificationPermission() },
                    next: nextStep(after: .notifications)
                )
            case .alarms:
                permissionButtons(
                    granted: appState.alarmKitStatus == .authorized,
                    denied: appState.alarmKitStatus == .denied,
                    allowTitle: "Allow alarms",
                    request: { await appState.requestAlarmPermission() },
                    next: .test
                )
            case .test:
                Button(appState.receivedTestAlert?.isAcknowledged == true ? "Finish setup" : "Finish without testing") {
                    appState.clearRingTest()
                    appState.hasCompletedOnboarding = true
                }
                .buttonStyle(appState.receivedTestAlert?.isAcknowledged == true ? AnyButtonStyle(PrimaryButtonStyle()) : AnyButtonStyle(SecondaryButtonStyle()))
            }
        }
        .padding(.horizontal, 24)
        .padding(.top, 12)
        .padding(.bottom, 12)
        .frame(maxWidth: 560)
        .frame(maxWidth: .infinity)
        .background(.bar)
    }

    private func nextStep(after current: Step) -> Step {
        guard let index = steps.firstIndex(of: current), index + 1 < steps.count else { return .test }
        return steps[index + 1]
    }

    @ViewBuilder
    private func permissionButtons(
        granted: Bool,
        denied: Bool,
        allowTitle: String,
        request: @escaping () async -> Void,
        next: Step
    ) -> some View {
        if granted {
            Button("Continue") { step = next }
                .buttonStyle(PrimaryButtonStyle())
        } else if denied {
            Button("Open Settings") { appState.openSystemSettings() }
                .buttonStyle(PrimaryButtonStyle())
            Button("Continue without it") { step = next }
                .buttonStyle(SecondaryButtonStyle())
        } else {
            Button {
                Task {
                    isRequesting = true
                    await request()
                    isRequesting = false
                }
            } label: {
                if isRequesting { ProgressView().tint(Theme.onInk) } else { Text(allowTitle) }
            }
            .buttonStyle(PrimaryButtonStyle())
            .disabled(isRequesting)
            Button("Not now") { step = next }
                .buttonStyle(SecondaryButtonStyle())
        }
    }
}

private struct Fact: View {
    let symbol: String
    let text: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 14) {
            Image(systemName: symbol)
                .font(.body.weight(.medium))
                .foregroundStyle(Theme.ink)
                .frame(width: 24)
            Text(text)
                .font(.body)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

private struct PermissionPage: View {
    enum Status {
        case granted(String)
        case denied(String)
    }

    let symbol: String
    let title: String
    let reason: String
    let facts: [(String, String)]
    let status: Status?

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            Image(systemName: symbol)
                .font(.system(size: 40, weight: .regular))
                .foregroundStyle(Theme.ink)
            Text(title)
                .font(.largeTitle.weight(.bold))
            Text(reason)
                .font(.body)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 14) {
                ForEach(facts, id: \.1) { fact in
                    Fact(symbol: fact.0, text: fact.1)
                }
            }
            .padding(.top, 4)
            if let status {
                switch status {
                case let .granted(text):
                    Label(text, systemImage: "checkmark.circle.fill")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.ok)
                case let .denied(text):
                    Label(text, systemImage: "exclamationmark.circle.fill")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Theme.warning)
                }
            }
        }
    }
}

/// Type-erased ButtonStyle so a single button can switch styles with state.
struct AnyButtonStyle: ButtonStyle {
    private let make: (Configuration) -> AnyView

    init<S: ButtonStyle>(_ style: S) {
        make = { AnyView(style.makeBody(configuration: $0)) }
    }

    func makeBody(configuration: Configuration) -> some View {
        make(configuration)
    }
}
