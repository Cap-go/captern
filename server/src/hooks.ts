import type { AlertMode, PushPayloadInput } from "./types";

/**
 * Native webhook adapters for monitoring platforms.
 *
 * `POST /hook/:device_key/:platform` takes the payload a platform sends as-is and turns it
 * into one Captern page. Each adapter is a pure function of the JSON body and the query
 * string, so it can be tested without a network.
 *
 * Firing events ring with the `mode` query option (default `alarm`). Recovery events send a
 * separate plain notification ("Resolved: ..."); they never reuse the incident ID of the
 * page, so a page keeps ringing until someone acknowledges it. `?resolved=ignore` drops
 * recovery events.
 */

export const HOOK_PLATFORMS = ["openstatus", "alertmanager", "grafana", "uptime-kuma", "datadog"] as const;
export type HookPlatform = (typeof HOOK_PLATFORMS)[number];

const PLATFORM_ALIASES: Record<string, HookPlatform> = {
  openstatus: "openstatus",
  alertmanager: "alertmanager",
  prometheus: "alertmanager",
  grafana: "grafana",
  "uptime-kuma": "uptime-kuma",
  uptimekuma: "uptime-kuma",
  kuma: "uptime-kuma",
  datadog: "datadog",
};

export function resolveHookPlatform(raw: string): HookPlatform | null {
  return PLATFORM_ALIASES[raw.trim().toLowerCase()] ?? null;
}

const PLATFORM_LABELS: Record<HookPlatform, string> = {
  openstatus: "OpenStatus",
  alertmanager: "Alertmanager",
  grafana: "Grafana",
  "uptime-kuma": "Uptime Kuma",
  datadog: "Datadog",
};

export type HookEvent =
  | {
      kind: "page";
      /** Stable for one outage, so repeats of the same alert are recognized. */
      incident_id: string;
      mode: AlertMode;
      title: string;
      body: string;
      url?: string;
    }
  | { kind: "resolved"; title: string; body: string; url?: string }
  /** A plain notification that is neither a page nor a recovery, such as a test message. */
  | { kind: "info"; title: string; body: string; url?: string }
  | { kind: "ignore"; reason: string };

export type HookQuery = Record<string, string>;

const MODE_RANK: Record<AlertMode, number> = { notification: 0, alarm: 1, call: 2 };
const MAX_BODY = 900;
const MAX_TITLE = 160;

export function parseMode(raw: unknown): AlertMode | null {
  if (typeof raw !== "string") return null;
  const lower = raw.trim().toLowerCase();
  return lower === "notification" || lower === "alarm" || lower === "call" ? lower : null;
}

function firingMode(query: HookQuery): AlertMode {
  return parseMode(query.mode) ?? "alarm";
}

function str(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\r\n/g, "\n").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

function httpUrl(raw: unknown): string | undefined {
  const value = str(raw);
  if (!value) return undefined;
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:" ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Short, stable hex digest for building incident IDs from opaque keys. */
export async function shortHash(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest).slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

function idPart(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 80);
}

// OpenStatus: Notifications > Webhook. Flat payload, one event per monitor state change.
// { monitor: { id, name, url }, cronTimestamp, status: "degraded" | "error" | "recovered",
//   statusCode?, latency?, errorMessage? }
function openstatus(body: Record<string, unknown>, query: HookQuery): HookEvent {
  const monitor = obj(body.monitor);
  const status = str(body.status).toLowerCase();
  const name = str(monitor.name) || "Monitor";
  const target = str(monitor.url);
  const url = httpUrl(monitor.url);
  const details: string[] = [];
  if (str(body.errorMessage)) details.push(str(body.errorMessage));
  if (str(body.statusCode)) details.push(`HTTP ${str(body.statusCode)}`);
  if (str(body.latency)) details.push(`${str(body.latency)} ms`);
  if (target) details.push(target);

  if (status === "recovered") {
    return { kind: "resolved", title: `Resolved: ${name}`, body: details.join(" · ") || "The monitor is up again.", url };
  }
  if (status !== "error" && status !== "degraded") {
    return { kind: "ignore", reason: `unknown OpenStatus status "${status || "missing"}"` };
  }
  const mode = status === "degraded" ? parseMode(query.degraded) ?? "notification" : firingMode(query);
  const monitorId = str(monitor.id) || idPart(name);
  const stamp = str(body.cronTimestamp) || String(Date.now());
  return {
    kind: "page",
    incident_id: `openstatus-${idPart(monitorId)}-${status}-${idPart(stamp)}`,
    mode,
    title: `${status === "degraded" ? "Degraded" : "Down"}: ${name}`,
    body: details.join(" · ") || (status === "degraded" ? "The monitor is degraded." : "The monitor is failing."),
    url,
  };
}

interface PromAlert {
  status: string;
  labels: Record<string, unknown>;
  annotations: Record<string, unknown>;
  startsAt: string;
  fingerprint: string;
  links: unknown[];
}

function promAlerts(body: Record<string, unknown>): PromAlert[] {
  const list = Array.isArray(body.alerts) ? body.alerts : [];
  return list.map((raw) => {
    const a = obj(raw);
    return {
      status: str(a.status).toLowerCase(),
      labels: obj(a.labels),
      annotations: obj(a.annotations),
      startsAt: str(a.startsAt),
      fingerprint: str(a.fingerprint),
      links: [a.panelURL, a.dashboardURL, a.generatorURL],
    };
  });
}

function alertLine(a: PromAlert): string {
  const summary = str(a.annotations.summary) || str(a.annotations.description) || str(a.annotations.message);
  const name = str(a.labels.alertname);
  const where = str(a.labels.instance) || str(a.labels.job) || str(a.labels.service);
  const head = [name, where].filter(Boolean).join(" on ");
  if (summary && head && !summary.includes(name)) return `${head}: ${summary}`;
  return summary || head || "Alert";
}

// Prometheus Alertmanager webhook_config and Grafana webhook contact point (same shape;
// Grafana adds title, state, message, and per-alert panelURL/dashboardURL).
async function promStyle(
  platform: "alertmanager" | "grafana",
  body: Record<string, unknown>,
  query: HookQuery,
): Promise<HookEvent> {
  const alerts = promAlerts(body);
  const firing = alerts.filter((a) => a.status === "firing");
  const resolved = alerts.filter((a) => a.status === "resolved");
  const commonLabels = obj(body.commonLabels);
  const commonAnnotations = obj(body.commonAnnotations);
  const rawTitle = platform === "grafana" ? str(body.title).replace(/^\[(FIRING|RESOLVED)(:\d+)?\]\s*/i, "") : "";
  const name =
    str(commonAnnotations.summary) ||
    str(commonLabels.alertname) ||
    rawTitle ||
    str(firing[0]?.labels.alertname) ||
    str(resolved[0]?.labels.alertname) ||
    "Alert";

  const pick = (list: PromAlert[]) =>
    list.flatMap((a) => a.links).map(httpUrl).find(Boolean) ?? httpUrl(body.externalURL);

  const describe = (list: PromAlert[]) => {
    const lines = list.slice(0, 6).map(alertLine);
    if (list.length > 6) lines.push(`and ${list.length - 6} more`);
    return lines.join("\n");
  };

  if (firing.length === 0) {
    const status = str(body.status).toLowerCase();
    if (status === "resolved" || resolved.length > 0) {
      const count = resolved.length > 1 ? ` (${resolved.length} alerts)` : "";
      return { kind: "resolved", title: `Resolved: ${name}${count}`, body: describe(resolved) || "All alerts resolved.", url: pick(resolved) };
    }
    return { kind: "ignore", reason: "no firing alerts in the payload" };
  }

  // Per-alert label `ringops_mode` wins over the query option; the strongest mode in the group rings.
  let mode: AlertMode | null = null;
  for (const a of firing) {
    const labelled = parseMode(a.labels.ringops_mode);
    if (labelled && (!mode || MODE_RANK[labelled] > MODE_RANK[mode])) mode = labelled;
  }
  mode ??= parseMode(commonLabels.ringops_mode) ?? firingMode(query);

  // One page per alert group. The ID covers the group and the exact set of firing alerts, so a
  // repeat notification for the same alerts is the same incident, and a new alert pages again.
  const set = firing.map((a) => `${a.fingerprint || JSON.stringify(a.labels)}@${a.startsAt}`).sort().join(",");
  const key = `${str(body.groupKey) || name}|${set}`;
  const count = firing.length > 1 ? ` (${firing.length} alerts)` : "";
  return {
    kind: "page",
    incident_id: `${platform}-${await shortHash(key)}`,
    mode,
    title: `${name}${count}`,
    body: describe(firing),
    url: pick(firing),
  };
}

// Uptime Kuma: Webhook notification, "application/json" body.
// { heartbeat: { status: 0 DOWN | 1 UP | 2 PENDING | 3 MAINTENANCE, msg, time }, monitor: { id, name, url }, msg }
// Test and certificate-expiry notifications send only `msg`.
function uptimeKuma(body: Record<string, unknown>, query: HookQuery): HookEvent {
  const heartbeat = obj(body.heartbeat);
  const monitor = obj(body.monitor);
  const msg = str(body.msg);
  const name = str(monitor.name) || "Monitor";
  const reason = str(heartbeat.msg);
  const url = httpUrl(monitor.url);
  const detail = [reason, str(monitor.url) || str(monitor.hostname)].filter(Boolean).join(" · ");

  if (!body.heartbeat || heartbeat.status === undefined) {
    if (!msg) return { kind: "ignore", reason: "empty Uptime Kuma payload" };
    return { kind: "info", title: "Uptime Kuma", body: msg, url };
  }
  const status = Number(heartbeat.status);
  if (status === 1) {
    return { kind: "resolved", title: `Resolved: ${name}`, body: detail || "The monitor is up again.", url };
  }
  if (status !== 0) {
    return { kind: "ignore", reason: status === 3 ? "monitor in maintenance" : "monitor pending" };
  }
  const stamp = str(heartbeat.time) || String(Date.now());
  return {
    kind: "page",
    incident_id: `kuma-${idPart(str(monitor.id) || name)}-${idPart(stamp)}`,
    mode: firingMode(query),
    title: `Down: ${name}`,
    body: detail || msg || "The monitor is down.",
    url,
  };
}

// Datadog Webhooks integration. Works with the default payload (transition read from the
// "[Triggered] ..." title prefix) and with the recommended Captern payload:
// { "transition": "$ALERT_TRANSITION", "title": "$EVENT_TITLE", "body": "$TEXT_ONLY_MSG",
//   "cycle_key": "$ALERT_CYCLE_KEY", "alert_id": "$ALERT_ID", "priority": "$ALERT_PRIORITY",
//   "link": "$LINK" }
function datadog(body: Record<string, unknown>, query: HookQuery): HookEvent {
  const rawTitle = str(body.title) || str(body.alert_title) || "Datadog alert";
  const prefix = rawTitle.match(/^\[([^\]]+)\]\s*/);
  const transition = (str(body.transition) || str(body.alert_transition) || prefix?.[1] || "Triggered").toLowerCase();
  const name = rawTitle.replace(/^(\[[^\]]+\]\s*)+/, "") || "Datadog alert";
  const text = str(body.body) || str(body.text) || str(body.message);
  const priority = str(body.priority);
  const url = httpUrl(body.link) ?? httpUrl(body.url);
  const detail = [priority, text].filter(Boolean).join(" · ");

  if (transition.includes("recover")) {
    return { kind: "resolved", title: `Resolved: ${name}`, body: detail || "The monitor recovered.", url };
  }
  const warn = transition.includes("warn");
  const mode = warn ? parseMode(query.warn) ?? "notification" : firingMode(query);
  const cycle = str(body.cycle_key) || str(body.alert_cycle_key);
  const fallback = `${str(body.alert_id) || name}-${str(body.id) || str(body.date) || Date.now()}`;
  return {
    kind: "page",
    incident_id: `datadog-${idPart(cycle || fallback)}${warn ? "-warn" : ""}`,
    mode,
    title: name,
    body: detail || transition,
    url,
  };
}

export async function parseHookEvent(
  platform: HookPlatform,
  body: Record<string, unknown>,
  query: HookQuery,
): Promise<HookEvent> {
  let event: HookEvent;
  switch (platform) {
    case "openstatus":
      event = openstatus(body, query);
      break;
    case "alertmanager":
    case "grafana":
      event = await promStyle(platform, body, query);
      break;
    case "uptime-kuma":
      event = uptimeKuma(body, query);
      break;
    case "datadog":
      event = datadog(body, query);
      break;
  }
  if (event.kind === "ignore") return event;
  if (event.kind === "resolved" && query.resolved?.toLowerCase() === "ignore") {
    return { kind: "ignore", reason: "resolved events are ignored (resolved=ignore)" };
  }
  return { ...event, title: clip(event.title, MAX_TITLE), body: clip(event.body, MAX_BODY) };
}

/** Query options a hook URL may set on the page it sends, on top of the mode. */
const PASSTHROUGH = ["auto_upgrade", "upgrade_after", "upgrade_to", "sound", "volume", "level", "repeat", "snooze", "ack_url", "caller", "tts", "icon"] as const;

export function hookEventToPush(
  event: Exclude<HookEvent, { kind: "ignore" }>,
  platform: HookPlatform,
  deviceKey: string,
  query: HookQuery,
): PushPayloadInput {
  const base: PushPayloadInput = {
    device_key: deviceKey,
    title: event.title,
    body: event.body,
    subtitle: PLATFORM_LABELS[platform],
    auto_upgrade: false,
    group: query.group?.trim() || platform,
    url: event.url,
  };
  if (event.kind !== "page") {
    return { ...base, mode: "notification", level: "active" };
  }
  const page: PushPayloadInput = { ...base, mode: event.mode, id: event.incident_id, incident_id: event.incident_id };
  for (const key of PASSTHROUGH) {
    const value = query[key];
    if (value !== undefined && value !== "") (page as Record<string, unknown>)[key] = value;
  }
  return page;
}
