# RingOps: Google Play listing

This is the listing that is live in Play Console (app id 4975058749083670062, developer account Digital Shift OU). Keep it in sync when you change the store.

## App

- **Package**: `app.capgo.ringops`
- **App name**: RingOps: On-Call Alarm & Push
- **Category**: Tools
- **Price**: Free. No ads, no in-app purchases.
- **Contact email**: support@capgo.app
- **Website**: https://ringops.link
- **Privacy policy**: https://ringops.link/privacy

## Graphics

- App icon (512x512): `store/assets/play-store-icon.png`
- Feature graphic (1024x500): `store/assets/play-store-feature-graphic.png`
- Phone screenshots: `store/screenshots/play/`

## Short description (80 characters max)

```
Monitoring alerts that ring like an alarm or a phone call, even on silent.
```

## Full description

```
RingOps turns an alert from your monitoring into a page on your phone that you will not sleep through.

Your phone gets a private push URL. Call it from Alertmanager, Grafana, Uptime Kuma, a cron job, a CI pipeline or curl, and choose how hard it should page you:

• Notification: a high-priority notification.
• Alarm: rings full screen on the alarm volume, even when the phone is on silent, until you handle it.
• Call: rings with a ringtone, like an incoming call, until you answer.

Open the page to see the incident and acknowledge it. When the page includes an acknowledgement URL, RingOps calls it so your monitoring knows someone is on it.

BUILT FOR ON-CALL
• Every page lands in one incident list with its source, severity and status.
• Send the same incident ID again to update an alert instead of creating a new one.
• A ring test checks the whole path, from a URL to a ringing phone, with the app closed.
• Optional end-to-end encryption (AES-GCM or AES-CBC): the relay only sees ciphertext.
• Pages can link to a runbook or dashboard.

OPEN SOURCE, NO ACCOUNT
RingOps is free and MIT licensed. There is no sign-up, no ads and no analytics. Use the hosted relay or run your own on Cloudflare Workers or Docker. The push API is compatible with Bark, so existing Bark integrations keep working.

Source code: github.com/Cap-go/ringops
```

## App content declarations

- **Privacy policy**: https://ringops.link/privacy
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
  - Accounts: none. Data deletion: on request, steps at https://ringops.link/privacy#delete-your-data
  - Device or other IDs (device key, FCM token): collected, required, not ephemeral, for app functionality.
  - App info and performance, Diagnostics (delivery receipts): collected, required, not ephemeral, for app functionality.

## Permissions and Play declarations

- `USE_FULL_SCREEN_INTENT`: alarm and call pages open the ringing screen over the lock screen. Declared as the app's core alarm function.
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
