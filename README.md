<p align="center">
  <img src="store/assets/github-social-preview.png" alt="Captern — On-call alerts that wake you up. Open-source pager for iPhone and Android." width="100%" />
</p>

# Captern

**Free, open-source, Bark-compatible on-call alarm and incoming-call push notifications for iOS and Android.**

Captern is built for SREs, DevOps engineers, sysadmins, maintenance technicians, and anyone on call who needs webhook/URL-triggered alerts that actually wake them up—even when their phone is on Silent, Do Not Disturb, or locked.

**Website**: [https://captern.app](https://captern.app)  
**Default Relay API**: [https://api.captern.app](https://api.captern.app)

Maintained as a free, open-source project under the [Capgo](https://github.com/Cap-go) organization (MIT License).

## Pair your phone

Open [free setup](https://captern.app/dashboard/devices?free=1) or [Team setup](https://captern.app/dashboard/devices) on your computer. In the app, choose **Integrate → Scan setup QR code**. Check that the six characters match, then tap **Pair phone**. Only approve a browser you trust. It receives your device key and can page your phone.

The QR code expires after three minutes and works once. If you’re on the same phone or using an older app, choose the manual option and paste the private URL from **Integrate → Copy**. QR pairing uses the hosted Captern relay.

## Key Features

- **100% Bark API Compatible**: Drop-in replacement for Bark v1 GET/POST URL endpoints (`/:key/:title/:body`) and v2 JSON (`POST /push`), plus encrypted push (`ciphertext` via AES-CBC / AES-GCM).
- **On-Call Alarm Mode (`mode=alarm`)**: Breaks through Silent mode and Do Not Disturb using platform-native alarm pathways so critical pages are never missed.
- **Incoming Call Mode (`mode=call` / `call=1`)**: Renders an urgent full-screen incoming-call screen with looping ringtone, caller/service identity, severity badge, one-tap Acknowledge (`ack_url` callback), Snooze, and optional text-to-speech incident readout (`tts=1`).
- **Native Monitoring Webhooks**: Paste `https://api.captern.app/hook/<device_key>/<platform>` into OpenStatus, Grafana, Prometheus Alertmanager, Uptime Kuma or Datadog. Captern reads each tool's own payload. Setup: [captern.app/docs/integrations](https://captern.app/docs/integrations).
- **Self-Hostable Relay**: Run on Cloudflare Workers (KV + D1) or self-host via Bun / Docker with SQLite.
- **Zero Accounts, Zero Tracking**: No sign-up wall, no ads, no analytics SDKs. Pair your phone and start alerting.

## Platform Bypass Architecture

| Feature | iOS (`app.capgo.ringops`) | Android (`app.capgo.ringops`) |
| --- | --- | --- |
| **Standard & Time-Sensitive Push** | `UNUserNotificationCenter` (`active`, `passive`, `timeSensitive`) | FCM High Priority + Notification Channels |
| **Bypass Silent / DND (Alarms)** | iOS 26+ `AlarmKit` system alarm (no special entitlement) + Critical Alerts (`UNNotificationSound.criticalSoundNamed`) Insistent alarm-category notification on a `USAGE_ALARM` channel (rings on silent; Do Not Disturb lets alarms through by default) |
| **Incoming Call Experience** | 30s synthesized looping `.caf` in NSE + Full-Screen Call UI + TTS readout (opt-in PushKit/CallKit behind `#if ENABLE_VOIP_PUSH`) Lock-screen full-screen intent activity that plays the page sound until acknowledged or snoozed + TTS readout |
| **De-Googled / Self-Hosted Stream** | APNs direct / custom Bark server URL FCM HTTP v1 (data-only, high priority) to your own relay URL |

## Quickstart (`curl`)

Send a notification that rings once as an alarm if nobody acknowledges within 60 seconds. Append `?auto_upgrade=false` for notification only. [Configure the delay and fallback](https://captern.app/docs/api#automatic-escalation).
```bash
curl "https://api.captern.app/<device_key>/Database%20Down/Primary%20Postgres%20unreachable"
```

Trigger a full-volume On-Call Alarm:
```bash
curl -X POST "https://api.captern.app/push" \
  -H "Content-Type: application/json" \
  -d '{
    "device_key": "<device_key>",
    "title": "SEV-1: Production API Down",
    "subtitle": "us-east-1 health check failed",
    "body": "HTTP 503 for >2m on api.example.com",
    "mode": "alarm",
    "level": "critical",
    "volume": "10",
    "sound": "siren",
    "incident_id": "inc_2026_001",
    "ack_url": "https://oncall.example.com/webhooks/ack/inc_2026_001",
    "tts": "1"
  }'
```

Trigger an Incoming-Call style on-call page:
```bash
curl -X POST "https://api.captern.app/push" \
  -H "Content-Type: application/json" \
  -d '{
    "device_key": "<device_key>",
    "title": "PagerDuty Escalation",
    "body": "Redis cluster memory at 98%",
    "mode": "call",
    "caller": "Prod Alertmanager",
    "call": "1",
    "sound": "ringtone_classic",
    "repeat": "60",
    "snooze": "300",
    "ack_url": "https://oncall.example.com/ack/123"
  }'
```

## Build & Verification

- **Generate Sound & Procedural Fallback Assets**: `bun run scripts/generate-assets.ts`
- **Generate Brand Icons & Store Screenshots**: `bun run scripts/generate-store-assets.ts`
- **Relay Server Tests & Dry Run**: `cd server && bun test && bunx wrangler deploy --dry-run`
- **iOS Project & Builds**:
  ```bash
  cd ios && xcodegen generate
  DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer xcodebuild -project ios/RingOps.xcodeproj -scheme RingOps -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
  DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer xcodebuild -project ios/RingOps.xcodeproj -scheme RingOps -destination 'generic/platform=iOS' CODE_SIGNING_ALLOWED=NO build
  ```
- **Android Build, Unit Tests & Lint**:
  ```bash
  cd android && ./gradlew assembleDebug testDebugUnitTest lintDebug
  ```
- **Store Metadata Validation**: `bun run scripts/asc/prepare-submission.ts --dry-run`

## Screenshots

| Android alarm | Android call | Android incident | iPhone incident |
| :---: | :---: | :---: | :---: |
| <img src="store/screenshots/captern/play/1-alarm.png" width="190" alt="Alarm for a database outage" /> | <img src="store/screenshots/captern/play/2-call.png" width="190" alt="Call-style checkout alert" /> | <img src="store/screenshots/captern/play/3-incident.png" width="190" alt="Android incident actions" /> | <img src="store/screenshots/captern/iphone-6.9/2-incident.png" width="190" alt="iPhone incident actions" /> |

## Documentation & Store Submission

- `website/` — Astro marketing, documentation, privacy & support website (`https://captern.app`)
- [Brand & Identity Guide](store/BRAND.md)
- [Technical Architecture](docs/ARCHITECTURE.md)
- [Push API Reference](docs/API.md)
- [Self-Hosting & Build Guide](docs/SELF_HOSTING.md)
- [App Store Metadata](store/app-store.md) & [Play Store Metadata](store/play-store.md)
- [Apple Critical Alerts Entitlement Template](store/critical-alerts-request.md)
- [Privacy Policy](store/privacy-policy.md)

## License

MIT — Copyright (c) 2026 Digital Shift OÜ (Capgo).
