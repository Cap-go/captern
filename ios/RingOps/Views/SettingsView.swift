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
                    Toggle("Escalate unanswered notifications", isOn: Binding(
                        get: { appState.settings.autoUpgrade ?? true },
                        set: { enabled in
                            appState.settings.autoUpgrade = enabled
                            appState.saveSettings()
                            Task { await appState.registerWithServer() }
                        }
                    ))
                    .disabled(appState.registration == .registering)
                } header: {
                    Text("Automatic escalation")
                } footer: {
                    Text("By default, an alarm rings after 1 minute unless you acknowledge. Senders can change the delay or request a call. Turning this off cancels pending upgrades on this phone. Direct alarms and calls still ring.")
                    if appState.registration != .registered {
                        Text(appState.registration == .registering ? "Saving to the relay…" : "Setting not synced. Check your connection and register in Setup.")
                    }
                }

                Section {
                    MuteControls(alert: nil)
                } header: {
                    Text("Mute alerts")
                } footer: {
                    Text("Muted pages stay in Incidents without ringing or acknowledging. Open an incident to mute its group or caller.")
                }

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

struct MuteControls: View {
    @EnvironmentObject private var appState: AppState
    let alert: RingOpsAlert?
    @State private var choosing = false

    var body: some View {
        let source = alert?.muteSource
        let key = source ?? ""
        let label = alert == nil ? "Mute all alerts" : "Mute this source"
        TimelineView(.periodic(from: .now, by: 15)) { context in
            let active = (appState.settings.mutes ?? [:]).filter { $0.value > context.date }
            VStack(alignment: .leading, spacing: 8) {
                if let source { Text(source).font(.subheadline.weight(.medium)) }
                if alert != nil && source == nil {
                    Text("Set group or caller on a push to mute its source. Mute all alerts in Settings.")
                        .font(.footnote).foregroundStyle(.secondary)
                } else if active[key] == nil {
                    Button { choosing = true } label: { Label(label, systemImage: "bell.slash") }
                }
                ForEach(active.keys.sorted(), id: \.self) { name in
                    if let until = active[name], alert == nil || name.isEmpty || name == source {
                        Text("\(name.isEmpty ? "All alerts" : name) muted until \(until.formatted(date: .abbreviated, time: .shortened))")
                            .font(.subheadline)
                        Button("Unmute now") { change(name, hours: 0) }
                    }
                }
            }
            .buttonStyle(.borderless)
        }
        .confirmationDialog(label, isPresented: $choosing, titleVisibility: .visible) {
            Button("1 hour") { change(key, hours: 1) }
            Button("8 hours") { change(key, hours: 8) }
            Button("24 hours") { change(key, hours: 24) }
        } message: {
            Text("Silence new pages on this phone, including critical alarms and calls. Other responders are unaffected.")
        }
    }

    private func change(_ key: String, hours: Int) {
        let now = Date()
        var mutes = (appState.settings.mutes ?? [:]).filter { $0.value > now }
        mutes[key] = hours == 0 ? nil : now.addingTimeInterval(Double(hours) * 3600)
        appState.settings.mutes = mutes
        appState.saveSettings()
    }
}
