# RingOps — Google Play Store Listing Metadata

## Listing Fields

- **Application ID**: `app.capgo.ringops`
- **Category**: `Tools`
- **Content Rating**: `Everyone`
- **Free / Paid**: `Free` (MIT Open Source, no ads, no IAP)
- **Contact Email**: `support@capgo.app`
- **Website**: `https://github.com/Cap-go/ringops`
- **Privacy Policy**: `https://github.com/Cap-go/ringops/blob/main/store/privacy-policy.md`
- **Graphic Assets**:
  - App Icon (512x512): `store/assets/play-store-icon.png`
  - Feature Graphic (1024x500): `store/assets/play-store-feature-graphic.png`
  - Phone Screenshots (1080x1920):
    1. `store/screenshots/android/01-alarm-bypass.png`
    2. `store/screenshots/android/02-incoming-call.png`
    3. `store/screenshots/android/03-alerts-feed.png`
    4. `store/screenshots/android/04-endpoints-webhooks.png`
    5. `store/screenshots/android/05-readiness-degoogled.png`

### App Title (max 30 characters)
```
RingOps: On-Call Alarm & Push
```

### Short Description (max 80 characters)
```
Bark-compatible on-call alarms, incoming call pages, and webhook push alerts.
```

### Full Description
```
RingOps is a free, open-source (MIT) on-call alerting and Bark-compatible push client built for SREs, DevOps engineers, sysadmins, and maintenance teams.

Trigger reliable alerts from any webhook, monitoring tool, or curl command—even when your phone is locked, on vibrate, or in Do Not Disturb.

KEY FEATURES
• 100% Bark API v1 & v2 Compatible: Works out of the box with Bark GET URLs (/:key/:title/:body) and JSON POST /push requests, plus AES-CBC / AES-GCM encrypted payloads.
• Alarm Bypass Engine (USAGE_ALARM): Plays looping alert audio on the Android alarm stream (bypassing silent ringer/media volume) with repeating vibration and optional Do Not Disturb policy bypass.
• Lock-Screen Incoming Call & Alarm UI: Full-screen intent notifications and CallStyle alerts wake the screen immediately with Answer/Acknowledge (calling your ack_url webhook), Snooze via AlarmManager, and Text-to-Speech (TTS) incident readout.
• Self-Hosted & De-Googled Ready: Supports standard Firebase Cloud Messaging (FCM HTTP v1) as well as a built-in persistent SSE stream mode (/stream/:device_key) for de-Googled devices and private LAN relays.
• Interactive Readiness Checklist: One-tap diagnostics to verify POST_NOTIFICATIONS, Full-Screen Intent, Do Not Disturb access, and Battery Optimization exemption.
• Zero Accounts, Zero Tracking: No sign-up, no analytics SDKs, no ads.
```

## Google Play Policy & Data Safety Declarations

- **Collects or shares personal user data?**: **No** (the app stores preferences and alert history locally on-device and registers only an ephemeral push token with the user's configured relay server).
- **Is data encrypted in transit?**: **Yes** (HTTPS/TLS for relay communication; optional end-to-end AES-CBC/GCM payload encryption).
- **Foreground Services Declared**:
  - `mediaPlayback` (`AlarmRingingService`): Plays continuous alarm/ringtone audio on `AudioAttributes.USAGE_ALARM` until the user acknowledges or snoozes an active critical on-call alert.
  - `remoteMessaging` (`SelfHostedStreamService`): User-enabled optional persistent SSE listener for self-hosted/de-Googled environments without Google Play Services.
- **Full-Screen Intent (`USE_FULL_SCREEN_INTENT`)**: Used strictly for urgent `mode=alarm` and `mode=call` on-call incident alerts requiring immediate human acknowledgement, matching calling/alarm clock behavior.
- **Exact Alarms (`SCHEDULE_EXACT_ALARM`)**: Used strictly when the user explicitly snoozes an active incident alert and falls back cleanly to inexact alarms if exact-alarm permission is not granted.
