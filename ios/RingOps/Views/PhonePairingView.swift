import SwiftUI
import AVFoundation
import VisionKit

struct PhonePairingView: View {
    let deviceKey: String
    @State private var scanning = false
    @State private var scanned: String?
    @State private var pending: String?
    @State private var busy = false
    @State private var message = "Open Captern setup in your browser and scan its QR code."

    static func pairingID(_ value: String) -> String? {
        guard value.wholeMatch(of: /captern:pair:v1:[0-9a-f]{64}/) != nil else { return nil }
        return String(value.suffix(64))
    }

    var body: some View {
        Section {
            Button {
                Task {
                    guard DataScannerViewController.isSupported,
                          await AVCaptureDevice.requestAccess(for: .video),
                          DataScannerViewController.isAvailable else {
                        message = "Camera unavailable. Allow camera access in Settings or copy your push URL below."
                        return
                    }
                    scanning = true
                }
            } label: {
                Label("Scan setup QR code", systemImage: "qrcode.viewfinder")
            }
            .disabled(busy)
        } footer: {
            Text(message)
        }
        .sheet(isPresented: $scanning, onDismiss: {
            pending = scanned
            scanned = nil
        }) {
            NavigationStack {
                PairScanner { value in
                    scanning = false
                    scanned = value.flatMap(Self.pairingID)
                    if scanned == nil { message = "Use the QR code on the Captern setup page or copy your push URL below." }
                }
                .navigationTitle("Scan setup QR code")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { Button("Cancel") { scanning = false } }
            }
        }
        .alert("Pair with " + (pending?.prefix(6).uppercased() ?? "") + "?",
               isPresented: Binding(get: { pending != nil && !scanning }, set: { if !$0 { pending = nil } }),
               presenting: pending) { id in
            Button("Pair phone") { Task { await approve(id) } }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("Check that this code matches your trusted Captern browser. It will receive your private device key and can page this iPhone.")
        }
    }

    @MainActor private func approve(_ id: String) async {
        busy = true
        defer { busy = false }
        message = "Connecting…"
        var request = URLRequest(url: URL(string: "https://api.captern.app/pair")!)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        do {
            request.httpBody = try JSONEncoder().encode(["action": "approve", "id": id, "key": deviceKey])
            let (_, response) = try await URLSession.shared.data(for: request)
            switch (response as? HTTPURLResponse)?.statusCode {
            case 200: message = "Approved. Continue in your browser."
            case 404: message = "This phone isn’t registered yet. Check Setup, then scan again."
            case 409, 410: message = "Code expired or already used. Get a new code in your browser."
            default: message = "Couldn’t pair. Please scan a new code."
            }
        } catch { message = "Check your connection and try again." }
    }
}

private struct PairScanner: UIViewControllerRepresentable {
    let finish: (String?) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(finish) }
    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])],
                                                recognizesMultipleItems: false, isHighlightingEnabled: true)
        scanner.delegate = context.coordinator
        DispatchQueue.main.async {
            do { try scanner.startScanning() }
            catch { context.coordinator.complete(nil) }
        }
        return scanner
    }
    func updateUIViewController(_ controller: DataScannerViewController, context: Context) {}
    static func dismantleUIViewController(_ controller: DataScannerViewController, coordinator: Coordinator) {
        controller.stopScanning()
    }

    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        var finish: ((String?) -> Void)?
        init(_ finish: @escaping (String?) -> Void) { self.finish = finish }
        func complete(_ value: String?) {
            finish?(value)
            finish = nil
        }
        func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
            for case .barcode(let barcode) in items {
                if let text = barcode.payloadStringValue {
                    scanner.stopScanning()
                    complete(text)
                    break
                }
            }
        }
        func dataScanner(_ scanner: DataScannerViewController, becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable) {
            complete(nil)
        }
    }
}
