import Foundation

public enum BarkPayloadParser {
    public static func isTruthy(_ value: Any?) -> Bool {
        if let boolVal = value as? Bool { return boolVal }
        if let intVal = value as? Int { return intVal == 1 }
        if let strVal = value as? String {
            let clean = strVal.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            return clean == "1" || clean == "true" || clean == "yes"
        }
        return false
    }

    public static func inferMode(mode: String?, call: Any?, level: String?) -> AlertMode {
        if let mode, let parsed = AlertMode(rawValue: mode.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()) {
            return parsed
        }
        if isTruthy(call) {
            return .call
        }
        if let level, level.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == "critical" {
            return .alarm
        }
        return .notification
    }

    public static func normalizeLevel(_ raw: String?, mode: AlertMode) -> AlertLevel {
        if let raw {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.lowercased() == "timesensitive" || trimmed.lowercased() == "time-sensitive" {
                return .timeSensitive
            }
            if let level = AlertLevel(rawValue: trimmed) {
                return level
            }
        }
        return (mode == .alarm || mode == .call) ? .critical : .active
    }

    public static func normalizeVolume(_ raw: Any?) -> Double {
        guard let raw else { return 1.0 }
        let number: Double?
        if let d = raw as? Double {
            number = d
        } else if let i = raw as? Int {
            number = Double(i)
        } else if let s = raw as? String {
            number = Double(s.trimmingCharacters(in: .whitespacesAndNewlines))
        } else {
            number = nil
        }
        guard let val = number, val.isFinite else { return 1.0 }
        if val <= 0 { return 0.0 }
        if val > 0 && val < 1 { return val }
        if val >= 10 { return 1.0 }
        return val / 10.0
    }

    public static func normalizeSound(_ raw: String?, mode: AlertMode) -> String {
        if let raw {
            let cleaned = raw
                .trimmingCharacters(in: .whitespacesAndNewlines)
                .replacingOccurrences(of: ".caf", with: "")
                .replacingOccurrences(of: ".wav", with: "")
                .replacingOccurrences(of: ".mp3", with: "")
            if !cleaned.isEmpty {
                return cleaned
            }
        }
        switch mode {
        case .call: return "ringtone_classic"
        case .alarm: return "siren"
        case .notification: return "chime"
        }
    }

    public static func stringValue(_ dict: [AnyHashable: Any], keys: [String]) -> String? {
        for key in keys {
            if let val = dict[key] as? String, !val.isEmpty {
                return val
            }
            if let val = dict[key] as? NSNumber {
                return val.stringValue
            }
        }
        return nil
    }

    public static func intValue(_ dict: [AnyHashable: Any], keys: [String], defaultValue: Int) -> Int {
        for key in keys {
            if let num = dict[key] as? Int, num > 0 {
                return num
            }
            if let str = dict[key] as? String, let parsed = Int(str), parsed > 0 {
                return parsed
            }
        }
        return defaultValue
    }

    public static func parse(
        userInfo: [AnyHashable: Any],
        decryptionKey: String? = nil,
        algorithm: EncryptionAlgorithm = .aesCbc
    ) -> RingOpsAlert {
        var merged = userInfo

        if let ciphertext = stringValue(userInfo, keys: ["ciphertext"]),
           let key = decryptionKey,
           !key.isEmpty {
            let iv = stringValue(userInfo, keys: ["iv"])
            if let decrypted = try? PayloadCrypto.decryptJSON(ciphertext: ciphertext, iv: iv, key: key, algorithm: algorithm) {
                for (k, v) in decrypted {
                    merged[k] = v
                }
            }
        }

        let aps = merged["aps"] as? [AnyHashable: Any]
        let apsAlert = aps?["alert"] as? [AnyHashable: Any]

        let rawMode = stringValue(merged, keys: ["mode"])
        let rawCall = merged["call"]
        let rawLevel = stringValue(merged, keys: ["level"]) ?? stringValue(aps ?? [:], keys: ["interruption-level"])
        let mode = inferMode(mode: rawMode, call: rawCall, level: rawLevel)
        let level = normalizeLevel(rawLevel, mode: mode)

        let title = stringValue(merged, keys: ["title"])
            ?? stringValue(apsAlert ?? [:], keys: ["title"])
            ?? (mode == .call ? "Incoming On-Call Page" : mode == .alarm ? "Captern Alarm" : "Captern")

        let subtitle = stringValue(merged, keys: ["subtitle"])
            ?? stringValue(apsAlert ?? [:], keys: ["subtitle"])

        let body = stringValue(merged, keys: ["body"])
            ?? stringValue(apsAlert ?? [:], keys: ["body"])
            ?? ""

        let id = stringValue(merged, keys: ["id"]) ?? UUID().uuidString
        let incidentId = stringValue(merged, keys: ["incident_id"]) ?? id
        let caller = stringValue(merged, keys: ["caller"]) ?? (mode == .call ? title : nil)
        let sound = normalizeSound(stringValue(merged, keys: ["sound"]), mode: mode)
        let volume = normalizeVolume(merged["volume"])
        let repeatSeconds = intValue(merged, keys: ["repeat"], defaultValue: (mode == .alarm || mode == .call) ? 60 : 0)
        let snoozeSeconds = intValue(merged, keys: ["snooze"], defaultValue: 300)

        return RingOpsAlert(
            id: id,
            incidentId: incidentId,
            title: title,
            subtitle: subtitle,
            body: body,
            mode: mode,
            level: level,
            volume: volume,
            sound: sound,
            caller: caller,
            group: stringValue(merged, keys: ["group"]),
            url: stringValue(merged, keys: ["url"]),
            copyText: stringValue(merged, keys: ["copy"]),
            autoCopy: isTruthy(merged["autoCopy"]),
            ackUrl: stringValue(merged, keys: ["ack_url"]),
            repeatSeconds: repeatSeconds,
            snoozeSeconds: snoozeSeconds,
            tts: stringValue(merged, keys: ["tts"]) ?? (isTruthy(merged["tts"]) ? "1" : nil)
        )
    }

    public static func isDeleteRequest(_ userInfo: [AnyHashable: Any]) -> Bool {
        isTruthy(userInfo["delete"])
    }

    public static func parseBarkURL(_ urlString: String) -> RingOpsAlert? {
        guard let url = URL(string: urlString),
              let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return nil
        }
        let segments = url.pathComponents.filter { $0 != "/" }
        guard !segments.isEmpty else { return nil }

        var dict: [AnyHashable: Any] = [:]
        if segments.count == 2 {
            dict["body"] = segments[1]
        } else if segments.count == 3 {
            dict["title"] = segments[1]
            dict["body"] = segments[2]
        } else if segments.count >= 4 {
            dict["title"] = segments[1]
            dict["subtitle"] = segments[2]
            dict["body"] = segments[3]
        }

        for item in components.queryItems ?? [] {
            if let val = item.value {
                dict[item.name] = val
            }
        }
        return parse(userInfo: dict)
    }

    public static func buildBarkV1URL(
        serverURL: String,
        deviceKey: String,
        title: String,
        body: String,
        mode: AlertMode,
        sound: String
    ) -> String {
        let base = serverURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let encodedTitle = title.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? title
        let encodedBody = body.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? body
        var url = "\(base)/\(deviceKey)/\(encodedTitle)/\(encodedBody)"
        var query: [String] = []
        if mode == .alarm {
            query.append("mode=alarm")
            query.append("level=critical")
            query.append("volume=10")
        } else if mode == .call {
            query.append("mode=call")
            query.append("call=1")
            query.append("level=critical")
        }
        query.append("sound=\(sound)")
        if !query.isEmpty {
            url += "?\(query.joined(separator: "&"))"
        }
        return url
    }

    public static func buildCurlSnippet(
        serverURL: String,
        deviceKey: String,
        mode: AlertMode,
        sound: String
    ) -> String {
        let base = serverURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        let payload: [String: String] = [
            "device_key": deviceKey,
            "title": mode == .call ? "PagerDuty Escalation" : "SEV-1: Production API Down",
            "body": "Primary Postgres cluster unreachable",
            "mode": mode.rawValue,
            "level": mode == .notification ? "timeSensitive" : "critical",
            "sound": sound,
            "volume": "10",
            "incident_id": "inc-demo-001",
            "tts": "1",
        ]
        let data = try? JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted, .sortedKeys])
        let jsonStr = data.flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        return """
        curl -X POST "\(base)/push" \\
          -H "Content-Type: application/json" \\
          -d '\(jsonStr)'
        """
    }
}
