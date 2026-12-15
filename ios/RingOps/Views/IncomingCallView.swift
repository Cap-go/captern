import SwiftUI

struct IncomingCallView: View {
    @EnvironmentObject private var appState: AppState
    let alert: RingOpsAlert
    @State private var pulse = false

    var body: some View {
        ZStack {
            LinearGradient(
                colors: [Color(red: 0.05, green: 0.09, blue: 0.16), Color(red: 0.03, green: 0.04, blue: 0.08)],
                startPoint: .topLeading,
                endPoint: .bottomTrailing
            )
            .ignoresSafeArea()

            VStack(spacing: 24) {
                Text("INCOMING ON-CALL PAGE")
                    .font(.caption.weight(.bold))
                    .tracking(2)
                    .foregroundStyle(.orange)
                    .padding(.top, 36)

                ZStack {
                    Circle()
                        .stroke(Color.orange.opacity(0.4), lineWidth: 3)
                        .frame(width: 170, height: 170)
                        .scaleEffect(pulse ? 1.28 : 0.9)
                        .opacity(pulse ? 0.0 : 0.85)

                    Circle()
                        .fill(Color.red.opacity(0.22))
                        .frame(width: 118, height: 118)

                    Image(systemName: "phone.arrow.down.left.fill")
                        .font(.system(size: 46))
                        .foregroundStyle(.white)
                }
                .onAppear {
                    withAnimation(.easeOut(duration: 1.4).repeatForever(autoreverses: false)) {
                        pulse = true
                    }
                }

                VStack(spacing: 8) {
                    Text(alert.caller ?? "On-Call Escalation")
                        .font(.largeTitle.weight(.bold))
                        .multilineTextAlignment(.center)
                        .foregroundStyle(.white)

                    Text(alert.title)
                        .font(.title3.weight(.semibold))
                        .foregroundStyle(.orange)
                        .multilineTextAlignment(.center)

                    Text(alert.body)
                        .font(.subheadline)
                        .foregroundStyle(.white.opacity(0.85))
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 28)
                        .padding(.top, 4)
                }

                Spacer()

                HStack(spacing: 42) {
                    VStack(spacing: 10) {
                        Button {
                            appState.snooze(alert: alert)
                        } label: {
                            Image(systemName: "phone.down.fill")
                                .font(.title)
                                .foregroundStyle(.white)
                                .frame(width: 74, height: 74)
                                .background(Color.red)
                                .clipShape(Circle())
                        }
                        Text("Decline / Snooze")
                            .font(.caption)
                            .foregroundStyle(.white.opacity(0.8))
                    }

                    VStack(spacing: 10) {
                        Button {
                            appState.acknowledge(alert: alert, speakSummary: true)
                        } label: {
                            Image(systemName: "phone.fill")
                                .font(.title)
                                .foregroundStyle(.white)
                                .frame(width: 74, height: 74)
                                .background(Color.green)
                                .clipShape(Circle())
                        }
                        Text("Answer & Ack")
                            .font(.caption)
                            .foregroundStyle(.white.opacity(0.8))
                    }
                }
                .padding(.bottom, 44)
            }
        }
    }
}
