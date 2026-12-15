import CallKit
import Foundation

#if ENABLE_VOIP_PUSH
import PushKit
#endif

/// Handles in-app CallKit incoming call simulation/preview out of the box and gates
/// PushKit VoIP background wakebehind `#if ENABLE_VOIP_PUSH` so App Store builds comply with Guideline 2.5.4.
@MainActor
public final class CallKitBridge: NSObject, ObservableObject, CXProviderDelegate {
    public static let shared = CallKitBridge()

    private let provider: CXProvider
    private var activeCallUUID: UUID?
    public var onAnswerCall: ((UUID) -> Void)?
    public var onEndCall: ((UUID) -> Void)?

    #if ENABLE_VOIP_PUSH
    private var pushRegistry: PKPushRegistry?
    #endif

    private override init() {
        let config = CXProviderConfiguration()
        config.supportsVideo = false
        config.maximumCallsPerCallGroup = 1
        config.supportedHandleTypes = [.generic]
        config.includesCallsInRecents = false
        self.provider = CXProvider(configuration: config)
        super.init()
        self.provider.setDelegate(self, queue: .main)
    }

    public func reportPreviewCall(caller: String, title: String) {
        let uuid = UUID()
        activeCallUUID = uuid
        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: caller)
        update.localizedCallerName = "\(caller) — \(title)"
        update.hasVideo = false
        provider.reportNewIncomingCall(with: uuid, update: update) { _ in }
    }

    public func endActiveCall() {
        if let uuid = activeCallUUID {
            provider.reportCall(with: uuid, endedAt: Date(), reason: .remoteEnded)
            activeCallUUID = nil
        }
    }

    #if ENABLE_VOIP_PUSH
    public func registerVoIPPush() {
        let registry = PKPushRegistry(queue: .main)
        registry.delegate = self
        registry.desiredPushTypes = [.voIP]
        self.pushRegistry = registry
    }
    #endif

    nonisolated public func providerDidReset(_ provider: CXProvider) {
        Task { @MainActor in
            self.activeCallUUID = nil
        }
    }

    nonisolated public func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        let callUUID = action.callUUID
        Task { @MainActor in
            self.onAnswerCall?(callUUID)
        }
        action.fulfill()
    }

    nonisolated public func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        let callUUID = action.callUUID
        Task { @MainActor in
            self.onEndCall?(callUUID)
            self.activeCallUUID = nil
        }
        action.fulfill()
    }
}

#if ENABLE_VOIP_PUSH
extension CallKitBridge: PKPushRegistryDelegate {
    nonisolated public func pushRegistry(
        _ registry: PKPushRegistry,
        didUpdate pushCredentials: PKPushCredentials,
        for type: PKPushType
    ) {
        // VoIP token available for self-signed enterprise builds
    }

    nonisolated public func pushRegistry(
        _ registry: PKPushRegistry,
        didReceiveIncomingPushWith payload: PKPushPayload,
        for type: PKPushType,
        completion: @escaping () -> Void
    ) {
        let alert = BarkPayloadParser.parse(userInfo: payload.dictionaryPayload)
        SharedAlertStore.shared.appendAlert(alert)
        SharedAlertStore.shared.postDarwinNewAlertNotification()
        Task { @MainActor in
            self.reportPreviewCall(caller: alert.caller ?? "On-Call", title: alert.title)
            completion()
        }
    }
}
#endif
