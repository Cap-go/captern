import { deviceStreams, type DeviceStream } from "./device-stream";
import { account, authenticate, customer, legacySite, site } from "./accounts";
import { manageAccounts } from "./admin";
import { dispatchAgent, parseReport, type AgentReport } from "./agent";
import { DurableObject } from "cloudflare:workers";
import { applyBilling, checkout, teamAccess, validSignature } from "./billing";
import { Escalations } from "./escalation";
import type { Config } from "./team-types";
import { parsePage, validConfig, type Page } from "./policy";
import { createAppHandler, parseRequestBody } from "./router";
import { CloudflareStore } from "./store/cloudflare";
import { pushViaHandler } from "./testrun";
import type { PushEnv } from "./types";

export interface TeamEnv extends PushEnv {
  STREAMS: DurableObjectNamespace<DeviceStream>;
  TEAMS: DurableObjectNamespace<RingOpsTeam>;
  RINGOPS_DB: D1Database;
  STRIPE_WEBHOOK_SECRET: string;
  EMAIL: SendEmail;
}

const response = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization,content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    },
  });
const error = (message: string, status = 400) => response({ message }, status);
const mask = (config: Config) => ({
  policies: config.policies.map(({ name, token, weekly, steps, responseSeconds, stopOnFix, agentUrl }) => ({
    name,
    token,
    weekly,
    steps,
    responseSeconds,
    stopOnFix,
    agentUrl: agentUrl ? "unchanged" : "",
  })),
  members: config.members.map((m) => ({ name: m.name, key: "" })),
  slack: "",
  hasSlack: !!config.slack,
});

export class RingOpsTeam extends DurableObject<TeamEnv> {
  private runs: Escalations;
  private sql: SqlStorage;
  constructor(ctx: DurableObjectState, env: TeamEnv) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY, config TEXT)");
    this.runs = new Escalations((sql, ...args) => this.sql.exec(sql, ...args).toArray());
  }
  async view(token: string) {
    if (!token || token !== (await this.ctx.storage.get("viewer"))) return error("Invalid viewer key", 403);
    return response({ history: this.runs.history(Date.now()) });
  }
  private config(): Config {
    const row = this.sql.exec("SELECT config FROM settings WHERE id=1").toArray()[0];
    return row ? JSON.parse(String(row.config)) : { members: [], policies: [], slack: "" };
  }
  async manage(action: string, input: Record<string, unknown>) {
    if (action === "viewer") {
      const token = crypto.randomUUID().replaceAll("-", "");
      await this.ctx.storage.put("viewer", token);
      return response({ token });
    }
    const old = this.config();
    if (action === "save") {
      const c = input.config as Config;
      if (!c || !Array.isArray(c.members) || !Array.isArray(c.policies)) return error("Missing settings");
      try {
        c.members = c.members.map((m, i) => ({ name: m.name, key: m.key || old.members[i]?.key }));
        for (const p of c.policies) {
          if (p.agentUrl === "unchanged") {
            const saved = old.policies.find((prev) => prev.token === p.token);
            if (!saved?.agentUrl) return error("Re-enter the agent URL after rotating the policy key.");
            p.agentUrl = saved.agentUrl;
          }
        }
        if (c.slack === "unchanged") c.slack = old.slack;
        if (!validConfig(c))
          return error("Check names, distinct device keys, steps, response target and webhook URLs.");
      } catch {
        return error("Invalid settings");
      }
      const store = new CloudflareStore(this.env.RINGOPS_DB);
      for (const m of c.members) {
        if (!(await store.getDevice(m.key)))
          return error("Unregistered phone. Check the device key for " + m.name);
      }
      for (const previous of old.policies) {
        const updated = c.policies.find((p) => p.token === previous.token);
        if (
          previous.agentUrl &&
          (updated?.agentUrl !== previous.agentUrl || (previous.stopOnFix && !updated?.stopOnFix))
        )
          this.runs.revokeAgent(previous.token);
      }
      this.sql.exec("INSERT OR REPLACE INTO settings VALUES (1,?)", JSON.stringify(c));
    }
    if (action === "cancel") this.runs.cancel(String(input.id));
    if (action === "clear") {
      this.sql.exec("DELETE FROM settings");
      this.sql.exec("DELETE FROM runs");
      this.sql.exec("DELETE FROM recovered");
      await this.ctx.storage.delete("viewer");
    }
    return response({ config: mask(this.config()), history: this.runs.history(Date.now()) });
  }
  async receive(workspace: string, token: string, page: Page) {
    const c = this.config();
    const policy = c.policies.find((p) => p.token === token);
    if (!policy) return error("Unknown policy", 404);
    const message = this.runs.receive(workspace, c, policy, page, Date.now());
    await this.arm();
    return response({ code: 200, message });
  }
  async agentReport(run: string, token: string, report: AgentReport) {
    return this.runs.report(run, token, report, Date.now())
      ? response({ recorded: true })
      : error("Invalid, expired or closed task", 403);
  }
  async receipt(run: string, attempt: string, key: string) {
    return this.runs.receipt(run, attempt, key)
      ? response({ code: 200, message: "recorded" })
      : error("No matching page", 404);
  }
  async acknowledge(run: string, attempt: string, key: string) {
    if (!this.runs.acknowledge(run, attempt, key)) return error("No matching page", 404);
    this.ctx.waitUntil(this.notify("Incident acknowledged. Further escalation stopped.").catch(() => {}));
    return response({ code: 200, message: "acknowledged" });
  }
  private async notify(message: string) {
    const url = this.config().slack;
    if (url)
      await fetch(url, {
        method: "POST",
        redirect: "manual",
        signal: AbortSignal.timeout(4000),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ blocks: [{ type: "section", text: { type: "plain_text", text: message } }] }),
      });
  }
  private async arm() {
    const alarm = await this.ctx.storage.getAlarm();
    const next = this.runs.next(Date.now());
    if (next !== null && (alarm === null || next < alarm)) await this.ctx.storage.setAlarm(next);
  }
  async alarm() {
    // Re-arm before outbound requests, so an interrupted delivery can be retried.
    await this.ctx.storage.setAlarm(Date.now() + 60000);
    const handler = createAppHandler({
      streamHub: deviceStreams(this.env.STREAMS),
      teamDelivery: true,
      env: this.env,
      fetchFn: ((url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(10000) })) as typeof fetch,
      store: new CloudflareStore(this.env.RINGOPS_DB),
    });
    try {
      for (let i = 0; i < 8; i++) {
        if (
          !(await this.runs.tick(Date.now(), pushViaHandler(handler, this.env), (msg) => this.notify(msg), {
            waitUntil: (work) => this.ctx.waitUntil(work),
            send: async (token, task) => {
              const url = this.config().policies.find((p) => p.token === token)?.agentUrl;
              return url ? dispatchAgent(url, task) : false;
            },
          }))
        )
          break;
      }
    } finally {
      const next = this.runs.next(Date.now());
      if (next === null) await this.ctx.storage.deleteAlarm();
      else await this.ctx.storage.setAlarm(next);
    }
  }
}

export async function teamRequest(request: Request, env: TeamEnv): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname;
  const team = (id: string) => env.TEAMS.get(env.TEAMS.idFromName(id));
  if (path === "/team/agent") {
    if (request.method !== "POST") return error("Expected POST", 405);
    const auth = request.headers
      .get("authorization")
      ?.match(/^Bearer ([a-f0-9]{64})\.([a-f0-9-]{36})\.([a-f0-9]{32})$/);
    if (!auth) return error("Missing task token", 401);
    const report = parseReport(await parseRequestBody(request));
    if (!report) return error("Expected working, fixed or failed and a summary up to 500 characters.");
    if ((await teamAccess(env.RINGOPS_DB, auth[1])).until <= Date.now()) return error("Team inactive", 402);
    return team(auth[1]).agentReport(auth[2], auth[3], report);
  }
  if (path === "/team/stripe") {
    if (request.method !== "POST") return error("Expected POST", 405);
    const raw = await request.text();
    if (
      !(await validSignature(
        raw,
        request.headers.get("stripe-signature") || "",
        env.STRIPE_WEBHOOK_SECRET,
        Date.now(),
      ))
    )
      return error("Invalid signature", 400);
    await applyBilling(env.RINGOPS_DB, JSON.parse(raw));
    return response({ received: true });
  }
  if (path === "/team" || path === "/team/auth") {
    const origin = request.headers.get("origin");
    if (origin && origin !== site && origin !== legacySite && origin !== "https://www.captern.app")
      return error("Invalid origin", 403);
    const result = await dashboard();
    const headers = new Headers(result.headers);
    headers.set("Access-Control-Allow-Origin", origin || site);
    headers.set("Access-Control-Allow-Credentials", "true");
    headers.set("Vary", "Origin");
    headers.set("Cache-Control", "no-store");
    return new Response(result.body, { status: result.status, headers });
  }
  async function dashboard() {
    if (request.method === "OPTIONS") return response({});
    if (request.method !== "POST") return error("Expected POST", 405);
    if (path === "/team/auth") return authenticate(request, env.RINGOPS_DB, env.EMAIL);
    const viewer = request.headers.get("authorization")?.match(/^Bearer view_([a-f0-9]{64})_([a-f0-9]{32})$/);
    if (viewer) {
      const { action = "read" } = await parseRequestBody(request);
      if (action !== "read") return error("Viewer keys only allow reading incidents.", 403);
      if ((await teamAccess(env.RINGOPS_DB, viewer[1])).until <= Date.now())
        return error("Team inactive", 402);
      return team(viewer[1]).view(viewer[2]);
    }
    // Old admin keys may link their workspace through /team/auth only.
    const workspace = await account(request, env.RINGOPS_DB);
    if (!workspace || request.headers.has("authorization")) return error("Sign in with your email.", 401);
    const owner = await customer(env.RINGOPS_DB, workspace);
    if (!owner) return error("Link this existing workspace to your account.", 403);
    const verified = owner.verified_at > 0;
    const input = await parseRequestBody(request);
    const action = String(input.action ?? "read");
    if (action.startsWith("admin-")) {
      if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
        return error("Expected JSON.", 415);
      return manageAccounts(env.RINGOPS_DB, workspace, input);
    }
    const access = await teamAccess(env.RINGOPS_DB, workspace);
    const { until } = access;
    if (action === "billing") return response({ workspace, ...access, email: owner.email, verified });
    if (action === "checkout") {
      const result = checkout(workspace, input.interval, verified, until);
      return result ? response(result) : error("Choose monthly or annual billing.");
    }
    if (until <= Date.now() && action !== "clear") return error("Team subscription required", 402);
    if (!["read", "save", "cancel", "clear", "viewer"].includes(action)) return error("Unknown action");
    return team(workspace).manage(action, input);
  }
  const ack = path.match(/^\/(ack|receipt)\/rt_([a-f0-9-]{36})_([a-f0-9-]{36})_([a-f0-9]{64})$/);
  if (ack) {
    if (request.method !== "POST") return error("Use the team dashboard", 403);
    const body = await parseRequestBody(request);
    const stub = team(ack[4]);
    return ack[1] === "receipt"
      ? stub.receipt(ack[3], ack[2], String(body.device_key ?? ""))
      : stub.acknowledge(ack[3], ack[2], String(body.acked_by ?? ""));
  }
  if (!path.startsWith("/hook/team_") && path !== "/push") return null;
  if (!["POST", "PUT"].includes(request.method)) return null;
  const body = await parseRequestBody(path === "/push" ? request.clone() : request);
  if (path === "/push" && !String(body.device_key).startsWith("team_")) return null;
  const match = (path === "/push" ? "/hook/" + body.device_key + "/push" : path).match(
    /^\/hook\/team_([a-f0-9]{64})_([a-f0-9]{32})\/([\w-]+)$/,
  );
  if (!match) return error("Invalid team route");
  const [, workspace, token, provider] = match;
  if ((await teamAccess(env.RINGOPS_DB, workspace)).until <= Date.now())
    return error("No active team policy", 402);
  try {
    const page = await parsePage(provider, body);
    if (!page) return response({ code: 200, message: "ignored" });
    if (page.group.length > 600 || page.event.length > 600) return error("Identifier too long");
    return team(workspace).receive(workspace, token, page);
  } catch {
    return error("Invalid team payload");
  }
}
