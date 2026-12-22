# Captern: App Store Connect metadata

App Store Connect metadata for version 1.0.1 (app ID 6847705899). Update it here when you change it there.

## App information

- **Bundle ID**: `app.capgo.ringops`
- **Primary language**: English (U.S.)
- **Category**: Developer Tools (secondary: Utilities)
- **Age rating**: 4+ (every question answered "None" or "No")
- **Content rights**: does not use third-party content
- **Price**: Free, base territory United States
- **Availability**: every territory except mainland China, which needs an ICP filing; new territories are added automatically
- **Release**: automatically after approval
- **Copyright**: `2026 Digital Shift OÜ`
- **Support URL**: https://captern.app/support
- **Marketing URL**: https://captern.app
- **Privacy policy URL**: https://captern.app/privacy

## App privacy (published)

Data collected, both used only for App Functionality, linked to the device, and not used for tracking:

- **Identifiers: Device ID**: the random device key and the APNs push token, stored on the relay to deliver pages.
- **Diagnostics: Other Diagnostic Data**: delivery receipts (arrival time, whether the page rang as an alarm, sound, alarm permission, iOS version), deleted after 7 days.

## Name (30 characters max)
```
Captern: On-Call Alarm & Push
```

## Subtitle (30 characters max)
```
On-call pager for engineers
```

## Promotional text (170 characters max)
```
Get paged when production breaks. One HTTP request makes your iPhone ring like an alarm or an incoming call, even on Silent. Free, open source, no account.
```

## Keywords (100 bytes max)

Words already in the name and subtitle are left out, since Apple indexes those anyway.
```
paging,incident,alert,sre,devops,webhook,uptime,monitoring,outage,escalation,oncall,siren,wake
```

## Description
```
Captern turns an alert from your monitoring into a page on your iPhone that you will not sleep through.

Your iPhone gets a private push URL. Call it from Alertmanager, Grafana, Uptime Kuma, a cron job, a CI pipeline or curl, and choose how hard it should page you:

• Notification: a Time Sensitive notification.
• Alarm: rings as a system alarm on iOS 26 and later, even when the phone is on Silent or in a Focus.
• Call: rings with a ringtone, like an incoming call, until you answer.

Tap the alert to open the incident and acknowledge it. When the page includes an acknowledgement URL, Captern calls it so your monitoring knows someone is on it.

PAIR WITH A BROWSER
In Integrate, scan the QR code on captern.app and confirm the matching code. You can also copy your private push URL.

BUILT FOR ON-CALL
• Every page lands in one incident list with its source, severity and status.
• Send the same incident ID again to update an alert instead of creating a new one.
• A ring test checks the whole path, from a URL to a ringing phone, with the app closed.
• Optional end-to-end encryption (AES-GCM or AES-CBC): the relay only sees ciphertext.
• Pages can link to a runbook or dashboard.

OPEN SOURCE, NO ACCOUNT
Captern is free and MIT licensed. There is no sign-up, no ads and no analytics. Use the hosted relay or run your own on Cloudflare Workers or Docker. The push API is compatible with Bark, so existing Bark integrations keep working.

Source code: github.com/Cap-go/captern
```

## App Review notes
```
Captern is a free, open-source (MIT) on-call pager for engineers. No account or login is needed. Source: https://github.com/Cap-go/captern

How to test:
1. Open the app and follow the setup steps. It asks for notification permission and, on iOS 26 and later, for alarm permission (AlarmKit).
2. On the Setup tab, run the ring test. It opens a test page in Safari that sends a page to this iPhone.
3. Lock the phone and do not swipe Captern away. After the countdown, the phone rings: as a system alarm for "alarm" and "call" pages on iOS 26+, as a Time Sensitive notification otherwise.
4. Tap the alert. Captern opens on the incident; tap Acknowledge.

You can also page the phone from any browser or terminal with the push URL shown on the Integrate tab, for example:
https://api.captern.app/<device key>/Test/Hello?mode=alarm

Optional QR pairing: open https://captern.app/dashboard/devices?free=1 on a second screen. In Integrate, tap Scan setup QR code and confirm the matching code. Camera access is optional and images stay on device.

Why the app uses these features:
- AlarmKit (iOS 26+): the user explicitly opts in, so urgent on-call pages ring through Silent mode and Focus. Alarms are only scheduled when a page arrives from the user's own monitoring.
- Background remote notifications (remote-notification): used to schedule the AlarmKit alarm when an alarm or call page arrives while the app is in the background.
- Time Sensitive notifications: used for plain notification pages.
The app does not use Critical Alerts, VoIP/PushKit or CallKit.
```

## What's new in 1.0.1

Mute a noisy source for 1, 8, or 24 hours while other alerts keep ringing. Open an incident to mute its group or caller, or use Settings to mute all alerts on this device. Muted pages stay in Incidents without acknowledging them or stopping team escalation.

## Screenshots

Use the opaque PNGs in `store/screenshots/captern/iphone-6.9/` (1320 × 2868) and `store/screenshots/captern/ipad-13/` (2064 × 2752). The iPhone gallery shows alarm permissions, incident actions and a lock-screen test. The iPad gallery shows incident details and the feed. Both galleries include a source-muting caption over an existing incident list capture. The test preview uses the relay’s actual ring-test page with a sample countdown.

The original simulator JPEGs in `store/screenshots/app-store/` are source material. They include obsolete branding and URLs. See [the asset guide](BRAND.md) for regeneration and validation.
