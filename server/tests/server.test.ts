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
import {
  buildTestPush,
  executeTestRun,
  pushViaHandler,
  TEST_DELAY_MAX,
  TEST_DELAY_MIN,
  type TestRun,
  type TestScheduler,
} from "../src/testrun";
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

  test("normalizes Captern extensions with defaults", () => {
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
    expect(aps["content-available"]).toBe(1);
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
      "captern@example.iam.gserviceaccount.com",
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
      FCM_PROJECT_ID: "captern-test",
      FCM_CLIENT_EMAIL: "test@captern.iam.gserviceaccount.com",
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
      return new Response(JSON.stringify({ name: "projects/captern-test/messages/1" }), {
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
    expect(JSON.stringify(fetchedCalls)).not.toContain("pager.example.com");
    expect(v2Json.data.results[0]).toMatchObject({ device_key: "ios-key", channel: "apns", ok: true });
    expect(v2Json.data.results[1]).toMatchObject({ device_key: "and-key", channel: "fcm", ok: true });

    expect(
      fetchedCalls.some((c) => c.url.startsWith("https://api.push.apple.com/3/device/apns-tok")),
    ).toBe(true);
    expect(
      fetchedCalls.some((c) =>
        c.url.startsWith("https://fcm.googleapis.com/v1/projects/captern-test/messages:send"),
      ),
    ).toBe(true);
  });

  test("mobile acknowledgements trigger only the stored callback and keep keys private", async () => {
    const store = new MemoryStore();
    const calls: Request[] = [];
    const handler = createAppHandler({
      env: {}, store,
      fetchFn: (async (url, init) => {
        calls.push(new Request(url, init));
        return new Response(null, { status: 503 });
      }) as typeof fetch,
    });
    const post = (path: string, data: object) => handler(new Request("https://relay.example.com" + path, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data),
    }));
    const device_key = "private-phone-key";
    await post("/register", { device_key, device_token: "sse-stream", device_type: "android" });
    const connection = new AbortController();
    const stream = await handler(new Request("https://relay.example.com/stream/" + device_key, {
      signal: connection.signal,
    }));
    const reader = stream.body!.getReader();
    await reader.read(); // connected
    const callback = "https://dashboard.example.com/hooks/private-token";
    for (const ack_url of [42, "http://dashboard.example.com", "https://localhost/"]) {
      expect((await post("/push", { device_key, ack_url })).status).toBe(400);
    }
    for (const ack_url of [undefined, callback]) {
      const push = await post("/push", { device_key, ack_url, body: "Database unavailable" });
      expect(push.status).toBe(200);
      const message = new TextDecoder().decode((await reader.read()).value);
      expect(message).toContain("Database unavailable");
      expect(message).not.toContain("private-token");
      const { data } = await push.json() as { data: { incident_id: string } };
      const path = "/ack/" + data.incident_id;
      const status = async () => (await handler(new Request("https://relay.example.com" + path))).text();
      expect(await status()).toContain('"status":"open"');
      expect(await status()).not.toContain("private-");
      expect(calls).toHaveLength(0);
      const ack = await post(path, { source: "ringops-android", acked_by: device_key,
        ack_url: "https://other.example.com/ignored" });
      expect(ack.status).toBe(200);
      const { data: state } = JSON.parse(await status());
      expect(state.status).toBe("acknowledged");
      expect(JSON.stringify(state)).not.toContain("private-");
      expect(calls).toHaveLength(ack_url ? 1 : 0);
      if (ack_url) {
        expect(calls[0].url).toBe(callback);
        expect(calls[0].method).toBe("POST");
        expect(calls[0].redirect).toBe("manual");
        expect(await calls[0].json()).toEqual({
          event: "incident.acknowledged", incident_id: data.incident_id,
          status: "acknowledged", acked_at: state.acked_at,
        });
      }
    }
    connection.abort();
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
      data: { status: string; acked_by: string; webhooks: Array<{ ok: boolean }> };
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
          ack_url: "https://hooks.example.com/private",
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
    expect(secondText).not.toContain("hooks.example.com");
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

describe("Delayed ring test", () => {
  function setup() {
    const store = new MemoryStore();
    const scheduled: TestRun[] = [];
    const runs = new Map<string, TestRun>();
    const scheduler: TestScheduler = {
      async schedule(run) {
        scheduled.push(run);
        runs.set(run.id, run);
      },
      async get(id) {
        return runs.get(id) ?? null;
      },
    };
    const pushes: string[] = [];
    const env: PushEnv = { SERVER_VERSION: "test" };
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      pushes.push(String(init?.body ?? ""));
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const handler = createAppHandler({ store, env, fetchFn, testScheduler: scheduler });
    return { store, handler, scheduled, runs, env };
  }

  test("renders an error page for unknown devices and ignores prefetch", async () => {
    const { handler, scheduled } = setup();
    const missing = await handler(new Request("http://localhost/test/nope"));
    expect(missing.status).toBe(404);
    expect(missing.headers.get("content-type")).toContain("text/html");
    expect(await missing.text()).toContain("Device not found");

    const prefetch = await handler(
      new Request("http://localhost/test/nope", { headers: { "sec-purpose": "prefetch" } }),
    );
    expect(prefetch.status).toBe(200);
    expect(scheduled.length).toBe(0);
  });

  test("schedules a run, clamps the delay, and reports sent and acknowledged states", async () => {
    const { handler, scheduled, runs, env } = setup();
    await handler(
      new Request("http://localhost/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ device_key: "dev-test", device_token: "tok", device_type: "ios" }),
      }),
    );

    const before = Date.now();
    const page = await handler(new Request("http://localhost/test/dev-test?delay=1&mode=call"));
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain("Lock your phone now.");
    const icon = await Bun.file(new URL("../../store/assets/play-store-icon.png", import.meta.url)).bytes();
    const src = "data:image/png;base64," + Buffer.from(icon).toString("base64");
    expect(html).toContain(`<img src="${src}"`);
    expect(html).toContain(`rel="icon" type="image/png" href="${src}"`);
    expect(scheduled.length).toBe(1);
    const run = scheduled[0];
    expect(run.mode).toBe("call");
    expect(run.fire_at - before).toBeGreaterThanOrEqual(TEST_DELAY_MIN * 1000);

    const json = await handler(
      new Request("http://localhost/test/dev-test", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ delay: 9999 }),
      }),
    );
    const jsonBody = (await json.json()) as { data: TestRun & { status_url: string } };
    expect(jsonBody.data.mode).toBe("alarm");
    expect(jsonBody.data.fire_at - jsonBody.data.created_at).toBe(TEST_DELAY_MAX * 1000);
    expect(jsonBody.data.status_url).toBe(`http://localhost/test/dev-test/${jsonBody.data.id}`);

    // Push fails because APNs is not configured in this env: the run records the reason.
    const failed = await executeTestRun(run, pushViaHandler(handler, env));
    expect(failed.status).toBe("failed");
    expect(failed.error).toContain("APNs credentials");

    // Simulate a delivered run, then acknowledgement from the phone.
    const executed = await executeTestRun(run, async (input) => {
      expect(input.incident_id).toBe(run.id);
      expect(input.mode).toBe("call");
      return { ok: true, error: null };
    });
    runs.set(run.id, executed);
    await handler(
      new Request("http://localhost/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(buildTestPush(run)),
      }),
    );
    await handler(new Request(`http://localhost/ack/${run.id}`, { method: "POST" }));
    const status = await handler(new Request(`http://localhost/test/dev-test/${run.id}`));
    const statusBody = (await status.json()) as { data: { status: string; acknowledged: boolean } };
    expect(statusBody.data.status).toBe("sent");
    expect(statusBody.data.acknowledged).toBe(true);

    const wrongDevice = await handler(new Request(`http://localhost/test/other/${run.id}`));
    expect(wrongDevice.status).toBe(404);
  });

  test("records delivery receipts from the owning device and reports whether it rang as an alarm", async () => {
    const { handler, runs } = setup();
    await handler(
      new Request("http://localhost/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ device_key: "dev-r", device_token: "tok", device_type: "ios" }),
      }),
    );
    const created = await handler(
      new Request("http://localhost/test/dev-r", { method: "POST", body: JSON.stringify({ delay: 5 }), headers: { "content-type": "application/json" } }),
    );
    const run = ((await created.json()) as { data: TestRun }).data;
    runs.set(run.id, { ...run, status: "sent", sent_at: Date.now() });
    await handler(
      new Request("http://localhost/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(buildTestPush(run)),
      }),
    );

    const post = (body: Record<string, string>) =>
      handler(
        new Request(`http://localhost/receipt/${run.id}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );

    // A different device key cannot write a receipt for this incident.
    expect((await post({ device_key: "someone-else", source: "app", alarm: "scheduled" })).status).toBe(404);

    expect((await post({ device_key: "dev-r", source: "extension", alarm: "failed: notAuthorized" })).status).toBe(200);
    let status = (await (await handler(new Request(`http://localhost/test/dev-r/${run.id}`))).json()) as {
      data: { rang_as_alarm: boolean; receipts: Array<Record<string, string | number | null>> };
    };
    expect(status.data.rang_as_alarm).toBe(false);
    expect(status.data.receipts.length).toBe(1);
    expect(status.data.receipts[0].device_key).toBeUndefined();

    expect((await post({ device_key: "dev-r", source: "app", alarm: "scheduled", phone_received_at: "1700000000123" })).status).toBe(200);
    status = (await (await handler(new Request(`http://localhost/test/dev-r/${run.id}`))).json()) as typeof status;
    expect(status.data.rang_as_alarm).toBe(true);
    expect(status.data.receipts.map((r) => r.source)).toEqual(["extension", "app"]);
    expect(status.data.receipts[1].phone_received_at).toBe(1700000000123);
    expect(status.data.receipts[0].phone_received_at).toBeNull();
  });
});
