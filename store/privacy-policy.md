# Privacy Policy — Captern

_Last updated: December 17, 2026_

**Captern** (`app.capgo.ringops`) is a free, open-source (MIT License) application maintained by **Digital Shift OÜ (Capgo)** (`https://github.com/Cap-go/captern`).

## 1. Zero Analytics, Zero Ads, Zero Tracking

Captern contains **no advertising SDKs, no third-party analytics, no crash-reporting trackers, and no user account registration**. We do not sell, rent, or monetize any user data.

## 2. Information Processed

Captern processes only the minimal technical data required to deliver your push notifications and alerts:

- **Device Key & Push Token**: A randomly generated `device_key` and platform push token (APNs device token on iOS or FCM token on Android, or `"sse-stream"` when using Self-Hosted Stream mode) are sent to the relay server URL configured in your app's Settings.
- **Optional QR pairing**: Camera images stay on your phone. When you approve pairing, the relay shares your device key with the browser that created the code. That browser can page your phone. The temporary pairing expires after three minutes or when collected. Saving a Team policy stores the key separately for future alerts.
- **Direct incident status**: For each free direct page, the relay keeps the incident ID, its status (open or acknowledged) and who acknowledged it, so your monitoring and the test page can see the result. The incident status record excludes the alert title and body.
- **Delivery Receipts**: When a page reaches your phone, the app reports to the relay how it was delivered: the arrival time, whether it rang as an alarm, the sound, the alarm permission state, and the iOS or Android version. This is used only to show you whether the phone rang. Receipts are deleted after 7 days.
- **Direct alert payloads** are kept in local history on your device. You can clear this history in the app.
- **Automatic escalation** stores your preference on the relay. For pending upgrades it temporarily queues alert content or ciphertext and delivery settings until the acknowledgement check (one minute by default, up to 24 hours), device opt-out, or processing after an outage.
- **End-to-End Encryption (Optional)**: When you configure an AES-CBC or AES-GCM key in Settings, payload contents (`ciphertext`) are decrypted strictly on-device; relay servers cannot read encrypted alert bodies.
- **Acknowledgement Webhooks (`ack_url`)**: Only when you tap **Acknowledge** or **Answer** on an alert that includes an `ack_url`, your device sends a POST acknowledgement request to that configured URL and/or your relay server's `/ack/:incident_id` endpoint.

### Optional Captern Team

Team stores policies, responder keys, names and configured webhook URLs. Team history retains incident titles, attempts, acknowledgements, response times and agent reports for 30 days. Alert bodies are removed when escalation ends. If enabled, agent webhooks receive the incident ID, title, body, policy name, timestamps and a reply token scoped to the incident. External services apply their own retention policies.

## 3. Delete Your Data

Free direct paging does not require an account. For optional Team workspaces, use Delete workspace data on the Team dashboard. Stripe billing is managed separately.

For direct paging, follow these steps.

1. Open Captern, open Settings, and copy your device key.
2. Email it to **support@capgo.app** with the subject "Captern data deletion".
3. Within 30 days we delete the device key, the push token, the incident status and the delivery receipts tied to it from the hosted relay at `api.captern.app`, and confirm by email.

Direct delivery receipts are deleted after 7 days even without a request. Alert history stays only on your phone: clear it in the app or uninstall Captern to remove it. If you use your own relay, its data is on your server and you delete it there.

## 4. Self-Hosting

You are free to point the Captern mobile apps at your own Cloudflare Worker or Bun/Docker relay server (`server/` in the open-source repository) so that zero traffic ever touches any shared infrastructure.

## 5. Children's Privacy

Captern is a technical developer and operations tool and is not directed at children under 13.

## 6. Contact

Questions or privacy requests can be sent to **support@capgo.app** or opened at `https://github.com/Cap-go/captern/issues`.
