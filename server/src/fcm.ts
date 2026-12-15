import { base64UrlEncode, pemToPkcs8Bytes } from "./apns";
import type { DeliveryResult, NormalizedPush, PushEnv } from "./types";

const encoder = new TextEncoder();

export interface FcmCredentials {
  project_id: string;
  client_email: string;
  private_key: string;
}

export function resolveFcmCredentials(env: PushEnv): FcmCredentials | null {
  if (env.FCM_SERVICE_ACCOUNT_JSON) {
    try {
      const parsed = JSON.parse(env.FCM_SERVICE_ACCOUNT_JSON) as Partial<FcmCredentials>;
      if (parsed.project_id && parsed.client_email && parsed.private_key) {
        return {
          project_id: parsed.project_id,
          client_email: parsed.client_email,
          private_key: parsed.private_key,
        };
      }
    } catch {
      return null;
    }
  }
  if (env.FCM_PROJECT_ID && env.FCM_CLIENT_EMAIL && env.FCM_PRIVATE_KEY) {
    return {
      project_id: env.FCM_PROJECT_ID,
      client_email: env.FCM_CLIENT_EMAIL,
      private_key: env.FCM_PRIVATE_KEY,
    };
  }
  return null;
}

export async function signFcmAssertion(
  clientEmail: string,
  privateKeyPem: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<string> {
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64UrlEncode(
    JSON.stringify({
      iss: clientEmail,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const signingInput = `${header}.${claims}`;

  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToPkcs8Bytes(privateKeyPem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    encoder.encode(signingInput),
  );
  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}

interface CachedAccessToken {
  clientEmail: string;
  accessToken: string;
  expiresAtSec: number;
}

let cachedToken: CachedAccessToken | null = null;

async function fetchGoogleAccessToken(
  creds: FcmCredentials,
  fetchFn: typeof fetch,
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    cachedToken &&
    cachedToken.clientEmail === creds.client_email &&
    cachedToken.expiresAtSec - 60 > nowSec
  ) {
    return cachedToken.accessToken;
  }

  const assertion = await signFcmAssertion(creds.client_email, creds.private_key, nowSec);
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion,
  });

  const resp = await fetchFn("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`Google OAuth2 failed (${resp.status}): ${errText}`);
  }
  const json = (await resp.json()) as { access_token: string; expires_in?: number };
  cachedToken = {
    clientEmail: creds.client_email,
    accessToken: json.access_token,
    expiresAtSec: nowSec + (json.expires_in ?? 3600),
  };
  return json.access_token;
}

/**
 * Builds a data-only FCM HTTP v1 payload so RingOpsMessagingService.onMessageReceived
 * always executes in background/doze and controls alarm/call/DND behavior directly.
 */
export function buildFcmPayload(
  push: NormalizedPush,
  deviceToken: string,
): Record<string, unknown> {
  const data: Record<string, string> = {
    id: push.id,
    incident_id: push.incident_id,
    title: push.title,
    body: push.body,
    mode: push.mode,
    level: push.level,
    volume: String(Math.round(push.volume * 10)),
    sound: push.sound,
    call: push.call ? "1" : "0",
    repeat: String(push.repeat),
    snooze: String(push.snooze),
    isArchive: push.isArchive ? "1" : "0",
    autoCopy: push.autoCopy ? "1" : "0",
    delete: push.delete ? "1" : "0",
    timestamp: String(push.timestamp),
  };

  if (push.subtitle) data.subtitle = push.subtitle;
  if (push.caller) data.caller = push.caller;
  if (push.ack_url) data.ack_url = push.ack_url;
  if (push.tts) data.tts = push.tts;
  if (push.group) data.group = push.group;
  if (push.icon) data.icon = push.icon;
  if (push.image) data.image = push.image;
  if (push.url) data.url = push.url;
  if (push.copy) data.copy = push.copy;
  if (push.action) data.action = push.action;
  if (push.badge !== undefined) data.badge = String(push.badge);
  if (push.ciphertext) data.ciphertext = push.ciphertext;
  if (push.iv) data.iv = push.iv;

  const android: Record<string, unknown> = {
    priority: "HIGH",
  };
  if (push.ttl) {
    android.ttl = `${push.ttl}s`;
  }

  return {
    message: {
      token: deviceToken,
      android,
      data,
    },
  };
}

export async function sendFcmPush(
  deviceKey: string,
  deviceToken: string,
  push: NormalizedPush,
  env: PushEnv,
  fetchFn: typeof fetch = fetch,
): Promise<DeliveryResult> {
  const creds = resolveFcmCredentials(env);
  if (!creds) {
    return {
      device_key: deviceKey,
      channel: "fcm",
      ok: false,
      error: "FCM service account credentials not configured",
    };
  }

  try {
    const accessToken = await fetchGoogleAccessToken(creds, fetchFn);
    const resp = await fetchFn(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(creds.project_id)}/messages:send`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${accessToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(buildFcmPayload(push, deviceToken)),
      },
    );
    if (!resp.ok) {
      const errText = await resp.text().catch(() => "");
      return {
        device_key: deviceKey,
        channel: "fcm",
        ok: false,
        status: resp.status,
        error: errText || `FCM HTTP ${resp.status}`,
      };
    }
    return {
      device_key: deviceKey,
      channel: "fcm",
      ok: true,
      status: resp.status,
    };
  } catch (err) {
    return {
      device_key: deviceKey,
      channel: "fcm",
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function clearFcmTokenCache(): void {
  cachedToken = null;
}
