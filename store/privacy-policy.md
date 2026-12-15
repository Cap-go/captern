# Privacy Policy — RingOps

_Last updated: December 15, 2026_

**RingOps** (`app.capgo.ringops`) is a free, open-source (MIT License) application maintained by **Digital Shift OÜ (Capgo)** (`https://github.com/Cap-go/ringops`).

## 1. Zero Analytics, Zero Ads, Zero Tracking

RingOps contains **no advertising SDKs, no third-party analytics, no crash-reporting trackers, and no user account registration**. We do not sell, rent, or monetize any user data.

## 2. Information Processed

RingOps processes only the minimal technical data required to deliver your push notifications and alerts:

- **Device Key & Push Token**: A randomly generated `device_key` and platform push token (APNs device token on iOS or FCM token on Android, or `"sse-stream"` when using Self-Hosted Stream mode) are sent to the relay server URL configured in your app's Settings.
- **Alert Payloads**: Alert titles, bodies, and metadata sent to your relay server are routed directly to your device and stored **only locally** on your device (in the iOS App Group container or Android app preferences). You may clear your local history at any time inside the app.
- **End-to-End Encryption (Optional)**: When you configure an AES-CBC or AES-GCM key in Settings, payload contents (`ciphertext`) are decrypted strictly on-device; relay servers cannot read encrypted alert bodies.
- **Acknowledgement Webhooks (`ack_url`)**: Only when you tap **Acknowledge** or **Answer** on an alert that includes an `ack_url`, your device sends a POST acknowledgement request to that configured URL and/or your relay server's `/ack/:incident_id` endpoint.

## 3. Self-Hosting

You are free to point the RingOps mobile apps at your own Cloudflare Worker or Bun/Docker relay server (`server/` in the open-source repository) so that zero traffic ever touches any shared infrastructure.

## 4. Children's Privacy

RingOps is a technical developer and operations tool and is not directed at children under 13.

## 5. Contact

Questions or privacy requests can be sent to **support@capgo.app** or opened at `https://github.com/Cap-go/ringops/issues`.
