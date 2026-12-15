import SwiftUI

struct AlarmAlertView: View {
    @EnvironmentObject private var appState: AppState
    let alert: RingOpsAlert
    @State private var pulse = false

    var body: some View {
        ZStack {
            LinearGradient(
                colors: [Color(red: 0.25, green: 0.02, blue: 0.04), Color(red: 0.06, green: 0.03, blue: 0.06)],
                startPoint: .top,
                endPoint: .bottom
            )
            .ignoresSafeArea()

            VStack(spacing: 24) {
                Spacer()

                ZStack {
                    Circle()
                        .stroke(Color.red.opacity(0.35), lineWidth: 3)
                        .frame(width: 164, height: 164)
                        .scaleEffect(pulse ? 1.25 : 0.92)
                        .opacity(pulse ? 0.0 : 0.9)

                    Circle()
                        .fill(Color.red.opacity(0.25))
                        .frame(width: 120, height: 120)

                    Image(systemName: "alarm.waves.left.and.right.fill")
                        .font(.system(size: 52))
                        .foregroundStyle(.white)
                }
                .onAppear {
                    withAnimation(.easeOut(duration: 1.2).repeatForever(autoreverses: false)) {
                        pulse = true
                    }
                }

                Text("ON-CALL ALARM")
                    .font(.caption.weight(.black))
                    .tracking(2)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 6)
                    .background(Color.red)
                    .foregroundStyle(.white)
                    .clipShape(Capsule())

                VStack(spacing: 10) {
                    Text(alert.title)
                        .font(.title.weight(.bold))
                        .multilineTextAlignment(.center)
                        .foregroundStyle(.white)

                    if let subtitle = alert.subtitle, !subtitle.isEmpty {
                        Text(subtitle)
                            .font(.headline)
                            .foregroundStyle(.red.opacity(0.9))
                    }

                    Text(alert.body)
                        .font(.body)
                        .multilineTextAlignment(.center)
                        .foregroundStyle(.white.opacity(0.88))
                        .padding(.horizontal, 24)
                }

                Spacer()

                VStack(spacing: 14) {
                    Button {
                        appState.acknowledge(alert: alert, speakSummary: true)
                    } label: {
                        Label("Acknowledge & Silence", systemImage: "checkmark.shield.fill")
                            .font(.headline)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 16)
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.green)

                    HStack(spacing: 12) {
                        Button {
                            appState.snooze(alert: alert)
                        } label: {
                            Label("Snooze \(max(1, alert.snoozeSeconds / 60))m", systemImage: "clock.arrow.circlepath")
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 12)
                        }
                        .buttonStyle(.bordered)
                        .tint(.orange)

                        Button {
                            SoundPlayer.shared.speak(text: alert.spokenSummary)
                        } label: {
                            Label("Speak", systemImage: "speaker.wave.2.fill")
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 12)
                        }
                        .buttonStyle(.bordered)
                        .tint(.white)
                    }
                }
                .padding(.horizontal, 24)
                .padding(.bottom, 32)
            }
        }
    }
}
