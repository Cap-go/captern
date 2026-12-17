import SwiftUI

struct SettingsView: View {
    @EnvironmentObject private var appState: AppState
    @ObservedObject private var soundPlayer = SoundPlayer.shared
    @State private var serverDraft = ""
    @State private var confirmRotate = false

    private var serverChanged: Bool {
        serverDraft.trimmingCharacters(in: .whitespaces) != appState.settings.serverURL
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("https://api.captern.app", text: $serverDraft)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .font(.body.monospaced())
                    if serverChanged {
                        Button("Save and register") {
                            serverDraft = RingOpsConstants.canonicalServerURL(serverDraft.trimmingCharacters(in: .whitespaces))
                            appState.settings.serverURL = serverDraft
                            appState.saveSettings()
                            Task { await appState.registerWithServer() }
                        }
                    }
                    if appState.settings.serverURL != RingOpsConstants.defaultServerURL {
                        Button("Use the hosted relay") {
                            serverDraft = RingOpsConstants.defaultServerURL
                            appState.settings.serverURL = RingOpsConstants.defaultServerURL
                            appState.saveSettings()
                            Task { await appState.registerWithServer() }
                        }
                    }
                } header: {
                    Text("Relay server")
                } footer: {
                    Text("Self-hosting guide: captern.app/self-host")
                }

                Section {
                    LabeledContent("Device key") {
                        Text(appState.settings.deviceKey)
                            .font(.footnote.monospaced())
                            .textSelection(.enabled)
                    }
                    Button("Rotate device key", role: .destructive) { confirmRotate = true }
                } header: {
                    Text("Device")
                } footer: {
                    Text("Rotating creates a new push URL. The old one stops working, so update your monitoring tools afterwards.")
                }

                Section("Sound") {
                    Picker("Default sound", selection: $appState.settings.defaultSound) {
                        ForEach(RingOpsConstants.availableSounds, id: \.self) { sound in
                            Text(Self.soundName(sound)).tag(sound)
                        }
                    }
                    Button {
                        if soundPlayer.isPlaying {
                            soundPlayer.stop()
                        } else {
                            soundPlayer.play(soundName: appState.settings.defaultSound, loop: false)
                        }
                    } label: {
                        Label(soundPlayer.isPlaying ? "Stop preview" : "Preview sound", systemImage: soundPlayer.isPlaying ? "stop.fill" : "play.fill")
                    }
                    Toggle("Read incidents aloud", isOn: $appState.settings.autoSpeakOnAnswer)
                }

                Section {
                    Toggle("Decrypt encrypted pages", isOn: $appState.settings.encryptionEnabled)
                    if appState.settings.encryptionEnabled {
                        Picker("Algorithm", selection: $appState.settings.encryptionAlgorithm) {
                            ForEach(EncryptionAlgorithm.allCases, id: \.self) { alg in
                                Text(alg.rawValue).tag(alg)
                            }
                        }
                        SecureField("Key", text: $appState.settings.encryptionKey)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    }
                } header: {
                    Text("End-to-end encryption")
                } footer: {
                    Text("When your monitoring encrypts the payload with this key, the relay only sees ciphertext.")
                }

                Section("About") {
                    Button("Show setup again") { appState.hasCompletedOnboarding = false }
                    Link("Privacy policy", destination: URL(string: "https://captern.app/privacy")!)
                    Link("Source code on GitHub", destination: URL(string: "https://github.com/Cap-go/captern")!)
                    LabeledContent("Version", value: Self.versionString)
                }
            }
            .navigationTitle("Settings")
            .onAppear { serverDraft = appState.settings.serverURL }
            .onChange(of: appState.settings) { _, _ in appState.saveSettings() }
            .confirmationDialog("Rotate the device key?", isPresented: $confirmRotate, titleVisibility: .visible) {
                Button("Rotate key", role: .destructive) { appState.regenerateDeviceKey() }
            } message: {
                Text("Your current push URL will stop working.")
            }
        }
    }

    static func soundName(_ raw: String) -> String {
        raw.replacingOccurrences(of: "_", with: " ").capitalized
    }

    static var versionString: String {
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? "?"
        let build = info?["CFBundleVersion"] as? String ?? "?"
        return "\(version) (\(build))"
    }
}
