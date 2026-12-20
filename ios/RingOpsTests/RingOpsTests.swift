import XCTest
@testable import RingOps

final class RingOpsTests: XCTestCase {
    func testTimedMutes() throws {
        let now = Date(timeIntervalSince1970: 100)
        let staging = RingOpsAlert(title: "DB", body: "", mode: .alarm, caller: "Grafana", group: " staging ")
        let prod = RingOpsAlert(title: "DB", body: "", mode: .alarm, caller: "Grafana", group: "production")
        let caller = RingOpsAlert(title: "Call", body: "", caller: "Grafana")
        let anonymous = RingOpsAlert(title: "Page", body: "")
        var settings = RingOpsSettings()
        XCTAssertFalse(settings.isMuted(anonymous, at: now))
        settings.mutes = [try XCTUnwrap(staging.muteSource): now.addingTimeInterval(60)]
        XCTAssertTrue(settings.isMuted(staging, at: now))
        XCTAssertFalse(settings.isMuted(prod, at: now))
        XCTAssertFalse(settings.isMuted(caller, at: now))
        XCTAssertFalse(settings.isMuted(staging, at: now.addingTimeInterval(60)))
        settings.mutes?[""] = now.addingTimeInterval(10)
        XCTAssertTrue(settings.isMuted(anonymous, at: now))
        XCTAssertFalse(settings.isMuted(prod, at: now.addingTimeInterval(10)))
        XCTAssertTrue(settings.isMuted(staging, at: now.addingTimeInterval(10)))
        settings.mutes = [try XCTUnwrap(caller.muteSource): now.addingTimeInterval(60)]
        XCTAssertTrue(settings.isMuted(caller, at: now))
    }


    @MainActor func testPairingFormat() {
        let id = String(repeating: "ab", count: 32)
        XCTAssertEqual(PhonePairingView.pairingID("captern:pair:v1:" + id), id)
        XCTAssertNil(PhonePairingView.pairingID("https://example.com/" + id))
        XCTAssertNil(PhonePairingView.pairingID("captern:pair:v1:" + id + "a"))
        XCTAssertNil(PhonePairingView.pairingID("captern:pair:v1:bad"))
    }

    func testCanonicalHostedRelayOnly() {
        for old in ["https://api.ringops.link/", "https://ringops-relay.capgo.app"] {
            XCTAssertEqual(RingOpsConstants.canonicalServerURL(old), "https://api.captern.app")
        }
        for custom in ["https://api.ringops.link/relay", "https://api.ringops.link.example.org"] {
            XCTAssertEqual(RingOpsConstants.canonicalServerURL(custom), custom)
        }
    }

    func testModeInferencePriority() {
        XCTAssertEqual(BarkPayloadParser.inferMode(mode: nil, call: nil, level: nil), .notification)
        XCTAssertEqual(BarkPayloadParser.inferMode(mode: nil, call: "1", level: nil), .call)
        XCTAssertEqual(BarkPayloadParser.inferMode(mode: nil, call: nil, level: "critical"), .alarm)
        XCTAssertEqual(BarkPayloadParser.inferMode(mode: "alarm", call: "1", level: "active"), .alarm)
        XCTAssertEqual(BarkPayloadParser.inferMode(mode: "notification", call: "1", level: "critical"), .notification)
    }

    func testVolumeNormalization() {
        XCTAssertEqual(BarkPayloadParser.normalizeVolume(nil), 1.0, accuracy: 0.001)
        XCTAssertEqual(BarkPayloadParser.normalizeVolume("0"), 0.0, accuracy: 0.001)
        XCTAssertEqual(BarkPayloadParser.normalizeVolume("5"), 0.5, accuracy: 0.001)
        XCTAssertEqual(BarkPayloadParser.normalizeVolume("10"), 1.0, accuracy: 0.001)
        XCTAssertEqual(BarkPayloadParser.normalizeVolume("0.75"), 0.75, accuracy: 0.001)
    }

    func testBarkURLParsing() {
        let alert = BarkPayloadParser.parseBarkURL(
            "https://relay.example.com/devKey123/DB%20Down/Primary%20Postgres?mode=alarm&level=critical&sound=siren&volume=9&incident_id=inc-101&tts=1"
        )
        XCTAssertNotNil(alert)
        XCTAssertEqual(alert?.title, "DB Down")
        XCTAssertEqual(alert?.body, "Primary Postgres")
        XCTAssertEqual(alert?.mode, .alarm)
        XCTAssertEqual(alert?.level, .critical)
        XCTAssertEqual(alert?.sound, "siren")
        XCTAssertEqual(alert?.incidentId, "inc-101")
        XCTAssertEqual(alert?.volume ?? 0, 0.9, accuracy: 0.01)
    }

    func testAesCbcAndGcmRoundTrip() throws {
        let secret = "0123456789abcdef" // 16-byte key
        let payload: [String: Any] = [
            "title": "SEV-1 Outage",
            "body": "Redis memory 99%",
            "mode": "call",
            "caller": "Alertmanager",
        ]

        let cbc = try PayloadCrypto.encryptJSON(payload, key: secret, algorithm: .aesCbc)
        let parsedCbc = BarkPayloadParser.parse(
            userInfo: ["ciphertext": cbc.ciphertext, "iv": cbc.iv],
            decryptionKey: secret,
            algorithm: .aesCbc
        )
        XCTAssertEqual(parsedCbc.title, "SEV-1 Outage")
        XCTAssertEqual(parsedCbc.body, "Redis memory 99%")
        XCTAssertEqual(parsedCbc.mode, .call)
        XCTAssertEqual(parsedCbc.caller, "Alertmanager")

        let gcm = try PayloadCrypto.encryptJSON(payload, key: secret, algorithm: .aesGcm)
        let parsedGcm = BarkPayloadParser.parse(
            userInfo: ["ciphertext": gcm.ciphertext, "iv": gcm.iv],
            decryptionKey: secret,
            algorithm: .aesGcm
        )
        XCTAssertEqual(parsedGcm.title, "SEV-1 Outage")
        XCTAssertEqual(parsedGcm.mode, .call)
    }

    func testSharedAlertStorePersistence() {
        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("ringops-test-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let store = SharedAlertStore(storageDirectory: tempDir)
        let alert = RingOpsAlert(id: "a1", incidentId: "inc-1", title: "Test", body: "Body", mode: .alarm)
        store.appendAlert(alert)
        XCTAssertEqual(store.loadAlerts().count, 1)

        let acked = store.acknowledgeAlert(idOrIncidentId: "inc-1")
        XCTAssertNotNil(acked?.acknowledgedAt)
        XCTAssertTrue(store.loadAlerts().first?.isAcknowledged ?? false)

        store.deleteAlert(idOrIncidentId: "inc-1")
        XCTAssertTrue(store.loadAlerts().isEmpty)
    }

    func testRingTestAlertsAreRecognizedByIncidentId() {
        let test = RingOpsAlert(incidentId: "test-0a1b2c3d4e5f607182", title: "Captern test alarm", body: "", mode: .alarm)
        let real = RingOpsAlert(incidentId: "db-primary-1", title: "Database down", body: "", mode: .alarm)
        XCTAssertTrue(test.isTest)
        XCTAssertFalse(real.isTest)
    }
}
