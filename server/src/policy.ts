import { validAgentUrl } from "./agent";
import type { Config, Policy } from "./team-types";
import { parseHookEvent, resolveHookPlatform } from "./hooks";

export interface Page {
  group: string;
  event: string;
  title: string;
  body: string;
  resolved: boolean;
  info: boolean;
  time: number;
}

export function validConfig(c: Config) {
  const label = (v: string) => typeof v === "string" && v.trim().length > 0 && v.length <= 60;
  return (
    Array.isArray(c.members) &&
    c.members.length >= 1 &&
    c.members.length <= 10 &&
    c.members.every((m) => label(m.name) && typeof m.key === "string" && /^[\w-]{6,128}$/.test(m.key)) &&
    new Set(c.members.map((m) => m.key)).size === c.members.length &&
    Array.isArray(c.policies) &&
    c.policies.length >= 1 &&
    c.policies.length <= 3 &&
    new Set(c.policies.map((p) => p.token)).size === c.policies.length &&
    c.policies.every(
      (p) =>
        label(p.name) &&
        /^[a-f0-9]{32}$/.test(p.token) &&
        (p.responseSeconds === undefined ||
          (Number.isInteger(p.responseSeconds) && p.responseSeconds >= 15 && p.responseSeconds <= 86400)) &&
        (p.agentUrl === undefined || p.agentUrl === "" || validAgentUrl(p.agentUrl)) &&
        (p.stopOnFix === undefined || (typeof p.stopOnFix === "boolean" && (!p.stopOnFix || !!p.agentUrl))) &&
        typeof p.weekly === "boolean" &&
        Array.isArray(p.steps) &&
        p.steps.length >= 1 &&
        p.steps.length <= 10 &&
        p.steps.every(
          (s, i) =>
            Number.isInteger(s.target) &&
            s.target >= 0 &&
            s.target < c.members.length &&
            ["notification", "alarm", "call"].includes(s.mode) &&
            Number.isInteger(s.delay) &&
            (i === 0 ? s.delay === 0 : s.delay >= 15 && s.delay <= 3600),
        ),
    ) &&
    typeof c.slack === "string" &&
    (!c.slack || /^https:\/\/hooks\.slack\.com\/services\/[\w-]+\/[\w-]+\/[\w-]+$/.test(c.slack))
  );
}

// Monday 00:00 UTC. Freeze the rotation for the life of an incident.
export function plan(c: Config, p: Policy, now: number) {
  const offset = p.weekly ? Math.floor((now - Date.UTC(1970, 0, 5)) / 604800000) % c.members.length : 0;
  return p.steps.map((s) => ({ ...s, ...c.members[(s.target + offset) % c.members.length] }));
}

export async function parsePage(platform: string, body: Record<string, unknown>): Promise<Page | null> {
  const string = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");
  if (platform === "push") {
    const id = string(body.incident_id) || crypto.randomUUID();
    if (body.status === "resolved" ? !body.incident_id : !string(body.title) && !string(body.body))
      throw new Error("Missing fields");
    return {
      group: "push:" + id,
      event: id,
      title: string(body.title).slice(0, 160) || "Captern",
      body: string(body.body).slice(0, 800),
      resolved: body.status === "resolved",
      info: false,
      time: 0,
    };
  }
  const provider = resolveHookPlatform(platform);
  if (!provider) throw new Error("Unknown provider");
  const e = await parseHookEvent(provider, body, {});
  if (e.kind === "ignore") return null;
  const monitor = body.monitor as { id?: unknown; name?: unknown; url?: unknown } | undefined;
  const key =
    string(monitor?.id) ||
    string(monitor?.url) ||
    string(monitor?.name) ||
    string(body.groupKey) ||
    string(body.cycle_key) ||
    string(body.alert_cycle_key) ||
    string(body.alert_id) ||
    e.title.replace(/^(Resolved|Down|Degraded|Up): /, "").replace(/ \(\d+\)$/, "");
  const stamp = string(body.cronTimestamp);
  const time = Number(stamp) || Date.parse(stamp) || 0;
  return {
    group: provider + ":" + key,
    event: e.kind === "page" ? e.incident_id : crypto.randomUUID(),
    resolved: e.kind === "resolved",
    info: e.kind === "info" || (provider === "openstatus" && body.status === "degraded"),
    title: e.title,
    body: e.body,
    time,
  };
}
