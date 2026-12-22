# Captern Push API Reference

Use `https://api.captern.app` for all new integrations. Older relay URLs still accept the same device keys and requests without redirects. If your existing passkey predates the rename, use [the original sign-in](https://captern.app/login/legacy) to link your email.

Captern implements **100% Bark API v1 & v2 compatibility** alongside **Captern On-Call Extensions** for alarms, incoming-call escalation, incident deduplication, acknowledgement webhooks, text-to-speech readout, and self-hosted SSE streaming.

---

## 1. Bark v1 HTTP GET / POST Endpoints

Any path matching `1..4` segments dispatches a push to `device_key`:

- `GET/POST /:device_key`
- `GET/POST /:device_key/:body`
- `GET/POST /:device_key/:title/:body`
- `GET/POST /:device_key/:title/:subtitle/:body`

Query parameters, `application/x-www-form-urlencoded` fields, and JSON body fields are merged cleanly (path segments override body/query for `device_key`, `title`, `subtitle`, `body`).

```bash
curl "https://relay.example.com/<device_key>/DB%20Down/Primary%20Postgres%20unreachable?mode=alarm&level=critical&sound=siren&volume=10"
```

---

## 2. Bark v2 JSON Endpoint (`POST /push`)

Supports single `device_key` or batch `device_keys` (array of strings or comma-separated string).

```bash
curl -X POST "https://relay.example.com/push" \
  -H "Content-Type: application/json" \
  -d '{
    "device_keys": ["ios_key_1", "android_key_2"],
    "title": "SEV-1: Payment API Down",
    "subtitle": "eu-west-1",
    "body": "HTTP 503 error rate 48% for >90s",
    "mode": "call",
    "caller": "PagerDuty Primary",
    "call": "1",
    "level": "critical",
    "sound": "ringtone_classic",
    "volume": "10",
    "repeat": "60",
    "snooze": "300",
    "incident_id": "inc_2026_091",
    "ack_url": "https://oncall.example.com/webhooks/ack/inc_2026_091",
    "tts": "1"
  }'
```

---

## 3. Payload Parameters

### Automatic escalation

Direct Bark URLs and `POST /push` start with a notification by default. If the relay has no acknowledgement after 60 seconds, it sends one alarm for the same incident. The clock starts at the relay. Viewing or dismissing a notification and sending a delivery receipt do not acknowledge it. Tap **Acknowledge** or send `POST /ack/:incident_id` before the deadline. An acknowledgement covers the entire batch. Use a fresh incident ID per outage or omit it. Repeating the same ID while pending keeps the original timer and payload.

- `auto_upgrade=false` disables the follow-up for this request. On supported phones, turning off **Settings → Escalate unanswered notifications** sends `auto_upgrade: false` on registration, cancels pending upgrades for the device and overrides even explicit opt-ins. The change takes effect when registration succeeds.
- `upgrade_after` is an integer in seconds from 1 to 86400 (default 60). `upgrade_to` accepts `alarm` (default) or `call` (call-style push). Both work in query strings or JSON.
- Immediate alarms, calls, passive alerts, tests and Team policies have no extra step. Monitoring webhooks require explicit opt-in for firing notifications. A separate recovery is not an acknowledgement.
- Each successful direct delivery result includes `upgrade_scheduled`. The relay checks incident status at the deadline. A TTL shorter than or equal to the delay prevents scheduling. A follow-up expires at the original TTL or one minute past the deadline, whichever comes first. Phone permissions and source mutes still apply. For encrypted messages leave mode and level outside the ciphertext.

```bash
curl 'https://api.captern.app/<device_key>/DB%20down?upgrade_after=120&upgrade_to=call'
curl 'https://api.captern.app/<device_key>/Deploy%20finished?auto_upgrade=false'
```

### Bark Standard Fields
| Field | Type | Description |
| --- | --- | --- |
| `device_key` | string | Target device key |
| `device_keys` | string[] \| string | Batch target device keys |
| `title` | string | Alert headline |
| `subtitle` | string | Secondary subtitle |
| `body` | string | Alert body text |
| `level` | string | `critical`, `timeSensitive`, `active`, `passive` |
| `volume` | string \| number | `0`..`10` (scaled to `0.0`..`1.0`) |
| `badge` | number | App icon badge count (iOS) |
| `call` | `"1"` | Requests 30s repeating ringtone + call mode |
| `sound` | string | `siren`, `alarm_urgent`, `ringtone_classic`, `ringtone_modern`, `pager_beep`, `chime` |
| `group` | string | Notification thread/group identifier |
| `url` | string | Deep link or runbook URL |
| `copy`, `autoCopy` | string, `"1"` | Clipboard value & auto-copy flag |
| `isArchive` | `"1"` \| `"0"` | Archive locally (default `"1"`) |
| `ttl` | number | APNs/FCM time-to-live in seconds |
| `ciphertext`, `iv` | string | Base64 encrypted JSON payload (AES-CBC or AES-GCM) |
| `id`, `delete` | string, `"1"` | Target alert ID; `delete="1"` retracts delivered alerts |

### Captern On-Call Extensions
| Field | Type | Description |
| --- | --- | --- |
| `mode` | string | `notification` \| `alarm` \| `call` |
| `caller` | string | Caller/service display label in `call` mode |
| `repeat` | number | Ring duration in seconds (default `60` for alarm/call) |
| `snooze` | number | Snooze interval in seconds (default `300`) |
| `incident_id` | string | Unique incident ID for deduplication & `/ack/:incident_id` |
| `ack_url` | string | HTTP `POST` webhook invoked when the responder taps Acknowledge/Answer |
| `tts` | `"1"` \| string | Speaks incident title/body (or custom text) via device TTS on answer |

### Mode Inference Order
When `mode` is omitted:
1. `call == "1"` → `call`
2. `level == "critical"` → `alarm`
3. Otherwise → `notification`

---

## Mute one infrastructure

Give each environment a stable, case-sensitive `group`, for example `"group": "staging"` in a push or `/hook/<device_key>/openstatus?group=staging` for OpenStatus. Use a separate URL with `?group=production` for production. Webhooks otherwise share a group per platform. Direct pushes fall back to `caller` when no group is supplied. Call mode defaults the caller to the title.

Open an incident and choose **Mute this source** for 1, 8 or 24 hours. Use **Settings → Mute alerts** to mute everything or unmute early. Muting applies to new pages on this phone, including critical alarms, and leaves them in Incidents. It does not acknowledge a page, invoke the callback or stop escalation.

## Optional acknowledgement callback

Add `ack_url` to a push to update a dashboard when someone taps **Acknowledge** or **Answer**. Delivery, opening the page and snoozing leave it open. Omit the field to skip the per-incident callback.

```bash
curl -X POST https://api.captern.app/push \
  -H 'Content-Type: application/json' \
  -d '{
    "device_key": "<device_key>",
    "title": "Database unavailable",
    "body": "Primary failed its health check",
    "mode": "alarm",
    "ack_url": "https://dashboard.example.com/hooks/captern/<random-token>"
  }'
```

Replace the placeholders with your device key and a random token checked by your receiver. Use a public HTTPS domain on port 443. Save the returned `data.incident_id` against your dashboard record. If supplying your own ID, use a fresh, unpredictable UUID per incident. The first push sets the destination for that ID. Keep the ID private because anyone with it can acknowledge the incident.

The relay keeps the URL off the phone. When the phone reports an acknowledgement, the relay sends an HTTP POST with `Content-Type: application/json` to the stored URL.

```json
{
  "event": "incident.acknowledged",
  "incident_id": "9545a751-e696-4f34-8397-e15b34e9d55f",
  "status": "acknowledged",
  "acked_at": 1797609600000
}
```

Match the incident ID and record the first acknowledgement. The timestamp is Unix time in milliseconds. Ignore duplicates and respond with 2xx within six seconds. Callback delivery is best effort, with no redirects or automatic retries. If delivery fails, the acknowledgement remains recorded. Check `data.status` for `open` or `acknowledged` using your incident ID.

```bash
curl https://api.captern.app/ack/9545a751-e696-4f34-8397-e15b34e9d55f
```

---

## 3a. Monitoring platform webhooks (`POST /hook/:device_key/:platform`)

Takes a monitoring tool's own webhook payload, so the tool needs only a URL. Setup steps for each tool: <https://captern.app/docs/integrations>.

| `platform` | Source | Pages on | Resolves on | Incident ID |
| --- | --- | --- | --- | --- |
| `openstatus` | OpenStatus webhook notification channel | `error` (and `degraded`, as a notification by default) | `recovered` | `openstatus-<monitor.id>-<status>-<cronTimestamp>` |
| `grafana` | Grafana Alerting webhook contact point | any firing alert in the group | group `status: resolved` | hash of `groupKey` + firing fingerprints |
| `alertmanager` (alias `prometheus`) | Alertmanager `webhook_configs` | any firing alert in the group | group `status: resolved` | hash of `groupKey` + firing fingerprints |
| `uptime-kuma` (alias `kuma`) | Uptime Kuma webhook, `application/json` body | `heartbeat.status` 0 (DOWN) | `heartbeat.status` 1 (UP) | `kuma-<monitor.id>-<heartbeat.time>` |
| `datadog` | Datadog Webhooks integration | Triggered, Re-Triggered, No Data, Renotify (Warn as a notification) | Recovered | `datadog-<$ALERT_CYCLE_KEY>` |

Recommended Datadog custom payload:

```json
{"transition":"$ALERT_TRANSITION","title":"$EVENT_TITLE","body":"$TEXT_ONLY_MSG","cycle_key":"$ALERT_CYCLE_KEY","alert_id":"$ALERT_ID","priority":"$ALERT_PRIORITY","link":"$LINK"}
```

Behaviour:

- Firing events ring with `mode` (default `alarm`). Alertmanager and Grafana alerts can set the mode per alert with the label `ringops_mode`. The strongest mode in a group rings.
- Recovery events send a separate plain notification titled `Resolved: <name>`, with its own ID, so a page that is still ringing keeps ringing until it is acknowledged. `?resolved=ignore` drops recovery events.
- A repeat of an incident that was already acknowledged (an Alertmanager `repeat_interval` resend, a retried delivery) returns `200` with `message: "already acknowledged"` and does not ring.
- Ignored events (Uptime Kuma pending or maintenance, payloads without firing alerts) return `200` with `message: "ignored"`.
- Query options: `mode`, `resolved`, `degraded` (OpenStatus), `warn` (Datadog), and `sound`, `volume`, `level`, `repeat`, `snooze`, `caller`, `ack_url`, `tts`, `icon`, `group`, which are passed on to pages.
- Several devices: comma-separate the keys in the path (`/hook/key1,key2/openstatus`).
- With `AUTH_TOKEN` set, send `Authorization: Bearer <token>`, or add `?token=<token>` for tools that cannot set headers.

---

## 4. Device, Stream, Diagnostics & Ack Endpoints

- `POST /register` / `GET /register` — Register or update a device (`device_key`/`key`, `device_token`/`devicetoken`, `device_type`: `ios` \| `android`).
- `GET /register/:device_key` — Check whether a device key is registered.
- `GET /stream/:device_key` — Server-Sent Events (`text/event-stream`) stream emitting `event: connected` and `event: push` for self-hosted/de-Googled Android clients.
- `POST /ack/:incident_id` — Marks an incident acknowledged and triggers `ACK_WEBHOOK_URL` plus any stored `ack_url`.
- `GET /ack/:incident_id` — Fetch current incident acknowledgement state.
- `GET /ping` — `{ "code": 200, "message": "pong", "timestamp": ... }`
- `GET /healthz` — `200 OK` (`ok`)
- `GET /info` — Server version, device count, SSE client count (null on the distributed relay), and capabilities (including `webhook_platforms`).

---

## 4a. Ring test (`/test/:device_key`)

Sends a fixed test page to one registered device after a short delay, so you can lock the phone or close the app first. The Captern app links here during setup.

| Method | Path | Result |
| --- | --- | --- |
| `GET` | `/test/:device_key?mode=alarm\|call\|notification&delay=20` | HTML page with a countdown. Schedules the test when opened. Prefetch requests (`Sec-Purpose: prefetch`) schedule nothing. |
| `POST` | `/test/:device_key` with JSON `{"mode":"alarm","delay":20}` | `{"data": {"id": "test-…", "status": "scheduled", "fire_at": …, "status_url": …}}` |
| `GET` | `/test/:device_key/:run_id` | `{"data": {"status": "scheduled\|sent\|failed", "error": …, "acknowledged": true\|false, "rang_as_alarm": true\|false, "receipts": […]}}` |

`delay` is clamped to 5 to 300 seconds (default 20). The test uses `incident_id` = run id, so acknowledging it in the app (`POST /ack/:incident_id`) flips `acknowledged` to `true`. On Cloudflare Workers each run lives in a Durable Object (`RingOpsTestRun`) that fires a storage alarm; the Bun server uses an in-process timer.

## 4b. Delivery receipts (`POST /receipt/:incident_id`)

After handling an `alarm` or `call` page, the iOS app reports how it reached the person, so the test page can tell "rang as a system alarm" from "notification only".

```json
{"device_key": "…", "source": "extension|app", "mode": "alarm", "alarm": "scheduled|already_scheduled|failed: …|unavailable", "alarm_auth_here": "authorized", "alarm_auth_app": "authorized", "sound": "siren", "interruption": "1", "os": "Version 26.2"}
```

The `device_key` must match the device the incident was sent to, otherwise the server answers `404`. The server keeps one receipt per `source`, for 7 days (KV on Workers, SQLite on Bun). Receipts are returned without `device_key`.

Alarm and call pages carry `content-available: 1` in addition to the alert, so iOS also wakes the app in the background. The app then starts the AlarmKit alarm itself if the notification service extension could not. iOS does not wake an app the person force-quit from the app switcher.

## 5. End-to-End Encrypted Payloads (`ciphertext` + `iv`)

Clients decrypt `ciphertext` locally using the configured `AES-CBC` or `AES-GCM` key (raw 16/24/32-byte key, or SHA-256 of passphrase):

```bash
# Example AES-128-CBC encryption using OpenSSL
KEY_HEX=$(printf '0123456789abcdef' | xxd -p -c 256)
IV_STR="1234567890123456"
IV_HEX=$(printf '%s' "$IV_STR" | xxd -p -c 256)
CIPHER=$(printf '{"title":"DB Encrypted Alert","body":"Secret payload","mode":"alarm"}' \
  | openssl enc -aes-128-cbc -K "$KEY_HEX" -iv "$IV_HEX" -base64 -A)

curl -X POST "https://relay.example.com/push" \
  -H "Content-Type: application/json" \
  -d "{\"device_key\":\"<device_key>\",\"ciphertext\":\"$CIPHER\",\"iv\":\"$IV_STR\"}"
```

## Captern Team (hosted beta)

Direct device endpoints remain free. A [Team workspace](https://captern.app/dashboard) costs $9/month or $90/year for up to 10 phones and three policies. Choose **Create an account** and set a password to open your dashboard immediately. You can connect a phone, set up direct alerts and sign in again without confirming your email. Verify your address in **Settings & billing** or when you start paid checkout. If you have a verified account without a password, choose **Forgot password?** to set one.

To keep an existing workspace, open **Existing workspace or viewer key** and use your existing passkey or original admin key before setting your password. Open the confirmation link in the same browser if you used a passkey. Linking an admin key retires it. Confirmation and password reset links expire after one hour. Sign in with your password when finished.

When Team is active, add the device keys from Integrate, save a policy, and use **Send test**. This sends real pages. For shared history, create a viewer key and share it with teammates through your password manager. Viewer keys cannot edit routing or access account administration.

**Settings & billing** shows your trial end date, permanent Team access or paid period. A trial does not start a subscription. When a trial ends, you return to Free unless another source of Team access is active. Direct device endpoints keep working.

For OpenStatus, select OpenStatus under Connect your monitor and paste the policy URL into the Webhook notification channel. The path is still `/hook/<key>/openstatus`. Replace the device key with the policy key once. Changing steps does not change the URL. Rotating the policy URL revokes the old one. Don't put an admin or viewer key in monitoring.

For scripts, use a unique incident ID per outage and reuse it for retries and resolution.

```sh
curl https://api.captern.app/push -H 'Content-Type: application/json' \
  -d '{"device_key":"<policy-key>","incident_id":"db-482","title":"Database down"}'

curl https://api.captern.app/push -H 'Content-Type: application/json' \
  -d '{"device_key":"<policy-key>","incident_id":"db-482","status":"resolved"}'
```

Team endpoints queue work asynchronously. A 200 response means accepted, duplicate or ignored. A 402 means Team access is inactive. Team uses the title and body, and the saved policy selects the recipients and modes. The first step runs immediately. Up to nine more steps can wait 15–3600 seconds each after the previous attempt. Provider failure advances immediately. Each step targets one phone. Optional weekly rotation shifts each assignment forward one phone every Monday at 00:00 UTC. In-progress incidents keep their original assignments.

An acknowledgement from a paged device, a manual cancellation or a matching recovery stops future steps. A delivery receipt alone does not. Already delivered alarms need to be dismissed. OpenStatus degraded events send one notification. Use stable monitor IDs, group keys or Datadog cycle keys to match recoveries. Validate the integration before relying on it. History displays the latest 100 incidents within 30 days. Slack receives best-effort attempt and acknowledgement notifications. Call-style alerts use push, not telephone calls.

### Optional agent tasks

Configure an [agent webhook](https://captern.app/docs/agents) per Team policy. The response target is 15–86,400 seconds from creation (default 300). It flags overdue incidents independently of the delays between steps. A new firing incident sends one HTTPS JSON POST alongside the first human page. The receiver has six seconds to accept the task. Use the incident ID as the idempotency key. A failed request does not retry or delay phone escalation.

The receiver can POST to `https://api.captern.app/team/agent` using `Authorization: Bearer <callback.token>` and JSON such as `{"status":"working","summary":"Checking the deployment"}`. Use a summary of 1–500 characters. Send up to ten progress updates and a final `fixed` or `failed` report. The token expires after 24 hours. Never share it in incident text. A reported fix only stops pending pages if the administrator explicitly enabled that setting. An app acknowledgement remains attributed to the human responder.
