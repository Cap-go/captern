# Captern Agent & Contributor Guidelines

## Architecture & Stack
- **iOS (`ios/`)**: Pure native Swift / SwiftUI application generated via `xcodegen` from `ios/project.yml`, targeting iOS 17.0+ (with `@available(iOS 26.0, *)` `AlarmKit` support). Includes `NotificationServiceExtension` for Critical Alerts, AES decryption, 30s `.caf` ringtone synthesis, and App Group state sharing (`group.app.capgo.ringops`).
- **Android (`android/`)**: Pure native Kotlin + Jetpack Compose Material 3 application (`compileSdk = 36`, `targetSdk = 36`, `minSdk = 26`, `applicationId = "app.capgo.ringops"`). Receives data-only FCM HTTP v1 pages (`push/RingOpsMessagingService`), rings alarm and call pages with an insistent alarm-category notification on `USAGE_ALARM` channels plus a full-screen lock-screen `ring/RingingActivity` (no foreground service), and posts delivery receipts and acknowledgements to the relay. Tabs: Incidents, Integrate, Setup, Settings, with first-run onboarding.
- **Push Relay Server (`server/`)**: TypeScript Bark-compatible v1/v2 API relay with Captern on-call extensions, running on both Cloudflare Workers (`wrangler.jsonc`) and standalone Bun/Docker (`bun-server.ts` + SQLite).
- **Assets & Store (`scripts/`, `store/`)**: Procedural asset generation (`scripts/generate-assets.ts`) and App Store / Google Play listing metadata & submission tooling.

## Build & Verification Commands
- **Assets**: `bun run scripts/generate-assets.ts`
- **Server tests & dry-run**: `cd server && bun test` and `bunx wrangler deploy --dry-run`
- **iOS**:
  - Generate project: `cd ios && xcodegen generate`
  - Simulator build: `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer xcodebuild -project ios/RingOps.xcodeproj -scheme RingOps -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build`
  - Device build: `DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer xcodebuild -project ios/RingOps.xcodeproj -scheme RingOps -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build`
- **Android**:
  - `cd android && ./gradlew assembleDebug testDebugUnitTest lintDebug`

## Device & Simulator Policy (CRITICAL)
- **NEVER** boot a local iOS Simulator or Android Emulator (`xcrun simctl boot`, `emulator -avd`, or T3 `hostId: local`). Booting simulators/emulators locally overloads this machine.
- All simulator/emulator runs must target the remote T3 device host **macincloud** (`hostId: 02abbd01-ff24-4ade-8d7a-106d3910c837`). If `macincloud` is unreachable, skip simulator/emulator steps, verify via headless compilation and unit tests, and report clearly.

## Security & Credentials
- **NEVER** commit private credentials or signing files: `google-services.json`, `.p8`, `.p12`, `.jks`, `.keystore`, `.dev.vars`, or `.env` files.
- Keep `com.google.gms.google-services` conditional in `android/app/build.gradle.kts` (`if (file("google-services.json").exists()) apply(plugin = "com.google.gms.google-services")`) so open-source contributors and CI build cleanly without Firebase credentials.

## Customer sign-in
- Sign in with email and password. Never send an email code, PIN or link for login, including as a fallback or second step. Keep passkeys limited to existing workspaces.
- Open the dashboard immediately after signup. Signup, login and free dashboard access must work with email delivery disabled. Test these flows with an unverified account.
- Offer email confirmation in Settings and require it only for paid checkout or linking a legacy workspace. Confirmation and password reset links never create sessions.
