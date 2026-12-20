import { validAgentUrl as validCallbackUrl } from "./agent";
import { sendApnsPush } from "./apns";
import { resolveFcmCredentials, sendFcmPush } from "./fcm";
import { HOOK_PLATFORMS, hookEventToPush, parseHookEvent, resolveHookPlatform } from "./hooks";
import { normalizePushPayload, parseV1Path, safeDecodeSegment } from "./normalize";
import { StreamHub } from "./stream";
import { renderTestError, renderTestPage } from "./testpage";
import {
  clampTestDelay,
  newTestRunId,
  parseTestMode,
  pushViaHandler,
  TimerTestScheduler,
  type TestRun,
  type TestScheduler,
} from "./testrun";
import type {
  DeliveryResult,
  DeviceRecord,
  DeviceType,
  IncidentRecord,
  NormalizedPush,
  PushEnv,
  PushPayloadInput,
  StoreAdapter,
} from "./types";

import { planUpgrade, upgradeFlag, type Upgrades } from "./upgrade";

export interface AppRouterOptions {
  upgrades?: Upgrades;
  store: StoreAdapter;
  env: PushEnv;
  streamHub?: {
    publish(key: string, push: NormalizedPush): number | Promise<number>;
    createSseResponse(key: string, signal?: AbortSignal): Response | Promise<Response>;
    subscriberCount?(): number;
  };
  fetchFn?: typeof fetch;
  /** Delayed ring-test scheduler. Defaults to an in-process timer (Bun/Docker, tests). */
  testScheduler?: TestScheduler;
  /** Team runs own their records, acknowledgements and receipts in per-workspace storage. */
  teamDelivery?: boolean;
}

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex",
      "referrer-policy": "no-referrer",
    },
  });
}

function isPrefetch(request: Request): boolean {
  const purpose = `${request.headers.get("sec-purpose") ?? ""} ${request.headers.get("purpose") ?? ""} ${request.headers.get("x-moz") ?? ""}`;
  return /prefetch|preview/i.test(purpose);
}

function receiptField(value: unknown): string {
  return typeof value === "string" ? value.slice(0, 200) : value == null ? "" : String(value).slice(0, 200);
}

function receiptTime(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

/** AlarmKit outcomes the phone reports when a system alarm was started. */
export function isAlarmOutcome(alarm: string): boolean {
  return alarm === "scheduled" || alarm === "already_scheduled";
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
      "access-control-allow-headers": "Content-Type, Authorization",
    },
  });
}

function textResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "access-control-allow-origin": "*",
    },
  });
}

export async function parseRequestBody(request: Request): Promise<Record<string, unknown>> {
  if (request.method === "GET" || request.method === "HEAD") {
    return {};
  }
  const contentType = (request.headers.get("content-type") || "").toLowerCase();
  const rawText = await request.text();
  if (!rawText.trim()) return {};

  if (contentType.includes("application/x-www-form-urlencoded")) {
    const params = new URLSearchParams(rawText);
    const out: Record<string, unknown> = {};
    for (const [k, v] of params.entries()) {
      out[k] = v;
    }
    return out;
  }

  try {
    const parsed = JSON.parse(rawText);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    const params = new URLSearchParams(rawText);
    const out: Record<string, unknown> = {};
    for (const [k, v] of params.entries()) {
      out[k] = v;
    }
    if (Object.keys(out).length > 0) return out;
  }
  return {};
}

function queryParamsToRecord(url: URL): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of url.searchParams.entries()) {
    out[k] = v;
  }
  return out;
}

function checkAuth(request: Request, env: PushEnv, isRegister: boolean): boolean {
  if (!env.AUTH_TOKEN) return true;
  if (isRegister && env.ALLOW_ANONYMOUS_REGISTER !== "false") return true;
  const auth = request.headers.get("authorization") || "";
  if (auth === `Bearer ${env.AUTH_TOKEN}`) return true;
  if (auth.startsWith("Basic ")) {
    try {
      const decoded = atob(auth.slice(6));
      if (decoded.endsWith(`:${env.AUTH_TOKEN}`) || decoded === env.AUTH_TOKEN) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

function generateDeviceKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  let key = "";
  for (const b of bytes) {
    key += alphabet[b % alphabet.length];
  }
  return key;
}

function isHttpUrl(raw?: string | null): raw is string {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

// Both apps identify responders with private device keys. Never forward them
// or the callback URL to a dashboard or a public status lookup.
function incidentStatus(incident: IncidentRecord) {
  return {
    incident_id: incident.incident_id,
    status: incident.status,
    created_at: incident.created_at,
    acked_at: incident.acked_at,
  };
}

export function createAppHandler(options: AppRouterOptions) {
  const { store, env, fetchFn = fetch } = options;
  const streamHub = options.streamHub ?? new StreamHub();

  async function dispatchPush(rawInput: PushPayloadInput): Promise<Response> {
    // Older apps POST directly to ack_url as well as /ack. Only the relay
    // needs the destination, including for pushes sent over SSE.
    const { ack_url, ...payload } = rawInput;
    if (ack_url != null && typeof ack_url !== "string") {
      return jsonResponse({ code: 400, message: "ack_url must be a URL string" }, 400);
    }
    const callback = ack_url?.trim();
    if (callback && !validCallbackUrl(callback)) {
      return jsonResponse({ code: 400, message: "ack_url must be a public HTTPS URL on port 443" }, 400);
    }
    const push = normalizePushPayload(payload);
    if (push.device_keys.length === 0) {
      return jsonResponse({ code: 400, message: "device_key is required", timestamp: Date.now() }, 400);
    }

    const upgrade = options.teamDelivery ? null : planUpgrade(payload, push);
    if (typeof upgrade === "string") return jsonResponse({ code: 400, message: upgrade }, 400);
    if (!options.teamDelivery) await store.recordIncident({
      incident_id: push.incident_id,
      device_key: push.device_keys[0] ?? null,
      status: "open",
      acked_by: null,
      ack_url: callback || null,
      note: null,
      created_at: push.timestamp,
      acked_at: null,
    });

    const results: DeliveryResult[] = [];

    for (const deviceKey of push.device_keys) {
      const [sseDelivered, device] = await Promise.all([
        streamHub.publish(deviceKey, push),
        store.getDevice(deviceKey),
      ]);

      if (!device) {
        if (sseDelivered > 0) {
          results.push({ device_key: deviceKey, channel: "sse", ok: true, status: 200 });
        } else {
          results.push({
            device_key: deviceKey,
            channel: "none",
            ok: false,
            status: 404,
            error: `failed to get device token for key "${deviceKey}"`,
          });
        }
        continue;
      }

      if (device.device_token === "sse-stream" || device.device_token === "self-hosted") {
        results.push({
          device_key: deviceKey,
          channel: "sse",
          ok: sseDelivered > 0,
          status: sseDelivered > 0 ? 200 : 202,
          error: sseDelivered > 0 ? undefined : "queued/no active SSE client connected",
        });
        continue;
      }

      if (device.device_type === "ios") {
        const res = await sendApnsPush(deviceKey, device.device_token, push, env, fetchFn);
        results.push(res);
      } else {
        const res = await sendFcmPush(deviceKey, device.device_token, push, env, fetchFn);
        if (!res.ok && sseDelivered > 0) {
          results.push({ device_key: deviceKey, channel: "sse", ok: true, status: 200 });
        } else {
          results.push(res);
        }
      }
    }

    const scheduler = options.upgrades;
    if (scheduler && !options.teamDelivery) {
      await Promise.all(results.map(async result => {
        if (!result.ok && !push.delete) return;
        try {
          result.upgrade_scheduled = await scheduler.update(result.device_key, push.incident_id, upgrade);
        } catch {
          result.upgrade_scheduled = false;
          console.error("Could not update automatic upgrade");
        }
      }));
    }
    const anyOk = results.some((r) => r.ok);
    const allUnregistered = results.every((r) => r.channel === "none");
    const status = allUnregistered ? 400 : anyOk ? 200 : 502;

    return jsonResponse(
      {
        code: status,
        message: anyOk
          ? "success"
          : results.map((r) => r.error || "delivery failed").join("; "),
        timestamp: Math.floor(Date.now() / 1000),
        data: {
          id: push.id,
          incident_id: push.incident_id,
          mode: push.mode,
          level: push.level,
          results,
        },
      },
      status,
    );
  }

  let testScheduler: TestScheduler;

  async function handleHookRoute(request: Request, url: URL, pathname: string): Promise<Response> {
    const parts = pathname.slice("/hook/".length).split("/").map(safeDecodeSegment);
    const platform = parts.length === 2 ? resolveHookPlatform(parts[1]) : null;
    if (!parts[0] || !platform) {
      return jsonResponse(
        { code: 404, message: `use /hook/:device_key/:platform with a platform of ${HOOK_PLATFORMS.join(", ")}` },
        404,
      );
    }
    if (request.method !== "POST" && request.method !== "PUT") {
      return jsonResponse({ code: 405, message: "method not allowed, send the webhook with POST" }, 405);
    }
    // Platforms that cannot set an Authorization header can pass ?token= instead.
    const token = url.searchParams.get("token");
    const authorized =
      checkAuth(request, env, false) ||
      (token !== null && checkAuth(new Request(url, { headers: { authorization: `Bearer ${token}` } }), env, false));
    if (!authorized) {
      return jsonResponse({ code: 401, message: "unauthorized" }, 401);
    }

    const query = queryParamsToRecord(url);
    const body = await parseRequestBody(request);
    const event = await parseHookEvent(platform, body, query);
    if (event.kind === "ignore") {
      return jsonResponse({ code: 200, message: "ignored", data: { platform, reason: event.reason } });
    }
    if (event.kind === "page") {
      // A repeat of an incident someone already acknowledged (an Alertmanager repeat_interval
      // resend, a retried delivery) must not ring again.
      const existing = await store.getIncident(event.incident_id);
      if (existing?.status === "acknowledged") {
        return jsonResponse({
          code: 200,
          message: "already acknowledged",
          data: { platform, incident_id: event.incident_id, acked_by: existing.acked_by, acked_at: existing.acked_at },
        });
      }
    }
    return dispatchPush(hookEventToPush(event, platform, parts[0], query));
  }

  async function handleTestRoute(request: Request, url: URL, pathname: string): Promise<Response> {
    const parts = pathname.slice("/test/".length).split("/").map(safeDecodeSegment);
    const deviceKey = parts[0];
    if (!deviceKey || parts.length > 2) {
      return jsonResponse({ code: 400, message: "invalid test path" }, 400);
    }
    const basePath = `/test/${encodeURIComponent(deviceKey)}`;

    if (parts.length === 2) {
      if (request.method !== "GET") return jsonResponse({ code: 405, message: "method not allowed" }, 405);
      const run = await testScheduler.get(parts[1]);
      if (!run || run.device_key !== deviceKey) {
        return jsonResponse({ code: 404, message: "test run not found" }, 404);
      }
      const incident = run.status === "sent" ? await store.getIncident(run.id) : null;
      const receipts = run.status === "sent" ? await store.getReceipts(run.id) : [];
      return jsonResponse({
        code: 200,
        message: "success",
        data: {
          ...run,
          acknowledged: incident?.status === "acknowledged",
          acked_at: incident?.acked_at ?? null,
          receipts: receipts.map(({ device_key: _key, ...rest }) => rest),
          rang_as_alarm: receipts.some((r) => isAlarmOutcome(r.alarm)),
        },
      });
    }

    if (request.method !== "GET" && request.method !== "POST") {
      return jsonResponse({ code: 405, message: "method not allowed" }, 405);
    }
    const wantsJson = request.method === "POST" || url.searchParams.get("format") === "json";

    if (request.method === "GET" && isPrefetch(request)) {
      return htmlResponse(renderTestError("Open this link to start the test", "Captern sends the test when you open this page in your browser."));
    }

    const device = await store.getDevice(deviceKey);
    if (!device) {
      const message = "This device key is not registered. Open Captern on your phone and finish setup, then use the test link it gives you.";
      return wantsJson
        ? jsonResponse({ code: 404, message }, 404)
        : htmlResponse(renderTestError("Device not found", message), 404);
    }

    const body = request.method === "POST" ? await parseRequestBody(request) : {};
    const delay = clampTestDelay((body.delay as string | undefined) ?? url.searchParams.get("delay"));
    const now = Date.now();
    const run: TestRun = {
      id: newTestRunId(),
      device_key: deviceKey,
      mode: parseTestMode((body.mode as string | undefined) ?? url.searchParams.get("mode")),
      status: "scheduled",
      created_at: now,
      fire_at: now + delay * 1000,
      sent_at: null,
      error: null,
    };
    await testScheduler.schedule(run);

    if (wantsJson) {
      return jsonResponse({
        code: 200,
        message: "scheduled",
        data: { ...run, status_url: `${url.origin}${basePath}/${run.id}`, page_url: `${url.origin}${basePath}` },
      });
    }
    return htmlResponse(renderTestPage(run, basePath));
  }

  const handleRequest = async function handleRequest(request: Request): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
          "access-control-allow-headers": "Content-Type, Authorization",
        },
      });
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    // Health & diagnostics
    if (pathname === "/healthz" && request.method === "GET") {
      return textResponse("ok", 200);
    }

    if (pathname === "/ping" && request.method === "GET") {
      return jsonResponse({
        code: 200,
        message: "pong",
        timestamp: Math.floor(Date.now() / 1000),
      });
    }

    if (pathname === "/info" && request.method === "GET") {
      const devices = await store.countDevices();
      return jsonResponse({
        version: env.SERVER_VERSION || "1.0.0",
        name: "ringops-server",
        build: "bark-v2+ringops-oncall",
        devices,
        sse_clients: streamHub.subscriberCount?.() ?? null,
        capabilities: {
          bark_v1: true,
          bark_v2: true,
          batch_push: true,
          oncall_modes: ["notification", "alarm", "call"],
          sse_stream: true,
          webhook_platforms: HOOK_PLATFORMS,
          apns_configured: Boolean(env.APNS_KEY_ID && env.APNS_TEAM_ID && env.APNS_P8_KEY),
          fcm_configured: Boolean(resolveFcmCredentials(env)),
        },
      });
    }

    // Device registration: POST /register, GET /register, GET /register/:device_key
    if (pathname === "/register" && (request.method === "POST" || request.method === "GET")) {
      if (!checkAuth(request, env, true)) {
        return jsonResponse({ code: 401, message: "unauthorized" }, 401);
      }
      const query = queryParamsToRecord(url);
      const body = await parseRequestBody(request);
      const merged = { ...query, ...body };

      const rawToken =
        (merged.device_token as string | undefined) ??
        (merged.devicetoken as string | undefined) ??
        (merged.token as string | undefined);
      if (!rawToken || !String(rawToken).trim()) {
        return jsonResponse({ code: 400, message: "device_token is empty" }, 400);
      }

      const rawKey =
        (merged.device_key as string | undefined) ??
        (merged.key as string | undefined);
      const deviceKey =
        rawKey && String(rawKey).trim().length > 0
          ? String(rawKey).trim()
          : generateDeviceKey();

      const rawType = String(merged.device_type ?? merged.platform ?? "ios")
        .trim()
        .toLowerCase();
      const deviceType: DeviceType = rawType === "android" ? "android" : "ios";
      const now = Date.now();

      if (merged.auto_upgrade !== undefined) {
        const enabled = upgradeFlag(merged.auto_upgrade);
        if (enabled === undefined) return jsonResponse({ code: 400, message: "Invalid auto_upgrade" }, 400);
        await options.upgrades?.configure(deviceKey, enabled);
      }
      const saved: DeviceRecord = await store.upsertDevice({
        device_key: deviceKey,
        device_token: String(rawToken).trim(),
        device_type: deviceType,
        created_at: now,
        updated_at: now,
      });

      return jsonResponse({
        code: 200,
        message: "success",
        data: {
          key: saved.device_key,
          device_key: saved.device_key,
          device_token: saved.device_token,
          device_type: saved.device_type,
        },
      });
    }

    if (pathname.startsWith("/register/") && request.method === "GET") {
      const key = safeDecodeSegment(pathname.slice("/register/".length));
      if (!key || key.includes("/")) {
        return jsonResponse({ code: 400, message: "invalid device_key" }, 400);
      }
      const existing = await store.getDevice(key);
      if (!existing) {
        return jsonResponse({ code: 404, message: "device key not found" }, 404);
      }
      return jsonResponse({
        code: 200,
        message: "success",
        data: {
          device_key: existing.device_key,
          device_type: existing.device_type,
          registered: true,
          updated_at: existing.updated_at,
        },
      });
    }

    // SSE Stream for self-hosted / de-Googled Android clients
    if (pathname.startsWith("/stream/") && request.method === "GET") {
      const deviceKey = safeDecodeSegment(pathname.slice("/stream/".length));
      if (!deviceKey || deviceKey.includes("/")) {
        return jsonResponse({ code: 400, message: "invalid device_key" }, 400);
      }
      return streamHub.createSseResponse(deviceKey, request.signal);
    }

    // Delayed ring test: GET/POST /test/:device_key, GET /test/:device_key/:run_id
    if (pathname.startsWith("/test/")) {
      return handleTestRoute(request, url, pathname);
    }

    // Delivery receipt from the phone: POST /receipt/:incident_id (device_key in body proves ownership)
    if (pathname.startsWith("/receipt/")) {
      const incidentId = safeDecodeSegment(pathname.slice("/receipt/".length));
      if (!incidentId || incidentId.includes("/")) {
        return jsonResponse({ code: 400, message: "invalid incident_id" }, 400);
      }
      if (request.method !== "POST") {
        return jsonResponse({ code: 405, message: "method not allowed" }, 405);
      }
      const body = await parseRequestBody(request);
      const deviceKey = receiptField(body.device_key);
      const incident = await store.getIncident(incidentId);
      if (!incident || !deviceKey || incident.device_key !== deviceKey) {
        return jsonResponse({ code: 404, message: "incident not found" }, 404);
      }
      await store.saveReceipt({
        incident_id: incidentId,
        device_key: deviceKey,
        source: receiptField(body.source) || "unknown",
        mode: receiptField(body.mode),
        alarm: receiptField(body.alarm),
        alarm_auth_here: receiptField(body.alarm_auth_here),
        alarm_auth_app: receiptField(body.alarm_auth_app),
        sound: receiptField(body.sound),
        interruption: receiptField(body.interruption),
        os: receiptField(body.os),
        phone_received_at: receiptTime(body.phone_received_at),
        received_at: Date.now(),
      });
      return jsonResponse({ code: 200, message: "recorded" });
    }

    // Incident acknowledgement: POST /ack/:incident_id or GET /ack/:incident_id
    if (pathname.startsWith("/ack/")) {
      const incidentId = safeDecodeSegment(pathname.slice("/ack/".length));
      if (!incidentId || incidentId.includes("/")) {
        return jsonResponse({ code: 400, message: "invalid incident_id" }, 400);
      }

      if (request.method === "GET") {
        const incident = await store.getIncident(incidentId);
        if (!incident) {
          return jsonResponse({ code: 404, message: "incident not found" }, 404);
        }
        return jsonResponse({ code: 200, message: "success", data: incidentStatus(incident) });
      }

      if (request.method === "POST") {
        const query = queryParamsToRecord(url);
        const body = await parseRequestBody(request);
        const merged = { ...query, ...body };
        const acked = await store.ackIncident(incidentId, {
          acked_by: (merged.acked_by as string | undefined) ?? null,
          note: (merged.note as string | undefined) ?? null,
          acked_at: Date.now(),
        });

        const webhookTargets = new Set<string>();
        if (isHttpUrl(env.ACK_WEBHOOK_URL)) webhookTargets.add(env.ACK_WEBHOOK_URL);
        if (acked.ack_url && validCallbackUrl(acked.ack_url)) webhookTargets.add(acked.ack_url);

        const event = {
          event: "incident.acknowledged",
          incident_id: acked.incident_id,
          status: acked.status,
          acked_at: acked.acked_at,
        };
        const webhooks = await Promise.all([...webhookTargets].map(async (target) => {
          // Preserve the operator-configured integration's existing payload.
          const payload = target === env.ACK_WEBHOOK_URL && target !== acked.ack_url
            ? { ...event, device_key: acked.device_key, acked_by: acked.acked_by, note: acked.note }
            : event;
          try {
            const resp = await fetchFn(target, {
              method: "POST",
              headers: { "content-type": "application/json" },
              redirect: "manual",
              signal: AbortSignal.timeout(6000),
              body: JSON.stringify(payload),
            });
            await resp.body?.cancel();
            return { ok: resp.ok, status: resp.status };
          } catch {
            return { ok: false };
          }
        }));

        return jsonResponse({
          code: 200,
          message: "acknowledged",
          data: {
            ...incidentStatus(acked),
            acked_by: merged.acked_by ?? null,
            webhooks,
          },
        });
      }
    }

    // Monitoring platform webhooks: POST /hook/:device_key/:platform
    if (pathname.startsWith("/hook/")) {
      return handleHookRoute(request, url, pathname);
    }

    // Auth check for push endpoints
    if (!checkAuth(request, env, false)) {
      return jsonResponse({ code: 401, message: "unauthorized" }, 401);
    }

    // Bark v2 JSON push: POST /push
    if (pathname === "/push" && request.method === "POST") {
      const query = queryParamsToRecord(url);
      const body = await parseRequestBody(request);
      return dispatchPush({ ...query, ...body } as PushPayloadInput);
    }

    // Bark v1 GET / POST path push: /:device_key(/title)(/subtitle)/:body
    if (
      pathname !== "/" &&
      (request.method === "GET" || request.method === "POST")
    ) {
      const pathFields = parseV1Path(pathname);
      if (pathFields) {
        const query = queryParamsToRecord(url);
        const body = await parseRequestBody(request);
        const merged = {
          ...query,
          ...body,
          ...pathFields,
        } as PushPayloadInput;
        return dispatchPush(merged);
      }
    }

    if (pathname === "/" && request.method === "GET") {
      return jsonResponse({
        name: "ringops-server",
        version: env.SERVER_VERSION || "1.0.0",
        status: "ok",
        docs: "https://github.com/Cap-go/captern",
      });
    }

    return jsonResponse({ code: 404, message: "not found" }, 404);
  };

  if (options.testScheduler) {
    testScheduler = options.testScheduler;
  } else {
    const timer = new TimerTestScheduler();
    timer.bind(pushViaHandler(handleRequest, env));
    testScheduler = timer;
  }

  return handleRequest;
}
