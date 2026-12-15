# RingOps — Apple App Store Connect Metadata

## Metadata Fields

- **Bundle ID**: `app.capgo.ringops`
- **SKU**: `APP_CAPGO_RINGOPS`
- **Primary Language**: `en-US`
- **Category**: `Developer Tools` (Secondary: `Utilities`)
- **Age Rating**: `4+`
- **Copyright**: `© 2026 Digital Shift OÜ`
- **Support URL**: `https://github.com/Cap-go/ringops/issues`
- **Marketing URL**: `https://github.com/Cap-go/ringops`
- **Privacy Policy URL**: `https://github.com/Cap-go/ringops/blob/main/store/privacy-policy.md`

### App Name (max 30 characters)
```
RingOps: On-Call Alarm & Push
```

### Subtitle (max 30 characters)
```
Bark-Compatible Pager Alerts
```

### Promotional Text (max 170 characters)
```
Free, open-source Bark-compatible webhook push notifications with iOS 26+ AlarmKit system alarms, full-screen incoming call pages, TTS readout, and self-hosted relays.
```

### Keywords (max 100 UTF-8 bytes)
```
oncall,pager,alarm,bark,push,webhook,sre,devops,incident,alert,server,monitoring,critical,uptime,ops
```

### Description
```
RingOps turns any webhook, monitoring alert, cron job, or curl command into an unmistakable on-call alarm or incoming-call page on your iPhone—built 100% open source (MIT) with zero accounts, zero tracking, and zero subscription fees.

DESIGNED FOR ON-CALL ENGINEERS & OPERATORS
When production goes down at 3:00 AM, silent banners aren't enough. RingOps combines drop-in Bark API v1 & v2 compatibility with native iOS escalation features:

• 100% Bark API Compatible: Trigger alerts with simple HTTP GET URLs (/:key/:title/:body) or JSON POST /push payloads—including batch device_keys, icon/group/url fields, and end-to-end AES-CBC / AES-GCM ciphertext encryption.
• iOS 26+ AlarmKit System Alarms: Automatically triggers system-level alarms on iOS 26+ when you receive mode=alarm or mode=call alerts, breaking through Silent switch and Focus modes without proprietary vendor lock-in.
• Full-Screen Alarm & Incoming Call Overlays: Launches a high-contrast on-call screen with looping 30-second synthesized ringtones, caller/service identity, severity badge, one-tap Acknowledge (invoking your ack_url webhook), Snooze, and Text-to-Speech (TTS) incident readout.
• 6 Custom Alert Sounds: Bundled crisp siren, urgent klaxon, classic & modern ringtones, pager beep, and chime—plus an interactive Readiness & Permission checklist.
• Self-Hostable & Private: Use a self-hosted Cloudflare Workers or Bun/Docker relay. Your alerts stay yours with no analytics SDKs or third-party tracking.

COMPATIBLE WITH YOUR STACK
Drop your RingOps webhook URL into Prometheus Alertmanager, Grafana, PagerDuty, Uptime Kuma, Datadog, Sentry, GitHub Actions, Home Assistant, or any shell script.
```

### What's New (v1.0.0)
```
Initial open-source release of RingOps featuring Bark v1/v2 push compatibility, iOS 26+ AlarmKit integration, 30s Notification Service Extension audio loops, AES payload decryption, and full-screen Alarm & Incoming Call screens.
```

## App Review Notes
```
RingOps is a free, MIT open-source developer utility for receiving webhook-triggered operational push alerts (compatible with the open-source Bark protocol).

How to test without a backend server:
1. Open the app -> grant Notification permissions (and AlarmKit permission if testing on iOS 26+).
2. On the "Alerts" tab, tap "Test Alarm" or "Test Call" in the Instant On-Call Simulator card to immediately preview the full-screen alarm/incoming-call experience, looping audio, TTS readout, Acknowledge, and Snooze flows.
3. On the "Readiness" tab, preview all 6 bundled .caf ringtones and verify permission statuses.
4. On the "Endpoints" tab, inspect your auto-generated device push key, QR code, and curl examples.

No login or account is required. PushKit VoIP background mode is intentionally disabled in this App Store build (guarded behind #if ENABLE_VOIP_PUSH) in favor of standard APNs + Notification Service Extension + iOS 26+ AlarmKit.
```

## App Store Graphic & Screenshot Assets

- **App Icon (1024x1024 RGB, no alpha)**: `ios/RingOps/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png`
- **iPhone 6.7"/6.9" Screenshots (1290x2796 RGB)**:
  1. `store/screenshots/ios/01-alarm-bypass.png` — *Wake Up Through Silent & DND*
  2. `store/screenshots/ios/02-incoming-call.png` — *Full-Screen Call Escalation*
  3. `store/screenshots/ios/03-alerts-feed.png` — *Every Page In One Timeline*
  4. `store/screenshots/ios/04-endpoints-bark.png` — *100% Bark API Compatible*
  5. `store/screenshots/ios/05-readiness-alarmkit.png` — *Verified Delivery Readiness*
- **iPad 13" Screenshots (2048x2732 RGB)**:
  1. `store/screenshots/ios-ipad/01-ipad-alarm-overview.png` — *Immediate On-Call Escalation*
  2. `store/screenshots/ios-ipad/02-ipad-endpoints-readiness.png` — *Bark API & iOS 26+ AlarmKit*
