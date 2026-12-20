# Captern: Google Play listing

This is the listing configured in Play Console (app id 4975058749083670062, developer account Digital Shift OU). Keep it in sync when you change the store.

## App

- **Package**: `app.capgo.ringops`
- **App name**: Captern: On-Call Alarm & Push
- **Category**: Tools
- **Price**: Free. No ads, no in-app purchases.
- **Contact email**: support@capgo.app
- **Website**: https://captern.app
- **Privacy policy**: https://captern.app/privacy

## Graphics

- App icon (512x512): `store/assets/play-store-icon.png`
- Feature graphic (1024x500): `store/assets/play-store-feature-graphic.png`
- Phone screenshots: `store/screenshots/captern/play/` (alarm, call, incident, source muting). The JPEGs in `store/screenshots/play/` are source captures only.

## Short description (80 characters max)

```
Turn monitoring webhooks into on-call alarms and call-style alerts.
```

## Full description

```
Captern turns monitoring webhooks into alerts on your Android phone. Connect OpenStatus, Grafana, Alertmanager, Uptime Kuma, Datadog, a cron job or a script.

CHOOSE HOW YOUR PHONE ALERTS YOU
• Notification delivers a regular push alert.
• Alarm uses your alarm volume and can open full screen when your phone is locked.
• Call-style alerts use a ringtone and an incoming-call screen. They do not place a phone call.

Check permissions and alarm volume in Setup. Send a test page, lock your phone and acknowledge the alert. Your device settings and Do Not Disturb rules can affect delivery and sound.

PAIR WITH A BROWSER
In Integrate, scan the QR code on captern.app and confirm the matching code. You can also copy your private push URL.

BUILT FOR ON-CALL
• Review open and acknowledged incidents in one place.
• Acknowledge or snooze an alert from the ringing screen.
• Open a runbook or dashboard from an incident.
• Keep your private push URL masked until you choose to reveal it.
• Use optional AES-GCM or AES-CBC encryption for direct alerts.

Direct paging is free. The app has no sign-up, ads or analytics. If your organization uses Captern Team, you can receive escalated pages and acknowledge them from the same app.

Source code: github.com/Cap-go/captern
```

## App content declarations

- **Privacy policy**: https://captern.app/privacy
- **Ads**: none.
- **App access**: no restricted parts, no sign-in.
- **Advertising ID**: not used.
- **Government app**: no.
- **Financial features**: none.
- **Health**: none.
- **Target audience**: 18 and over.
- **Content rating (IARC, "All Other App Types")**: every answer No. Result: Everyone (ESRB), PEGI 3, USK all ages, rated for 3+ elsewhere.
- **Data safety**:
  - Collects data: yes. Shares data with third parties: no.
  - Encrypted in transit: yes.
  - Accounts: none. Data deletion: on request, steps at https://captern.app/privacy#delete-your-data
  - Device or other IDs (device key, FCM token): collected, required, not ephemeral, for app functionality.
  - App info and performance, Diagnostics (delivery receipts): collected, required, not ephemeral, for app functionality.

## Permissions and Play declarations

- `USE_FULL_SCREEN_INTENT`: alarm and call pages open the ringing screen over the lock screen. The Play Console declaration must describe the app’s core alarm function.
- `SCHEDULE_EXACT_ALARM`: snooze rings again on time. Optional; without it the snooze alarm is inexact. No declaration needed.
- No foreground service and no `USE_EXACT_ALARM`, so no foreground service declaration.

## Release build

The release build is signed with the upload key when these environment variables are set. The key and its password are not in the repository.

```
export RINGOPS_UPLOAD_STORE_FILE=/path/to/upload.jks
export RINGOPS_UPLOAD_STORE_PASSWORD=...
cd android && ./gradlew bundleRelease
```

`android/app/google-services.json` (Firebase project `capgo-ringops`) must be present, or the build cannot receive pages. It is not committed.
