# RingOps Technical Architecture

This document defines the exact API contracts, native iOS & Android implementations, server architecture, and store/build conventions for **RingOps** (`app.capgo.ringops`).

---

## 1. Identity & Identifiers

- **App Name**: `RingOps` (`RingOps: On-Call Alarm & Push` for store listings)
- **Organization**: Digital Shift OÜ (Capgo) — MIT Open Source (`https://github.com/Cap-go/ringops`)
- **Bundle ID / Application ID**: `app.capgo.ringops`
- **iOS Notification Service Extension Bundle ID**: `app.capgo.ringops.NotificationServiceExtension`
- **iOS App Group**: `group.app.capgo.ringops`
- **Apple Development Team ID**: `UVTJ336J2D`

---

## 2. Bark API v1 & v2 Parity + On-Call Extensions

The server and client payloads maintain full compatibility with [Bark](https://github.com/Finb/Bark) and [bark-server](https://github.com/Finb/bark-server), extended cleanly for on-call workflows.

### HTTP Endpoints
- **V1 GET / POST path push**:
  - `GET/POST /:device_key`
  - `GET/POST /:device_key/:body`
  - `GET/POST /:device_key/:title/:body`
  - `GET/POST /:device_key/:title/:subtitle/:body`
- **V2 JSON push**:
  - `POST /push` (supports single `device_key` and batch `device_keys` array or comma-separated string)
- **Device registration & lookup**:
  - `POST /register` (and `GET /register` compat; accepts `device_key`, `device_token`, `device_type` in `ios` | `android`, plus legacy `key` / `devicetoken` aliases)
  - `GET /register/:device_key`
- **Diagnostics & On-Call Ack**:
  - `GET /ping` -> `{ code: 200, message: "pong", timestamp }`
  - `GET /healthz` -> `ok`
  - `GET /info` -> server version, capabilities, device count (safe summary)
  - `POST /ack/:incident_id` -> records acknowledgement state & optionally triggers configured webhook
  - `GET /stream/:device_key` -> SSE stream for self-hosted / de-Googled Android clients (`SelfHostedStreamService`)

### Payload Parameters
- **Bark standard fields**:
  - `title`, `subtitle`, `body`
  - `device_key`, `device_keys`
  - `level`: `'critical'` | `'timeSensitive'` | `'active'` | `'passive'`
  - `volume`: `'0'`..`'10'` (mapped to `0.0`..`1.0`)
  - `badge`: integer
  - `call`: `'1'` (requests 30s repeating ringtone on iOS NSE and incoming-call behavior)
  - `sound`: sound name (`siren`, `alarm_urgent`, `ringtone_classic`, `ringtone_modern`, `pager_beep`, `chime`, or Bark standard names)
  - `icon`, `image`
  - `group`
  - `url`, `copy`, `autoCopy` (`'1'`), `action` (`'none'`)
  - `isArchive` (`'1'`), `ttl` (seconds)
  - `ciphertext`, `iv` (encrypted payload support, AES-CBC/GCM)
  - `id`, `delete` (`'1'` for silent deletion/revocation)
- **RingOps On-Call extensions**:
  - `mode`: `'notification'` | `'alarm'` | `'call'`
    - Default inference when `mode` is omitted: `call == "1"` -> `'call'`; `level == "critical"` -> `'alarm'`; otherwise `'notification'`.
  - `caller`: display caller/service string for `call` mode (falls back to `title` or `"On-Call Alert"`)
  - `repeat`: ring duration / repeat seconds (e.g. `"60"`)
  - `snooze`: snooze duration in seconds (default `"300"`)
  - `ack_url`: HTTP callback URL invoked when the user taps **Acknowledge** / **Answer**
  - `incident_id`: unique incident identifier used for deduplication, acknowledgement, and `POST /ack/:incident_id`
  - `tts`: `'1'` (or spoken string) to read the incident title/body aloud via system Text-to-Speech upon answer/acknowledge

---

## 3. Native iOS Architecture (`ios/`)

### Project & Target Setup
- Managed by XcodeGen via `ios/project.yml`.
- **Deployment Target**: `iOS 17.0` (with `#if canImport(AlarmKit)` and `@available(iOS 26.0, *)` runtime guards for `AlarmKit`).
- **Targets**:
  1. `RingOps` (`app.capgo.ringops`): Main SwiftUI application.
  2. `NotificationServiceExtension` (`app.capgo.ringops.NotificationServiceExtension`): `UNNotificationServiceExtension` embedded in `RingOps`.
  3. `RingOpsTests`: Unit tests (`XCTest`) for Bark URL parsing, AES ciphertext decryption, mode inference, and payload normalization.

### Entitlements & App Store Compliance
- **Default `RingOps.entitlements`** (builds & signs out-of-the-box without requiring special Apple approval):
  - `aps-environment`
  - `com.apple.developer.usernotifications.time-sensitive` (`true`)
  - `com.apple.security.application-groups` (`group.app.capgo.ringops`)
- **Critical Alerts `RingOps-CriticalAlerts.entitlements`**:
  - Adds `com.apple.developer.usernotifications.critical-alerts` (`true`).
  - Documented in `store/critical-alerts-request.md` for requesting Apple's Critical Alerts entitlement for App Store distribution.
- **CallKit / PushKit VoIP (`#if ENABLE_VOIP_PUSH`)**:
  - Kept cleanly behind `#if ENABLE_VOIP_PUSH` so standard App Store submissions pass Guideline 2.5.4 (PushKit VoIP is restricted to real VoIP audio apps), while still offering:
    1. Native CallKit incoming call preview/simulation inside the app (and full PushKit VoIP support for enterprise/self-signed builds that define `ENABLE_VOIP_PUSH`),
    2. iOS 26+ `AlarmKit` system-level alarms (which break through Silent/Focus without special Apple entitlement),
    3. Full-screen custom SwiftUI `IncomingCallView` & `AlarmAlertView` overlays + `AVSpeechSynthesizer` TTS incident readout when opened or foregrounded.

### Verified iOS 26+ `AlarmKit` API Contract (Xcode 27.1 SDK)
Verified directly against `/Applications/Xcode.app/.../AlarmKit.framework/.../arm64e-apple-ios.swiftinterface`:
- **`Info.plist`**: MUST contain non-empty `NSAlarmKitUsageDescription` string.
- **Authorization**:
  - `AlarmManager.shared.authorizationState` (`notDetermined`, `denied`, `authorized`)
  - `try await AlarmManager.shared.requestAuthorization()`
- **Metadata**:
  ```swift
  @available(iOS 26.0, *)
  struct RingOpsAlarmMetadata: AlarmMetadata {
      var title: String
      var body: String
      var incidentId: String?
      var ackUrl: String?
  }
  ```
- **Alert Presentation** (note iOS 26.1 deprecation of `stopButton`):
  ```swift
  if #available(iOS 26.1, *) {
      let alert = AlarmPresentation.Alert(
          title: LocalizedStringResource(stringLiteral: title),
          secondaryButton: secondaryButton,
          secondaryButtonBehavior: .custom
      )
  } else {
      // Fallback for iOS 26.0 using stopButton parameter
  }
  ```
- **Attributes & Configuration**:
  - `let attributes = AlarmAttributes<RingOpsAlarmMetadata>(presentation: AlarmPresentation(alert: alert), metadata: metadata, tintColor: .red)`
  - `let config = AlarmManager.AlarmConfiguration.alarm(schedule: .fixed(Date().addingTimeInterval(1)), attributes: attributes, stopIntent: StopAlarmIntent(...), secondaryIntent: AckAlarmIntent(...), sound: .default)`
  - `try await AlarmManager.shared.schedule(id: UUID(), configuration: config)`

### `NotificationServiceExtension` Pipeline (`NotificationService.swift`)
1. Decrypt `ciphertext` (using `iv` and key stored in shared App Group Keychain/Defaults) if present.
2. Parse `mode` (`alarm`, `call`, `notification`), `level`, `volume`, `sound`, `call`, `caller`, `incident_id`, `ack_url`, `tts`.
3. Apply `level`:
   - `critical`: if Critical Alert permission is granted, set `UNNotificationSound.criticalSoundNamed(..., withAudioVolume:)`; otherwise degrade gracefully to `.timeSensitive` + loud sound so alerts never fail silently.
   - `timeSensitive` / `active` / `passive`: set `interruptionLevel`.
4. Synthesize 30-second repeating `.caf` ringtone in App Group `Library/Sounds` (`AudioLooper.swift`) when `mode == .call` or `mode == .alarm` or `call == "1"`.
5. On iOS 26+, when `mode == .alarm || mode == .call` and `AlarmManager.shared.authorizationState == .authorized`, schedule an immediate `AlarmKit` alarm (1s schedule) to guarantee system alarm ringthrough even in Silent/Focus mode.
6. Persist/archive alert into App Group shared store (`SharedAlertStore.swift`) and post Darwin notification (`app.capgo.ringops.newalert`) so the main app updates live and presents the full-screen Alarm or Incoming Call UI if open.

---

## 4. Native Android Architecture (`android/`)

### Project & Build Setup
- Kotlin + Jetpack Compose Material 3 + Gradle Kotlin DSL.
- `compileSdk = 36`, `targetSdk = 36`, `minSdk = 26`, `applicationId = "app.capgo.ringops"`.
- **Conditional Firebase plugin** in `android/app/build.gradle.kts`:
  ```kotlin
  if (file("google-services.json").exists()) {
      apply(plugin = "com.google.gms.google-services")
  }
  ```
  This allows `./gradlew assembleDebug testDebugUnitTest lintDebug` to build cleanly in open-source clones without committing private Firebase config.

### Notification Channels
- `ringops_standard`: Default importance.
- `ringops_time_sensitive`: High importance.
- `ringops_alarm`: `IMPORTANCE_HIGH`, `setBypassDnd(true)`, `enableVibration(true)`.
- `ringops_call`: `IMPORTANCE_HIGH`, `setBypassDnd(true)`, `enableVibration(true)`.

### Alarm & Incoming Call Bypass (`AlarmRingingService`)
- `ForegroundService` (`foregroundServiceType="mediaPlayback"`):
  1. Acquires `PowerManager.PARTIAL_WAKE_LOCK` with a safety timeout.
  2. Plays looping audio via `MediaPlayer` / `AudioTrack` configured with `AudioAttributes.USAGE_ALARM` & `CONTENT_TYPE_SONIFICATION` (respects alarm stream, ringing even when media/ringer volume is muted or on vibrate).
  3. Runs strong repeating `VibrationEffect` waveform pattern.
  4. Posts high-priority `NotificationCompat` with `setFullScreenIntent(...)`, `setCategory(CATEGORY_ALARM or CATEGORY_CALL)`, and for `call` mode builds `NotificationCompat.CallStyle.forIncomingCall(callerPerson, declinePendingIntent, answerPendingIntent)`.
  5. Starts `AlertFullScreenActivity` (for `alarm`) or `IncomingCallActivity` (for `call`) with `setShowWhenLocked(true)` and `setTurnScreenOn(true)` plus `FLAG_KEEP_SCREEN_ON`.

### Lock-Screen Activities & TTS
- `IncomingCallActivity`: Pulsing avatar ring, caller/service name, severity badge, **Answer** (stops siren, triggers `POST ack_url`, optionally speaks title/body with `android.speech.tts.TextToSpeech`, opens incident detail/URL) and **Decline / Snooze** (stops siren, schedules snooze alarm via `AlarmManager` if snoozed).
- `AlertFullScreenActivity`: High-contrast red on-call alarm card with Acknowledge, Snooze, Open URL, and TTS playback.

### Readiness Checklist & Self-Hosted Stream
- `ReadinessScreen`: Interactive diagnostics verifying and opening system settings for:
  1. `POST_NOTIFICATIONS` (Android 13+)
  2. `USE_FULL_SCREEN_INTENT` (`Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT` on Android 14+)
  3. Do Not Disturb bypass (`NotificationManager.isNotificationPolicyAccessGranted` -> `ACTION_NOTIFICATION_POLICY_ACCESS_SETTINGS`)
  4. Battery optimization exemption (`PowerManager.isIgnoringBatteryOptimizations` -> `ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`)
- `SelfHostedStreamService`: Optional persistent foreground service connecting via SSE/WebSocket to `/stream/:device_key` for de-Googled / self-hosted Android setups without FCM.

---

## 5. Server Architecture (`server/`)

- Dual-runtime TypeScript codebase using standard Web APIs (`Request`, `Response`, `crypto.subtle`):
  - **Cloudflare Workers**: `server/src/worker.ts` + `wrangler.jsonc` (KV/D1 backed device registry & incident store).
  - **Self-Hosted Bun / Docker**: `server/src/bun-server.ts` (`bun:sqlite` persistence) + `server/Dockerfile` + `server/docker-compose.yml`.
- **Push Senders**:
  - `apns.ts`: WebCrypto ES256 JWT generation from `.p8` key + HTTP/2 APNs delivery supporting `interruption-level: critical | time-sensitive | active | passive`, `mutable-content: 1`, `sound: { critical: 1, name, volume }`, and `apns-push-type: alert | background`.
  - `fcm.ts`: WebCrypto RS256 Google OAuth2 service-account token exchange + FCM HTTP v1 delivery with `android.priority = "HIGH"` and `data` payload containing full Bark + RingOps fields.
  - `stream.ts`: In-memory/DO SSE fan-out for self-hosted Android clients.
- **Tests**: Comprehensive `bun test` suite covering Bark v1 path parsing, v2 JSON & batch `device_keys`, mode inference, `/register`, `/ping`, `/healthz`, `/ack/:incident_id`, and APNs/FCM payload construction.

---

## 6. Generated Assets & Store Metadata (`scripts/`, `store/`)

- `scripts/generate-assets.ts` (run with `bun`):
  - Generates vector-crisp PNG icons for iOS (`1024x1024`), Android mipmap densities (`mdpi`..`xxxhdpi` + adaptive foreground/background/monochrome), Play Store (`512x512` icon + `1024x500` feature graphic).
  - Synthesizes clean PCM audio assets and exports both `.caf` (for iOS bundle + NSE) and `.wav` (for Android `res/raw`): `siren`, `alarm_urgent`, `ringtone_classic`, `ringtone_modern`, `pager_beep`, `chime`.
- `store/`:
  - `store/app-store.md`: ASO title, subtitle, 100-byte keywords, promotional text, full description, review notes.
  - `store/play-store.md`: Google Play listing metadata, short/full description, Data Safety & policy answers.
  - `store/privacy-policy.md`: Zero-tracking, open-source privacy policy.
  - `store/critical-alerts-request.md`: Ready-to-submit justification for Apple's Critical Alerts entitlement portal form.
  - `scripts/asc/prepare-submission.ts`: App Store Connect API metadata automation script.
