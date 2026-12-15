import CoreImage.CIFilterBuiltins
import SwiftUI
import UIKit

struct EndpointsView: View {
    @EnvironmentObject private var appState: AppState
    @State private var selectedMode: AlertMode = .alarm
    @State private var selectedSound: String = "siren"
    @State private var copiedBanner: String? = nil

    private var baseURL: String {
        appState.settings.serverURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    }

    private var v1Url: String {
        BarkPayloadParser.buildBarkV1URL(
            serverURL: baseURL,
            deviceKey: appState.settings.deviceKey,
            title: "DB Primary Down",
            body: "Connection timeout on 5432",
            mode: selectedMode,
            sound: selectedSound
        )
    }

    private var curlCommand: String {
        BarkPayloadParser.buildCurlSnippet(
            serverURL: baseURL,
            deviceKey: appState.settings.deviceKey,
            mode: selectedMode,
            sound: selectedSound
        )
    }

    var body: some View {
        NavigationStack {
            List {
                Section("Device Push Identity") {
                    LabeledContent("Device Key") {
                        Text(appState.settings.deviceKey)
                            .font(.footnote.monospaced())
                            .textSelection(.enabled)
                    }
                    LabeledContent("Relay Server") {
                        Text(baseURL)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                    HStack {
                        Button {
                            copyToClipboard(appState.settings.deviceKey, label: "Device Key copied")
                        } label: {
                            Label("Copy Key", systemImage: "doc.on.doc")
                        }
                        .buttonStyle(.bordered)

                        Spacer()

                        Button {
                            appState.regenerateDeviceKey()
                        } label: {
                            Label("Rotate Key", systemImage: "arrow.clockwise")
                        }
                        .buttonStyle(.bordered)
                    }
                }

                Section("Push Payload Builder") {
                    Picker("Mode", selection: $selectedMode) {
                        ForEach(AlertMode.allCases, id: \.self) { mode in
                            Text(mode.displayName).tag(mode)
                        }
                    }
                    .pickerStyle(.segmented)

                    Picker("Sound", selection: $selectedSound) {
                        ForEach(RingOpsConstants.availableSounds, id: \.self) { sound in
                            Text(sound).tag(sound)
                        }
                    }
                }

                Section("Bark v1 Quick URL") {
                    Text(v1Url)
                        .font(.caption.monospaced())
                        .textSelection(.enabled)
                    Button {
                        copyToClipboard(v1Url, label: "Bark v1 URL copied")
                    } label: {
                        Label("Copy Bark URL", systemImage: "link")
                    }
                }

                Section("Bark v2 + RingOps cURL") {
                    Text(curlCommand)
                        .font(.caption2.monospaced())
                        .textSelection(.enabled)
                    Button {
                        copyToClipboard(curlCommand, label: "cURL snippet copied")
                    } label: {
                        Label("Copy cURL Command", systemImage: "terminal.fill")
                    }
                }

                Section("Quick Share QR Code") {
                    if let qrImage = generateQRCode(from: v1Url) {
                        HStack {
                            Spacer()
                            Image(uiImage: qrImage)
                                .interpolation(.none)
                                .resizable()
                                .scaledToFit()
                                .frame(width: 180, height: 180)
                                .padding(12)
                                .background(Color.white)
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                            Spacer()
                        }
                        .padding(.vertical, 6)
                    }
                }
            }
            .navigationTitle("Endpoints")
            .overlay(alignment: .bottom) {
                if let copiedBanner {
                    Text(copiedBanner)
                        .font(.subheadline.weight(.semibold))
                        .padding(.horizontal, 16)
                        .padding(.vertical, 10)
                        .background(.ultraThinMaterial)
                        .clipShape(Capsule())
                        .padding(.bottom, 16)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                }
            }
        }
    }

    private func copyToClipboard(_ value: String, label: String) {
        UIPasteboard.general.string = value
        withAnimation {
            copiedBanner = label
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.8) {
            withAnimation {
                if copiedBanner == label {
                    copiedBanner = nil
                }
            }
        }
    }

    private func generateQRCode(from string: String) -> UIImage? {
        let context = CIContext()
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(string.utf8)
        filter.correctionLevel = "M"
        guard let outputImage = filter.outputImage else { return nil }
        let scaled = outputImage.transformed(by: CGAffineTransform(scaleX: 8, y: 8))
        guard let cgImage = context.createCGImage(scaled, from: scaled.extent) else { return nil }
        return UIImage(cgImage: cgImage)
    }
}
