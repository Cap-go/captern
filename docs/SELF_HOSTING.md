# Self-Hosting & Building Captern

Captern can be self-hosted in under 5 minutes on **Cloudflare Workers**, **Docker Compose**, or **Bun + SQLite**.

---

## 1. Option A: Cloudflare Workers (KV + D1)

```bash
cd server
bun install

# Create KV namespace & D1 database
bunx wrangler kv namespace create RINGOPS_KV
bunx wrangler d1 create ringops-db

# Update server/wrangler.jsonc with your KV id and D1 database_id, then apply schema:
bunx wrangler d1 migrations apply ringops-db --remote

# Configure secrets (never commit .p8 or JSON keys)
bunx wrangler secret put APNS_KEY_ID
bunx wrangler secret put APNS_TEAM_ID
bunx wrangler secret put APNS_P8_KEY < AuthKey_KEYID.p8
bunx wrangler secret put FCM_SERVICE_ACCOUNT_JSON < firebase-service-account.json
# Optional bearer/basic auth token for push routes:
bunx wrangler secret put AUTH_TOKEN

# For email confirmation and password resets, onboard a sender in Cloudflare Email Sending.
# Update the EMAIL sender allowlist in wrangler.jsonc, the sender and reply-to
# in src/email.ts, and the dashboard origins in src/accounts.ts.
# Signup, sign-in and free dashboard access work without email delivery. For a relay-only deployment,
# remove the send_email binding from wrangler.jsonc.
bunx wrangler deploy
```

### Account administration on Workers

Apply the D1 migrations before deploying the Worker. A database operator can assign the site administrator role by adding an existing account's workspace ID to `team_admins`. Confirm the account's identity independently first. Anyone can register an unconfirmed email address. Team subscriptions, old workspace keys and viewer keys never confer site administrator rights.

Open **Admin** in the dashboard to search by email or workspace ID. **Manage** lets you set or extend a Team trial, grant permanent Team access, revoke a grant or sign an account out of all dashboard sessions. The panel shows the last 20 actions for that account. Site administrators are read-only in this panel.

Each workspace has at most one manual grant. Replacing or removing it leaves Stripe billing unchanged. A trial ends at the selected time, and an active paid period continues to grant access independently. A permanent grant has no expiration date.

---

## 2. Option B: Docker Compose / Standalone Bun (SQLite)

```bash
cd server
cp .env.example .env
# Edit .env with APNS_* and/or FCM_* credentials
docker compose up -d --build
```

Or run directly with Bun:
```bash
cd server
bun install
PORT=8080 RINGOPS_DB_PATH=./data/ringops.sqlite bun run dev:bun
```

Verify health:
```bash
curl http://localhost:8080/healthz
curl http://localhost:8080/info
```

---

## 3. Setting Up APNs (iOS) & FCM (Android)

### Apple Push Notification service (APNs)
1. In Apple Developer → **Certificates, Identifiers & Profiles → Keys**, create a key with **Apple Push Notifications service (APNs)**.
2. Set `APNS_KEY_ID`, `APNS_TEAM_ID` (e.g. `UVTJ336J2D`), `APNS_BUNDLE_ID=app.capgo.ringops`, and `APNS_P8_KEY` (contents of `.p8`).
3. Set `APNS_USE_SANDBOX=true` when running debug Xcode builds against APNs sandbox, or `false` for TestFlight / App Store builds.

### Firebase Cloud Messaging (Android)
1. Create a Firebase project with Android package `app.capgo.ringops`.
2. Download `google-services.json` into `android/app/google-services.json` (gitignored) when building your own APK/AAB with FCM.
3. Generate a Firebase Admin SDK Service Account JSON and store it in `FCM_SERVICE_ACCOUNT_JSON`.

### Android builds without Firebase
`android/` builds cleanly without `google-services.json` (`com.google.gms.google-services` is applied conditionally), but such a build cannot receive pages: the Android app only receives pages through FCM. The relay's `/stream/:device_key` SSE endpoint is still available for your own clients.

---

## 4. Building Mobile Apps From Source

### Regenerate Icons & Sound Assets
```bash
bun run scripts/generate-assets.ts
```

### iOS (`Xcode 16+` / `XcodeGen`)
```bash
cd ios && xcodegen generate
DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer xcodebuild \
  -project ios/RingOps.xcodeproj \
  -scheme RingOps \
  -destination 'generic/platform=iOS Simulator' \
  CODE_SIGNING_ALLOWED=NO build
```

### Android (`JDK 17+` / Android SDK 36)
```bash
cd android
./gradlew assembleDebug testDebugUnitTest lintDebug
```
