# RingOps

**Free, open-source, Bark-compatible on-call alarm and incoming-call push notifications for iOS and Android.**

RingOps is built for SREs, DevOps engineers, sysadmins, maintenance technicians, and anyone on call who needs webhook/URL-triggered alerts that actually wake them up—even when their phone is on Silent, Do Not Disturb, or locked.

Maintained as a free, open-source project under the [Capgo](https://github.com/Cap-go) organization (MIT License).

## Key Features

- **100% Bark API Compatible**: Drop-in replacement for Bark v1 GET/POST URL endpoints (`/:key/:title/:body`) and v2 JSON (`POST /push`), plus encrypted push (`ciphertext`).
- **On-Call Alarm Mode (`mode=alarm`)**: Breaks through Silent mode and Do Not Disturb using platform-native alarm pathways so critical pages are never missed.
- **Incoming Call Mode (`mode=call` / `call=1`)**: Renders an urgent full-screen incoming-call style screen with looping ringtone, caller/service identity, severity badge, one-tap Acknowledge (`ack_url` callback), Snooze, and optional text-to-speech incident readout (`tts=1`).
- **Self-Hostable Relay**: Run on Cloudflare Workers (zero-cost tier friendly) or self-host via Bun / Docker with SQLite.
- **Zero Accounts, Zero Tracking**: No sign-up wall, no ads, no analytics SDKs. Just install, copy your device push URL, and start alerting.

## Platform Bypass Architecture

| Feature | iOS (`app.capgo.ringops`) | Android (`app.capgo.ringops`) |
| --- | --- | --- |
| **Standard & Time-Sensitive Push** | `UNUserNotificationCenter` (`active`, `passive`, `timeSensitive`) | FCM High Priority + Notification Channels |
| **Bypass Silent / DND (Alarms)** | iOS 26+ `AlarmKit` system alarm (no special entitlement) + Critical Alerts (`UNNotificationSound.criticalSoundNamed`) | `AudioAttributes.USAGE_ALARM` foreground service + `setBypassDnd(true)` channel |
| **Incoming Call Experience** | 30s synthesized looping `.caf` in NSE + Full-Screen Call UI + TTS readout (opt-in PushKit/CallKit behind `#if ENABLE_VOIP_PUSH`) | `NotificationCompat.CallStyle.forIncomingCall` + Lock-screen `FullScreenIntent` Activity + TTS readout |
| **De-Googled / Self-Hosted Stream** | APNs direct / custom Bark server URL | FCM HTTP v1 + optional foreground SSE/WebSocket listener (`SelfHostedStreamService`) |

## Quickstart (`curl`)

Trigger a standard Bark-compatible alert:
```bash
curl "https://your-ringops-server.example.com/<device_key>/Database%20Down/Primary%20Postgres%20unreachable"
```

Trigger a full-volume On-Call Alarm:
```bash
curl -X POST "https://your-ringops-server.example.com/push" \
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
curl -X POST "https://your-ringops-server.example.com/push" \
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

## Repository Layout

- `ios/` — Native Swift / SwiftUI iOS app + `NotificationServiceExtension` (`project.yml` via XcodeGen)
- `android/` — Native Kotlin / Jetpack Compose Android app
- `server/` — TypeScript Bark-compatible push relay (Cloudflare Workers + Bun / Docker)
- `scripts/` — Procedural icon/sound asset generator & App Store Connect automation
- `store/` — App Store, Google Play, privacy policy, and Apple Critical Alerts request templates
- `docs/` — Architecture specification (`docs/ARCHITECTURE.md`), API reference, and self-hosting guide

## License

MIT — Copyright (c) 2026 Digital Shift OÜ (Capgo).
