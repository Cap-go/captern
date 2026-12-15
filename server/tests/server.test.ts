import { afterEach, describe, expect, test } from "bun:test";
import {
  buildApnsHeaders,
  buildApnsPayload,
  clearApnsJwtCache,
  signApnsJwt,
} from "../src/apns";
import {
  buildFcmPayload,
  clearFcmTokenCache,
  signFcmAssertion,
} from "../src/fcm";
import {
  inferMode,
  normalizePushPayload,
  normalizeVolume,
  parseDeviceKeys,
  parseV1Path,
} from "../src/normalize";
import { createAppHandler } from "../src/router";
import { MemoryStore } from "../src/store/memory";
import { SqliteStore } from "../src/store/sqlite";
import { StreamHub } from "../src/stream";
import type { PushEnv } from "../src/types";

function arrayBufferToPem(buf: ArrayBuffer, label: string): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  const b64 = btoa(bin).match(/.{1,64}/g)?.join("\n") ?? "";
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----`;
}

function base64UrlToUint8Array(input: string): Uint8Array {
  const pad = input.length % 4 === 0 ? "" : "=".repeat(4 - (input.length % 4));
  const b64 = input.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

afterEach(() => {
  clearApnsJwtCache();
  clearFcmTokenCache();
});

describe("Normalization & Bark v1/v2 Parsing", () => {
  test("infers mode accurately from mode, call, and level", () => {
    expect(inferMode(undefined, undefined, undefined)).toBe("notification");
    expect(inferMode(undefined, "1", undefined)).toBe("call");
    expect(inferMode(undefined, undefined, "critical")).toBe("alarm");
    expect(inferMode("alarm", "1", "active")).toBe("alarm");
    expect(inferMode("notification", "1", "critical")).toBe("notification");
  });

  test("normalizes Bark 0..10 volume cleanly", () => {
    expect(normalizeVolume(undefined)).toBe(1.0);
    expect(normalizeVolume("0")).toBe(0.0);
    expect(normalizeVolume("5")).toBe(0.5);
    expect(normalizeVolume("10")).toBe(1.0);
    expect(normalizeVolume("15")).toBe(1.0);
    expect(normalizeVolume("0.65")).toBe(0.65);
  });

  test("parses Bark v1 path forms (1..4 segments)", () => {
    expect(parseV1Path("/key123")).toEqual({ device_key: "key123" });
    expect(parseV1Path("/key123/Server%20Down")).toEqual({
      device_key: "key123",
      body: "Server Down",
    });
    expect(parseV1Path("/key123/Alert%20Title/Body+Text")).toEqual({
      device_key: "key123",
      title: "Alert Title",
      body: "Body Text",
    });
    expect(parseV1Path("/key123/Title/Sub/Body")).toEqual({
      device_key: "key123",
      title: "Title",
      subtitle: "Sub",
      body: "Body",
    });
    expect(parseV1Path("/a/b/c/d/e")).toBeNull();
  });

  test("deduplicates single and batch device_keys", () => {
    expect(parseDeviceKeys("k1", ["k2", "k1, k3"])).toEqual(["k1", "k2", "k3"]);
  });

  test("normalizes RingOps extensions with defaults", () => {
    const push = normalizePushPayload({
      device_key: "dk1",
      title: "Postgres Primary Down",
      body: "Connection refused on 5432",
      call: "1",
      ack_url: "https://oncall.example.com/ack/1",
      tts: "1",
    });
    expect(push.mode).toBe("call");
    expect(push.level).toBe("critical");
    expect(push.caller).toBe("Postgres Primary Down");
    expect(push.sound).toBe("ringtone_classic");
    expect(push.snooze).toBe(300);
    expect(push.repeat).toBe(60);
    expect(push.tts).toBe("1");
  });
});

describe("APNs & FCM WebCrypto Signing + Payloads", () => {
  test("signs valid verifiable ES256 APNs JWT from PKCS8 PEM", async () => {
    const kp = (await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const pkcs8 = (await crypto.subtle.exportKey("pkcs8", kp.privateKey)) as ArrayBuffer;
    const pem = arrayBufferToPem(pkcs8, "PRIVATE KEY");

    const jwt = await signApnsJwt("UVTJ336J2D", "KEYID12345", pem, 1_700_000_000);
    const [h, p, s] = jwt.split(".");
    expect(h).toBeTruthy();
    expect(p).toBeTruthy();
    expect(s).toBeTruthy();

    const headerJson = JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(h)));
    const payloadJson = JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(p)));
    expect(headerJson).toEqual({ alg: "ES256", kid: "KEYID12345" });
    expect(payloadJson).toEqual({ iss: "UVTJ336J2D", iat: 1_700_000_000 });

    const verified = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      kp.publicKey,
      base64UrlToUint8Array(s),
      new TextEncoder().encode(`${h}.${p}`),
    );
    expect(verified).toBe(true);
  });

  test("builds critical APNs payload & headers and silent delete payload", () => {
    const alarmPush = normalizePushPayload({
      device_key: "ios1",
      title: "SEV-1 API Down",
      subtitle: "us-east-1",
      body: "503 rate > 40%",
      mode: "alarm",
      level: "critical",
      volume: "8",
      sound: "siren",
      incident_id: "inc-42",
      ack_url: "https://ops.example.com/ack/inc-42",
      ttl: "120",
    });

    const payload = buildApnsPayload(alarmPush);
    const aps = payload.aps as Record<string, unknown>;
    expect(aps["mutable-content"]).toBe(1);
    expect(aps["interruption-level"]).toBe("critical");
    expect(aps.sound).toEqual({ critical: 1, name: "siren.caf", volume: 0.8 });
    expect(payload.incident_id).toBe("inc-42");
    expect(payload.mode).toBe("alarm");

    const headers = buildApnsHeaders(alarmPush, "jwt-token", "app.capgo.ringops");
    expect(headers["apns-topic"]).toBe("app.capgo.ringops");
    expect(headers["apns-push-type"]).toBe("alert");
    expect(headers["apns-priority"]).toBe("10");
    expect(headers["apns-expiration"]).toBeTruthy();

    const deletePush = normalizePushPayload({
      device_key: "ios1",
      incident_id: "inc-42",
      delete: "1",
    });
    const delPayload = buildApnsPayload(deletePush);
    expect(delPayload.aps).toEqual({ "content-available": 1 });
    expect(delPayload.delete).toBe("1");
    expect(buildApnsHeaders(deletePush, "jwt", "app.capgo.ringops")["apns-push-type"]).toBe(
      "background",
    );
  });

  test("signs valid RS256 Google OAuth2 assertion and builds data-only FCM payload", async () => {
    const kp = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const pkcs8 = (await crypto.subtle.exportKey("pkcs8", kp.privateKey)) as ArrayBuffer;
    const pem = arrayBufferToPem(pkcs8, "PRIVATE KEY");

    const assertion = await signFcmAssertion(
      "ringops@example.iam.gserviceaccount.com",
      pem,
      1_700_000_000,
    );
    const [h, p, s] = assertion.split(".");
    const verified = await crypto.subtle.verify(
      { name: "RSASSA-PKCS1-v1_5" },
      kp.publicKey,
      base64UrlToUint8Array(s),
      new TextEncoder().encode(`${h}.${p}`),
    );
    expect(verified).toBe(true);

    const callPush = normalizePushPayload({
      device_key: "and1",
      title: "Redis OOM",
      body: "Memory usage 99%",
      mode: "call",
      caller: "Alertmanager",
      incident_id: "inc-99",
      tts: "1",
    });
    const fcmBody = buildFcmPayload(callPush, "fcm-token-abc") as {
      message: { token: string; android: { priority: string }; data: Record<string, string> };
    };
    expect(fcmBody.message.token).toBe("fcm-token-abc");
    expect(fcmBody.message.android.priority).toBe("HIGH");
    expect(fcmBody.message.data.mode).toBe("call");
    expect(fcmBody.message.data.caller).toBe("Alertmanager");
    expect(fcmBody.message.data.tts).toBe("1");
  });
});

describe("HTTP Router, Registration, Ack, Batch Push & SSE", () => {
  async function createTestServer() {
    const store = new MemoryStore();
    const streamHub = new StreamHub();
    const fetchedCalls: Array<{ url: string; init?: RequestInit }> = [];

    const ecKp = (await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const ecPem = arrayBufferToPem(
      (await crypto.subtle.exportKey("pkcs8", ecKp.privateKey)) as ArrayBuffer,
      "PRIVATE KEY",
    );

    const rsaKp = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const rsaPem = arrayBufferToPem(
      (await crypto.subtle.exportKey("pkcs8", rsaKp.privateKey)) as ArrayBuffer,
      "PRIVATE KEY",
    );

    const env: PushEnv = {
      SERVER_VERSION: "1.0.0-test",
      APNS_KEY_ID: "TESTKEY123",
      APNS_TEAM_ID: "UVTJ336J2D",
      APNS_BUNDLE_ID: "app.capgo.ringops",
      APNS_P8_KEY: ecPem,
      FCM_PROJECT_ID: "ringops-test",
      FCM_CLIENT_EMAIL: "test@ringops.iam.gserviceaccount.com",
      FCM_PRIVATE_KEY: rsaPem,
      ACK_WEBHOOK_URL: "https://hooks.example.com/global-ack",
    };

    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const urlStr = typeof input === "string" ? input : input.toString();
      fetchedCalls.push({ url: urlStr, init });
      if (urlStr === "https://oauth2.googleapis.com/token") {
        return new Response(JSON.stringify({ access_token: "ya29.test", expires_in: 3600 }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({ name: "projects/ringops-test/messages/1" }), {
        status: 200,
      });
    }) as typeof fetch;

    const handler = createAppHandler({ store, env, streamHub, fetchFn: mockFetch });
    return { handler, store, streamHub, fetchedCalls };
  }

  test("handles /ping, /healthz, and /info", async () => {
    const { handler } = await createTestServer();

    const health = await handler(new Request("http://localhost/healthz"));
    expect(health.status).toBe(200);
    expect(await health.text()).toBe("ok");

    const ping = await handler(new Request("http://localhost/ping"));
    expect(ping.status).toBe(200);
    const pingJson = (await ping.json()) as { code: number; message: string };
    expect(pingJson.code).toBe(200);
    expect(pingJson.message).toBe("pong");

    const info = await handler(new Request("http://localhost/info"));
    expect(info.status).toBe(200);
    const infoJson = (await info.json()) as {
      version: string;
      capabilities: { apns_configured: boolean; fcm_configured: boolean };
    };
    expect(infoJson.version).toBe("1.0.0-test");
    expect(infoJson.capabilities.apns_configured).toBe(true);
    expect(infoJson.capabilities.fcm_configured).toBe(true);
  });

  test("registers iOS and Android devices via POST and legacy GET, and looks up status", async () => {
    const { handler } = await createTestServer();

    const regIos = await handler(
      new Request("http://localhost/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          device_key: "ios-dev-1",
          device_token: "apns-token-1",
          device_type: "ios",
        }),
      }),
    );
    expect(regIos.status).toBe(200);

    const regAndroid = await handler(
      new Request(
        "http://localhost/register?key=and-dev-1&devicetoken=fcm-token-1&device_type=android",
      ),
    );
    expect(regAndroid.status).toBe(200);

    const lookup = await handler(new Request("http://localhost/register/and-dev-1"));
    expect(lookup.status).toBe(200);
    const lookupJson = (await lookup.json()) as {
      data: { device_type: string; registered: boolean };
    };
    expect(lookupJson.data.device_type).toBe("android");
    expect(lookupJson.data.registered).toBe(true);

    const missing = await handler(new Request("http://localhost/register/unknown"));
    expect(missing.status).toBe(404);
  });

  test("routes Bark v1 GET push and v2 batch device_keys push to APNs and FCM", async () => {
    const { handler, fetchedCalls } = await createTestServer();

    await handler(
      new Request("http://localhost/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          device_key: "ios-key",
          device_token: "apns-tok",
          device_type: "ios",
        }),
      }),
    );
    await handler(
      new Request("http://localhost/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          device_key: "and-key",
          device_token: "fcm-tok",
          device_type: "android",
        }),
      }),
    );

    const v1Resp = await handler(
      new Request("http://localhost/ios-key/DB%20Alert/Disk%20Full?level=critical&sound=siren"),
    );
    expect(v1Resp.status).toBe(200);
    const v1Json = (await v1Resp.json()) as {
      data: { mode: string; results: Array<{ channel: string; ok: boolean }> };
    };
    expect(v1Json.data.mode).toBe("alarm");
    expect(v1Json.data.results[0]).toMatchObject({ channel: "apns", ok: true });

    const v2Resp = await handler(
      new Request("http://localhost/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          device_keys: ["ios-key", "and-key"],
          title: "SEV-1 Outage",
          body: "Checkout service down",
          mode: "call",
          caller: "PagerDuty",
          incident_id: "inc-batch-1",
          ack_url: "https://pager.example.com/ack/inc-batch-1",
        }),
      }),
    );
    expect(v2Resp.status).toBe(200);
    const v2Json = (await v2Resp.json()) as {
      data: { results: Array<{ device_key: string; channel: string; ok: boolean }> };
    };
    expect(v2Json.data.results).toHaveLength(2);
    expect(v2Json.data.results[0]).toMatchObject({ device_key: "ios-key", channel: "apns", ok: true });
    expect(v2Json.data.results[1]).toMatchObject({ device_key: "and-key", channel: "fcm", ok: true });

    expect(
      fetchedCalls.some((c) => c.url.startsWith("https://api.push.apple.com/3/device/apns-tok")),
    ).toBe(true);
    expect(
      fetchedCalls.some((c) =>
        c.url.startsWith("https://fcm.googleapis.com/v1/projects/ringops-test/messages:send"),
      ),
    ).toBe(true);
  });

  test("records /ack/:incident_id and invokes incident + global webhooks", async () => {
    const { handler, fetchedCalls } = await createTestServer();

    await handler(
      new Request("http://localhost/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          device_key: "sse-1",
          device_token: "sse-stream",
          device_type: "android",
        }),
      }),
    );

    await handler(
      new Request("http://localhost/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          device_key: "sse-1",
          title: "Outage",
          body: "Check pods",
          incident_id: "inc-ack-9",
          ack_url: "https://hooks.example.com/incident-ack",
        }),
      }),
    );

    const ackResp = await handler(
      new Request("http://localhost/ack/inc-ack-9", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ acked_by: "martin", note: "Restarted ingress" }),
      }),
    );
    expect(ackResp.status).toBe(200);
    const ackJson = (await ackResp.json()) as {
      data: { status: string; acked_by: string; webhooks: Array<{ url: string; ok: boolean }> };
    };
    expect(ackJson.data.status).toBe("acknowledged");
    expect(ackJson.data.acked_by).toBe("martin");
    expect(ackJson.data.webhooks.length).toBe(2);

    expect(
      fetchedCalls.some((c) => c.url === "https://hooks.example.com/global-ack"),
    ).toBe(true);
    expect(
      fetchedCalls.some((c) => c.url === "https://hooks.example.com/incident-ack"),
    ).toBe(true);

    const getAck = await handler(new Request("http://localhost/ack/inc-ack-9"));
    expect(getAck.status).toBe(200);
    const getAckJson = (await getAck.json()) as { data: { status: string } };
    expect(getAckJson.data.status).toBe("acknowledged");
  });

  test("streams live push events over SSE GET /stream/:device_key", async () => {
    const { handler } = await createTestServer();

    await handler(
      new Request("http://localhost/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          device_key: "degoogled-1",
          device_token: "sse-stream",
          device_type: "android",
        }),
      }),
    );

    const ac = new AbortController();
    const sseResp = await handler(
      new Request("http://localhost/stream/degoogled-1", { signal: ac.signal }),
    );
    expect(sseResp.status).toBe(200);
    expect(sseResp.headers.get("content-type")).toContain("text/event-stream");

    const reader = sseResp.body!.getReader();
    const decoder = new TextDecoder();
    const firstChunk = await reader.read();
    expect(decoder.decode(firstChunk.value)).toContain("event: connected");

    const pushResp = await handler(
      new Request("http://localhost/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          device_key: "degoogled-1",
          title: "Edge Down",
          body: "eu-central unreachable",
          mode: "alarm",
        }),
      }),
    );
    expect(pushResp.status).toBe(200);

    const secondChunk = await reader.read();
    const secondText = decoder.decode(secondChunk.value);
    expect(secondText).toContain("event: push");
    expect(secondText).toContain("Edge Down");
    ac.abort();
  });

  test("persists devices and incidents in SqliteStore", async () => {
    const sqlite = new SqliteStore(":memory:");
    await sqlite.upsertDevice({
      device_key: "k-sql",
      device_token: "tok-1",
      device_type: "ios",
      created_at: 1000,
      updated_at: 1000,
    });
    expect(await sqlite.countDevices()).toBe(1);
    expect((await sqlite.getDevice("k-sql"))?.device_token).toBe("tok-1");

    await sqlite.recordIncident({
      incident_id: "inc-sql-1",
      device_key: "k-sql",
      status: "open",
      acked_by: null,
      ack_url: "https://example.com/ack",
      note: null,
      created_at: 1000,
      acked_at: null,
    });
    const acked = await sqlite.ackIncident("inc-sql-1", {
      acked_by: "oncall",
      note: "fixed",
      acked_at: 2000,
    });
    expect(acked.status).toBe("acknowledged");
    expect((await sqlite.getIncident("inc-sql-1"))?.acked_by).toBe("oncall");
    sqlite.close();
  });
});
