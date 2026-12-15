import type { DeliveryResult, NormalizedPush, PushEnv } from "./types";

const encoder = new TextEncoder();

export function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === "string" ? encoder.encode(input) : input;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function pemToPkcs8Bytes(pem: string): Uint8Array {
  const normalized = pem
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, "")
    .replace(/-----END [A-Z0-9 ]+-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

interface CachedJwt {
  cacheKey: string;
  token: string;
  issuedAtSec: number;
}

let cachedApnsJwt: CachedJwt | null = null;

export async function signApnsJwt(
  teamId: string,
  keyId: string,
  p8Pem: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<string> {
  const cacheKey = `${teamId}:${keyId}`;
  if (
    cachedApnsJwt &&
    cachedApnsJwt.cacheKey === cacheKey &&
    nowSec - cachedApnsJwt.issuedAtSec < 45 * 60
  ) {
    return cachedApnsJwt.token;
  }

  const header = base64UrlEncode(JSON.stringify({ alg: "ES256", kid: keyId }));
  const claims = base64UrlEncode(JSON.stringify({ iss: teamId, iat: nowSec }));
  const signingInput = `${header}.${claims}`;

  const pkcs8 = pemToPkcs8Bytes(p8Pem);
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pkcs8,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );

  // WebCrypto ECDSA returns IEEE P1363 (r || s, 64 bytes for P-256), which JWS ES256 expects directly.
  const sigBuffer = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    encoder.encode(signingInput),
  );
  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(sigBuffer))}`;
  cachedApnsJwt = { cacheKey, token: jwt, issuedAtSec: nowSec };
  return jwt;
}

export function mapInterruptionLevel(level: NormalizedPush["level"]): string {
  switch (level) {
    case "critical":
      return "critical";
    case "timeSensitive":
      return "time-sensitive";
    case "passive":
      return "passive";
    default:
      return "active";
  }
}

export function buildApnsPayload(push: NormalizedPush): Record<string, unknown> {
  if (push.delete) {
    return {
      aps: {
        "content-available": 1,
      },
      id: push.id,
      incident_id: push.incident_id,
      delete: "1",
    };
  }

  const cafName = push.sound.endsWith(".caf") ? push.sound : `${push.sound}.caf`;
  const isCritical = push.level === "critical" || push.mode === "alarm" || push.mode === "call";

  const alert: Record<string, string> = {
    title: push.title,
    body: push.body,
  };
  if (push.subtitle) {
    alert.subtitle = push.subtitle;
  }

  const aps: Record<string, unknown> = {
    alert,
    "mutable-content": 1,
    "interruption-level": mapInterruptionLevel(push.level),
    sound: isCritical
      ? {
          critical: 1,
          name: cafName,
          volume: push.volume,
        }
      : cafName,
  };

  // Alarm and call pages also wake the app in the background, so it can start a system
  // alarm (AlarmKit) itself if the notification service extension could not.
  if (push.mode === "alarm" || push.mode === "call") {
    aps["content-available"] = 1;
  }

  if (push.badge !== undefined) {
    aps.badge = push.badge;
  }
  if (push.group) {
    aps["thread-id"] = push.group;
  }

  const payload: Record<string, unknown> = {
    aps,
    id: push.id,
    incident_id: push.incident_id,
    mode: push.mode,
    level: push.level,
    volume: String(Math.round(push.volume * 10)),
    sound: push.sound,
    repeat: String(push.repeat),
    snooze: String(push.snooze),
    isArchive: push.isArchive ? "1" : "0",
    timestamp: String(push.timestamp),
  };

  if (push.call) payload.call = "1";
  if (push.caller) payload.caller = push.caller;
  if (push.ack_url) payload.ack_url = push.ack_url;
  if (push.tts) payload.tts = push.tts;
  if (push.group) payload.group = push.group;
  if (push.icon) payload.icon = push.icon;
  if (push.image) payload.image = push.image;
  if (push.url) payload.url = push.url;
  if (push.copy) payload.copy = push.copy;
  if (push.autoCopy) payload.autoCopy = "1";
  if (push.action) payload.action = push.action;
  if (push.ciphertext) payload.ciphertext = push.ciphertext;
  if (push.iv) payload.iv = push.iv;

  return payload;
}

export function buildApnsHeaders(
  push: NormalizedPush,
  jwt: string,
  bundleId: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    authorization: `bearer ${jwt}`,
    "apns-topic": bundleId,
    "apns-push-type": push.delete ? "background" : "alert",
    "apns-priority": push.delete ? "5" : "10",
    "apns-collapse-id": push.incident_id.slice(0, 64),
    "content-type": "application/json",
  };

  if (push.ttl) {
    headers["apns-expiration"] = String(Math.floor(Date.now() / 1000) + push.ttl);
  }
  return headers;
}

export async function sendApnsPush(
  deviceKey: string,
  deviceToken: string,
  push: NormalizedPush,
  env: PushEnv,
  fetchFn: typeof fetch = fetch,
): Promise<DeliveryResult> {
  if (!env.APNS_KEY_ID || !env.APNS_TEAM_ID || !env.APNS_P8_KEY) {
    return {
      device_key: deviceKey,
      channel: "apns",
      ok: false,
      error: "APNs credentials (APNS_KEY_ID, APNS_TEAM_ID, APNS_P8_KEY) not configured",
    };
  }

  const bundleId = env.APNS_BUNDLE_ID || "app.capgo.ringops";
  const useSandbox = env.APNS_USE_SANDBOX === "true" || env.APNS_USE_SANDBOX === "1";
  const host = useSandbox ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";

  try {
    const jwt = await signApnsJwt(env.APNS_TEAM_ID, env.APNS_KEY_ID, env.APNS_P8_KEY);
    const body = JSON.stringify(buildApnsPayload(push));
    const headers = buildApnsHeaders(push, jwt, bundleId);
    const resp = await fetchFn(`${host}/3/device/${encodeURIComponent(deviceToken)}`, {
      method: "POST",
      headers,
      body,
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => "");
      return {
        device_key: deviceKey,
        channel: "apns",
        ok: false,
        status: resp.status,
        error: errText || `APNs HTTP ${resp.status}`,
      };
    }
    return {
      device_key: deviceKey,
      channel: "apns",
      ok: true,
      status: resp.status,
    };
  } catch (err) {
    return {
      device_key: deviceKey,
      channel: "apns",
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function clearApnsJwtCache(): void {
  cachedApnsJwt = null;
}
