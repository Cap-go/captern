import SwiftUI

struct SettingsView: View {
    @EnvironmentObject private var appState: AppState

    var body: some View {
        NavigationStack {
            Form {
                Section("Push Relay Server") {
                    TextField("Server URL", text: $appState.settings.serverURL)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button("Use Default Relay") {
                        appState.settings.serverURL = RingOpsConstants.defaultServerURL
                        appState.saveSettings()
                    }
                    Button("Save & Re-Register") {
                        appState.saveSettings()
                        Task {
                            await appState.registerWithServer()
                        }
                    }
                }

                Section("Audio & Speech") {
                    Picker("Default Ringtone", selection: $appState.settings.defaultSound) {
                        ForEach(RingOpsConstants.availableSounds, id: \.self) { sound in
                            Text(sound).tag(sound)
                        }
                    }
                    Toggle("Auto-Speak Incident (TTS) on Answer", isOn: $appState.settings.autoSpeakOnAnswer)
                }

                Section("End-to-End Payload Encryption") {
                    Toggle("Decrypt ciphertext Payloads", isOn: $appState.settings.encryptionEnabled)
                    if appState.settings.encryptionEnabled {
                        Picker("Algorithm", selection: $appState.settings.encryptionAlgorithm) {
                            ForEach(EncryptionAlgorithm.allCases, id: \.self) { alg in
                                Text(alg.rawValue).tag(alg)
                            }
                        }
                        SecureField("AES Key / Passphrase", text: $appState.settings.encryptionKey)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    }
                }

                Section("In-App CallKit Preview") {
                    Button {
                        CallKitBridge.shared.reportPreviewCall(
                            caller: "RingOps Pager",
                            title: "SEV-1 API Latency Spike"
                        )
                    } label: {
                        Label("Preview Native CallKit Sheet", systemImage: "phone.badge.waveform.fill")
                    }
                    Text("Standard App Store builds keep PushKit VoIP disabled behind #if ENABLE_VOIP_PUSH while using iOS 26+ AlarmKit and 30s NSE audio loops.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Section("About RingOps") {
                    LabeledContent("Bundle ID", value: RingOpsConstants.bundleIdentifier)
                    LabeledContent("App Group", value: RingOpsConstants.appGroupId)
                    LabeledContent("License", value: "MIT Open Source (Capgo)")
                }
            }
            .navigationTitle("Settings")
            .onChange(of: appState.settings) { _, _ in
                appState.saveSettings()
            }
        }
    }
}
