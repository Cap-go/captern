import { describe, expect, test } from "bun:test";
import { hookEventToPush, parseHookEvent, resolveHookPlatform } from "../src/hooks";
import { createAppHandler } from "../src/router";
import { MemoryStore } from "../src/store/memory";
import type { PushEnv } from "../src/types";

function toPem(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  const b64 = btoa(bin).match(/.{1,64}/g)?.join("\n") ?? "";
  return `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----`;
}

const openstatusError = {
  monitor: { id: 4821, name: "API", url: "https://api.example.com/health" },
  cronTimestamp: 1765900800000,
  status: "error",
  statusCode: 503,
  latency: 1204,
  errorMessage: "Service Unavailable",
};

const alertmanagerFiring = {
  version: "4",
  groupKey: '{}:{alertname="HighErrorRate"}',
  truncatedAlerts: 0,
  status: "firing",
  receiver: "ringops",
  groupLabels: { alertname: "HighErrorRate" },
  commonLabels: { alertname: "HighErrorRate", severity: "critical" },
  commonAnnotations: {},
  externalURL: "https://alertmanager.example.com",
  alerts: [
    {
      status: "firing",
      labels: { alertname: "HighErrorRate", instance: "web-1", severity: "critical" },
      annotations: { summary: "5xx rate above 5%" },
      startsAt: "2026-12-16T10:00:00Z",
      endsAt: "0001-01-01T00:00:00Z",
      generatorURL: "https://prometheus.example.com/graph?g0.expr=x",
      fingerprint: "a1b2c3",
    },
  ],
};

const grafanaFiring = {
  receiver: "Captern",
  status: "firing",
  orgId: 1,
  alerts: [
    {
      status: "firing",
      labels: { alertname: "Disk almost full", grafana_folder: "Infra", ringops_mode: "call" },
      annotations: { summary: "Disk / is 95% full" },
      startsAt: "2026-12-16T10:00:00Z",
      endsAt: "0001-01-01T00:00:00Z",
      generatorURL: "https://grafana.example.com/alerting/grafana/x/view",
      fingerprint: "ff00",
      silenceURL: "https://grafana.example.com/alerting/silence/new",
      dashboardURL: "",
      panelURL: "",
      values: { A: 95 },
    },
  ],
  groupLabels: { alertname: "Disk almost full" },
  commonLabels: { alertname: "Disk almost full" },
  commonAnnotations: { summary: "Disk / is 95% full" },
  externalURL: "https://grafana.example.com/",
  version: "1",
  groupKey: '{}/{}:{alertname="Disk almost full"}',
  truncatedAlerts: 0,
  title: "[FIRING:1] Disk almost full (Infra)",
  state: "alerting",
  message: "**Firing** ...",
};

describe("monitoring webhook adapters", () => {
  test("resolves platform names and aliases", () => {
    expect(resolveHookPlatform("openstatus")).toBe("openstatus");
    expect(resolveHookPlatform("Prometheus")).toBe("alertmanager");
    expect(resolveHookPlatform("uptimekuma")).toBe("uptime-kuma");
    expect(resolveHookPlatform("pagerduty")).toBeNull();
  });

  test("OpenStatus: error pages as an alarm, degraded as a notification, recovered resolves", async () => {
    const error = await parseHookEvent("openstatus", openstatusError, {});
    expect(error).toMatchObject({
      kind: "page",
      mode: "alarm",
      incident_id: "openstatus-4821-error-1765900800000",
      title: "Down: API",
      url: "https://api.example.com/health",
    });
    expect(error.kind === "page" && error.body).toBe("Service Unavailable · HTTP 503 · 1204 ms · https://api.example.com/health");

    const asCall = await parseHookEvent("openstatus", openstatusError, { mode: "call" });
    expect(asCall).toMatchObject({ kind: "page", mode: "call" });

    const degraded = await parseHookEvent("openstatus", { ...openstatusError, status: "degraded" }, {});
    expect(degraded).toMatchObject({ kind: "page", mode: "notification", title: "Degraded: API" });
    const degradedAlarm = await parseHookEvent("openstatus", { ...openstatusError, status: "degraded" }, { degraded: "alarm" });
    expect(degradedAlarm).toMatchObject({ kind: "page", mode: "alarm" });

    const recovered = await parseHookEvent("openstatus", { ...openstatusError, status: "recovered", errorMessage: undefined, statusCode: 200 }, {});
    expect(recovered).toMatchObject({ kind: "resolved", title: "Resolved: API" });
    expect(await parseHookEvent("openstatus", { ...openstatusError, status: "recovered" }, { resolved: "ignore" })).toMatchObject({ kind: "ignore" });
    expect(await parseHookEvent("openstatus", { monitor: {} }, {})).toMatchObject({ kind: "ignore" });
  });

  test("Alertmanager: one page per group, stable across repeats, new alerts page again", async () => {
    const first = await parseHookEvent("alertmanager", alertmanagerFiring, {});
    expect(first).toMatchObject({
      kind: "page",
      mode: "alarm",
      title: "HighErrorRate",
      body: "HighErrorRate on web-1: 5xx rate above 5%",
      url: "https://prometheus.example.com/graph?g0.expr=x",
    });
    const repeat = await parseHookEvent("alertmanager", alertmanagerFiring, {});
    expect(repeat.kind === "page" && first.kind === "page" && repeat.incident_id === first.incident_id).toBe(true);

    const second = {
      ...alertmanagerFiring,
      alerts: [
        ...alertmanagerFiring.alerts,
        { ...alertmanagerFiring.alerts[0], labels: { ...alertmanagerFiring.alerts[0].labels, instance: "web-2" }, fingerprint: "d4e5f6" },
      ],
    };
    const grown = await parseHookEvent("alertmanager", second, {});
    expect(grown).toMatchObject({ kind: "page", title: "HighErrorRate (2 alerts)" });
    expect(grown.kind === "page" && first.kind === "page" && grown.incident_id !== first.incident_id).toBe(true);

    const resolved = await parseHookEvent(
      "alertmanager",
      { ...alertmanagerFiring, status: "resolved", alerts: [{ ...alertmanagerFiring.alerts[0], status: "resolved" }] },
      {},
    );
    expect(resolved).toMatchObject({ kind: "resolved", title: "Resolved: HighErrorRate" });
  });

  test("Grafana: ringops_mode label overrides the query mode and the title prefix is stripped", async () => {
    const event = await parseHookEvent("grafana", grafanaFiring, { mode: "notification" });
    expect(event).toMatchObject({ kind: "page", mode: "call", title: "Disk / is 95% full" });
    const noSummary = await parseHookEvent(
      "grafana",
      { ...grafanaFiring, commonAnnotations: {}, commonLabels: {}, alerts: grafanaFiring.alerts.map((a) => ({ ...a, labels: { grafana_folder: "Infra" } })) },
      {},
    );
    expect(noSummary).toMatchObject({ kind: "page", mode: "alarm", title: "Disk almost full (Infra)" });
  });

  test("Uptime Kuma: down pages, up resolves, pending is ignored, test messages notify", async () => {
    const down = await parseHookEvent(
      "uptime-kuma",
      {
        heartbeat: { status: 0, msg: "timeout of 48000ms exceeded", time: "2026-12-16 10:00:00.000" },
        monitor: { id: 7, name: "Website", url: "https://example.com" },
        msg: "[Website] [🔴 Down] timeout of 48000ms exceeded",
      },
      {},
    );
    expect(down).toMatchObject({ kind: "page", mode: "alarm", title: "Down: Website", incident_id: "kuma-7-2026-12-16-10-00-00.000" });
    const up = await parseHookEvent("uptime-kuma", { heartbeat: { status: 1, msg: "200 - OK" }, monitor: { id: 7, name: "Website" }, msg: "" }, {});
    expect(up).toMatchObject({ kind: "resolved", title: "Resolved: Website" });
    expect(await parseHookEvent("uptime-kuma", { heartbeat: { status: 2 }, monitor: { id: 7 } }, {})).toMatchObject({ kind: "ignore" });
    const test = await parseHookEvent("uptime-kuma", { heartbeat: null, monitor: null, msg: "Uptime Kuma Testing" }, { resolved: "ignore" });
    expect(test).toMatchObject({ kind: "info", body: "Uptime Kuma Testing" });
  });

  test("Datadog: recommended and default payloads", async () => {
    const triggered = await parseHookEvent(
      "datadog",
      {
        transition: "Triggered",
        title: "[Triggered on {host:web-1}] CPU high",
        body: "CPU above 90% for 5 minutes",
        cycle_key: "7254125466937917000",
        alert_id: "123456",
        priority: "P1",
        link: "https://app.datadoghq.com/event/event?id=1",
      },
      {},
    );
    expect(triggered).toMatchObject({
      kind: "page",
      mode: "alarm",
      title: "CPU high",
      body: "P1 · CPU above 90% for 5 minutes",
      incident_id: "datadog-7254125466937917000",
    });
    const warn = await parseHookEvent("datadog", { transition: "Warn", title: "[Warn] CPU high", cycle_key: "1" }, {});
    expect(warn).toMatchObject({ kind: "page", mode: "notification" });
    const recovered = await parseHookEvent("datadog", { title: "[Recovered] CPU high", body: "back to normal" }, {});
    expect(recovered).toMatchObject({ kind: "resolved", title: "Resolved: CPU high" });
  });

  test("builds the push: pages keep the incident ID and options, resolutions are plain notifications", async () => {
    const page = await parseHookEvent("openstatus", openstatusError, {});
    if (page.kind === "ignore") throw new Error("expected a page");
    const push = hookEventToPush(page, "openstatus", "key-1", { sound: "ringtone_classic", repeat: "30", ack_url: "https://x.example/ack", bogus: "1" });
    expect(push).toMatchObject({
      device_key: "key-1",
      mode: "alarm",
      id: "openstatus-4821-error-1765900800000",
      incident_id: "openstatus-4821-error-1765900800000",
      subtitle: "OpenStatus",
      group: "openstatus",
      sound: "ringtone_classic",
      repeat: "30",
      ack_url: "https://x.example/ack",
    });
    expect((push as Record<string, unknown>).bogus).toBeUndefined();

    const resolved = await parseHookEvent("openstatus", { ...openstatusError, status: "recovered" }, {});
    if (resolved.kind === "ignore") throw new Error("expected a resolution");
    for (const event of [page, resolved]) {
      expect(hookEventToPush(event, "openstatus", "key-1", { group: "staging" }).group).toBe("staging");
    }
    const note = hookEventToPush(resolved, "openstatus", "key-1", { mode: "call", sound: "siren" });
    expect(note).toMatchObject({ mode: "notification", level: "active" });
    expect(note.id).toBeUndefined();
    expect(note.sound).toBeUndefined();
  });
});

describe("POST /hook/:device_key/:platform", () => {
  async function server(extraEnv: Partial<PushEnv> = {}) {
    const store = new MemoryStore();
    const kp = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const env: PushEnv = {
      APNS_KEY_ID: "TESTKEY123",
      APNS_TEAM_ID: "UVTJ336J2D",
      APNS_BUNDLE_ID: "app.capgo.ringops",
      APNS_P8_KEY: toPem((await crypto.subtle.exportKey("pkcs8", kp.privateKey)) as ArrayBuffer),
      ...extraEnv,
    };
    const sent: Array<Record<string, unknown>> = [];
    const fetchFn = (async (_input: string | URL | Request, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body ?? "{}")));
      return new Response("", { status: 200 });
    }) as typeof fetch;
    const handler = createAppHandler({ store, env, fetchFn });
    await handler(
      new Request("http://localhost/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ device_key: "phone", device_token: "apns-tok", device_type: "ios" }),
      }),
    );
    const hook = (path: string, payload: unknown, headers: Record<string, string> = {}) =>
      handler(
        new Request(`http://localhost${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify(payload),
        }),
      );
    return { handler, store, sent, hook };
  }

  test("an OpenStatus error rings the phone and records the incident", async () => {
    const { hook, store, sent } = await server();
    const res = await hook("/hook/phone/openstatus", openstatusError);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { data: { incident_id: string; mode: string } };
    expect(json.data).toMatchObject({ incident_id: "openstatus-4821-error-1765900800000", mode: "alarm" });
    expect(await store.getIncident("openstatus-4821-error-1765900800000")).toMatchObject({ status: "open", device_key: "phone" });
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).toContain("Down: API");
  });

  test("a repeat of an acknowledged incident does not ring again", async () => {
    const { handler, hook, sent } = await server();
    const first = (await (await hook("/hook/phone/alertmanager", alertmanagerFiring)).json()) as { data: { incident_id: string } };
    await handler(new Request(`http://localhost/ack/${first.data.incident_id}`, { method: "POST" }));
    const repeat = await hook("/hook/phone/alertmanager", alertmanagerFiring);
    expect(repeat.status).toBe(200);
    expect(((await repeat.json()) as { message: string }).message).toBe("already acknowledged");
    expect(sent).toHaveLength(1);
  });

  test("ignored events, unknown platforms, wrong methods, and auth", async () => {
    const { handler, hook, sent } = await server();
    const ignored = await hook("/hook/phone/uptime-kuma", { heartbeat: { status: 2 }, monitor: { id: 1 } });
    expect(ignored.status).toBe(200);
    expect(((await ignored.json()) as { message: string }).message).toBe("ignored");
    expect(sent).toHaveLength(0);

    expect((await hook("/hook/phone/pagerduty", {})).status).toBe(404);
    expect((await hook("/hook/phone", {})).status).toBe(404);
    expect((await handler(new Request("http://localhost/hook/phone/openstatus"))).status).toBe(405);
    expect((await hook("/hook/unknown-key/openstatus", openstatusError)).status).toBe(400);

    const locked = await server({ AUTH_TOKEN: "s3cret" });
    expect((await locked.hook("/hook/phone/openstatus", openstatusError)).status).toBe(401);
    expect((await locked.hook("/hook/phone/openstatus?token=s3cret", openstatusError)).status).toBe(200);
    expect((await locked.hook("/hook/phone/openstatus", openstatusError, { authorization: "Bearer s3cret" })).status).toBe(200);
  });
});
