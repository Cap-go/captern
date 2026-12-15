import AVFoundation
import Foundation

@MainActor
public final class SoundPlayer: NSObject, ObservableObject, AVAudioPlayerDelegate, AVSpeechSynthesizerDelegate {
    public static let shared = SoundPlayer()

    @Published public private(set) var isPlaying = false
    @Published public private(set) var currentSoundName: String?

    private var player: AVAudioPlayer?
    private let synthesizer = AVSpeechSynthesizer()

    private override init() {
        super.init()
        synthesizer.delegate = self
    }

    public func play(soundName: String, loop: Bool = false, volume: Float = 1.0) {
        stop()
        let clean = soundName.replacingOccurrences(of: ".caf", with: "")
        guard let url = Bundle.main.url(forResource: clean, withExtension: "caf") else {
            return
        }
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .default, options: [.duckOthers])
            try session.setActive(true)

            let audioPlayer = try AVAudioPlayer(contentsOf: url)
            audioPlayer.delegate = self
            audioPlayer.volume = volume
            audioPlayer.numberOfLoops = loop ? -1 : 0
            audioPlayer.prepareToPlay()
            audioPlayer.play()

            self.player = audioPlayer
            self.currentSoundName = clean
            self.isPlaying = true
        } catch {
            self.isPlaying = false
        }
    }

    public func stop() {
        player?.stop()
        player = nil
        currentSoundName = nil
        isPlaying = false
        if synthesizer.isSpeaking {
            synthesizer.stopSpeaking(at: .immediate)
        }
    }

    public func speak(text: String) {
        guard !text.isEmpty else { return }
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
            try session.setActive(true)
        } catch {
            // Continue even if session configuration fails in simulator
        }
        if synthesizer.isSpeaking {
            synthesizer.stopSpeaking(at: .immediate)
        }
        let utterance = AVSpeechUtterance(string: text)
        utterance.rate = AVSpeechUtteranceDefaultSpeechRate * 1.02
        utterance.pitchMultiplier = 1.0
        synthesizer.speak(utterance)
    }

    nonisolated public func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor in
            self.isPlaying = false
            self.currentSoundName = nil
        }
    }
}
