import AVFoundation
import Foundation

/// Synthesizes a ~29.5s looping `.caf` in App Group `Library/Sounds/` so repeating
/// incoming-call and alarm notifications play continuously up to iOS's 30s limit.
public enum AudioLooper {
    /// Builds every loop ahead of time (called by the app), so the extension never
    /// spends its 30-second budget synthesizing audio when a page arrives.
    public static func prepareAllLoops() {
        for name in ["siren", "alarm_urgent", "pager_beep", "ringtone_classic", "ringtone_modern", "chime"] {
            _ = ensureLoopingSound(named: name)
        }
    }

    public static func ensureLoopingSound(named soundName: String, maxDuration: TimeInterval = 29.5) -> String {
        let cleanName = soundName
            .replacingOccurrences(of: ".caf", with: "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let resolvedName = cleanName.isEmpty ? "siren" : cleanName
        let loopFileName = "ringops_loop_\(resolvedName).caf"

        guard let sourceURL = Bundle.main.url(forResource: resolvedName, withExtension: "caf"),
              let groupURL = FileManager.default.containerURL(
                forSecurityApplicationGroupIdentifier: RingOpsConstants.appGroupId
              ) else {
            return "\(resolvedName).caf"
        }

        let soundsDir = groupURL.appendingPathComponent("Library/Sounds", isDirectory: true)
        let outputURL = soundsDir.appendingPathComponent(loopFileName)

        if FileManager.default.fileExists(atPath: outputURL.path) {
            return loopFileName
        }

        do {
            try FileManager.default.createDirectory(at: soundsDir, withIntermediateDirectories: true)
            // Write to a temporary name and move into place, so a process killed mid-write
            // never leaves a truncated loop that later pages would play.
            let tempURL = soundsDir.appendingPathComponent(".\(UUID().uuidString).tmp.caf")
            defer { try? FileManager.default.removeItem(at: tempURL) }
            let inputFile = try AVAudioFile(forReading: sourceURL)
            let format = inputFile.processingFormat
            let frameCapacity = AVAudioFrameCount(inputFile.length)
            guard frameCapacity > 0,
                  let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frameCapacity) else {
                return "\(resolvedName).caf"
            }
            try inputFile.read(into: buffer)

            let targetFrames = AVAudioFramePosition(maxDuration * format.sampleRate)
            var outputFile: AVAudioFile? = try AVAudioFile(forWriting: tempURL, settings: inputFile.fileFormat.settings)
            var written: AVAudioFramePosition = 0

            while written < targetFrames {
                let remaining = targetFrames - written
                if AVAudioFramePosition(buffer.frameLength) <= remaining {
                    try outputFile?.write(from: buffer)
                    written += AVAudioFramePosition(buffer.frameLength)
                } else {
                    let sliceFrames = AVAudioFrameCount(remaining)
                    if let slice = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: sliceFrames) {
                        slice.frameLength = sliceFrames
                        let channelCount = Int(format.channelCount)
                        if let srcChannels = buffer.floatChannelData, let dstChannels = slice.floatChannelData {
                            for ch in 0..<channelCount {
                                memcpy(
                                    dstChannels[ch],
                                    srcChannels[ch],
                                    Int(sliceFrames) * MemoryLayout<Float>.size
                                )
                            }
                        }
                        try outputFile?.write(from: slice)
                    }
                    break
                }
            }
            outputFile = nil // closes and flushes the file
            if !FileManager.default.fileExists(atPath: outputURL.path) {
                try FileManager.default.moveItem(at: tempURL, to: outputURL)
            }
            return loopFileName
        } catch {
            return "\(resolvedName).caf"
        }
    }
}
