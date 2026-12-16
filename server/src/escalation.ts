import type { AgentReport, AgentTask } from "./agent";
import type { Config, Policy } from "./team-types";
import { plan, type Page } from "./policy";
import type { PushExecutor } from "./testrun";

type Query = (sql: string, ...args: (string | number | null)[]) => Record<string, unknown>[];
const retention = 30 * 86400000;
interface Run {
  id: string;
  workspace: string;
  page: Page;
  policy: string;
  steps: ReturnType<typeof plan>;
  attempts: { id: string; name: string; mode: string; at: number; status: string; delivered?: boolean }[];
  state: "open" | "exhausted" | "acknowledged" | "resolved" | "cancelled";
  created: number;
  respondBy?: number;
  agent?: {
    token: string;
    policyToken: string;
    stopOnFix: boolean;
    delivery: "queued" | "sending" | "accepted" | "failed";
    reports: (AgentReport & { at: number })[];
  };
  closedBy?: string;
  closedAt?: number;
}

// Each workspace owns its own SQLite database. All state transitions are synchronous;
// never write a stale copy after awaiting a push provider.
export class Escalations {
  constructor(private query: Query) {
    query(
      "CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, source TEXT, event TEXT, created INTEGER, due INTEGER, data TEXT)",
    );
    query("CREATE TABLE IF NOT EXISTS recovered(source TEXT PRIMARY KEY,stamp INTEGER,expires INTEGER)");
    query("CREATE INDEX IF NOT EXISTS due_idx ON runs(due)");
    query("CREATE INDEX IF NOT EXISTS source_idx ON runs(source,created)");
    query("CREATE INDEX IF NOT EXISTS event_idx ON runs(event)");
    query("CREATE INDEX IF NOT EXISTS created_idx ON runs(created)");
  }
  private read(sql: string, ...args: (string | number)[]): Run | undefined {
    const row = this.query(sql, ...args)[0];
    return row && JSON.parse(String(row.data));
  }
  private update(run: Run, due: number | null) {
    this.query("UPDATE runs SET data=?,due=? WHERE id=?", JSON.stringify(run), due, run.id);
  }
  private stop(run: Run, state: Run["state"], by?: string) {
    run.state = state;
    run.closedAt = Date.now();
    run.closedBy = by;
    run.steps = [];
    run.page.body = "";
    this.update(run, null);
  }
  receive(workspace: string, config: Config, policy: Policy, page: Page, now: number) {
    const source = JSON.stringify([policy.token, page.group, page.info]);
    if (
      page.time &&
      this.query("SELECT 1 FROM recovered WHERE source=? AND stamp>=?", source, page.time).length
    )
      return "stale";
    const current = this.read(
      "SELECT data FROM runs WHERE source=? ORDER BY created DESC,rowid DESC LIMIT 1",
      source,
    );
    if (current && page.time && current.page.time > page.time) return "stale";
    if (page.resolved) {
      for (const row of this.query("SELECT data FROM runs WHERE source=? AND due IS NOT NULL", source)) {
        this.stop(JSON.parse(String(row.data)), "resolved");
      }
      if (current?.state === "exhausted") this.stop(current, "resolved");
      if (current) {
        this.query("UPDATE runs SET source=? WHERE source=?", "closed:" + current.id, source);
        if (page.time)
          this.query(
            "INSERT OR REPLACE INTO recovered(source,stamp,expires) VALUES (?,?,?)",
            source,
            page.time,
            now + retention,
          );
      }
      return "resolved";
    }
    if (
      this.query("SELECT 1 FROM runs WHERE event=? LIMIT 1", JSON.stringify([policy.token, page.event]))
        .length
    )
      return "duplicate";
    // Group noisy retries without silencing a later outage if recovery was lost.
    if (
      current &&
      !page.info &&
      current.state === "open" &&
      (page.group.startsWith("openstatus:") || page.group.startsWith("uptime-kuma:"))
    )
      return "duplicate";
    const steps = plan(config, policy, now);
    if (page.info) {
      steps.splice(1);
      steps[0].mode = "notification";
    }
    const run: Run = {
      id: crypto.randomUUID(),
      workspace,
      page,
      policy: policy.name,
      steps,
      attempts: [],
      state: "open",
      created: now,
      respondBy: page.info ? undefined : now + (policy.responseSeconds ?? 300) * 1000,
      agent:
        policy.agentUrl && !page.info
          ? {
              token: crypto.randomUUID().replaceAll("-", ""),
              policyToken: policy.token,
              stopOnFix: policy.stopOnFix === true,
              delivery: "queued",
              reports: [],
            }
          : undefined,
    };
    this.query(
      "INSERT INTO runs VALUES (?,?,?,?,?,?)",
      run.id,
      source,
      JSON.stringify([policy.token, page.event]),
      now,
      now,
      JSON.stringify(run),
    );
    return "queued";
  }
  // Launch alongside the first human page. A callback can arrive before HTTP returns.
  private async startAgent(run: Run, send: (policy: string, task: AgentTask) => Promise<boolean>) {
    const agent = run.agent!;
    const accepted = await send(agent.policyToken, {
      event: "incident.opened",
      incident_id: run.id,
      title: run.page.title,
      body: run.page.body,
      policy: run.policy,
      created_at: new Date(run.created).toISOString(),
      respond_by: new Date(run.respondBy!).toISOString(),
      callback: {
        url: "https://api.ringops.link/team/agent",
        token: [run.workspace, run.id, agent.token].join("."),
        expires_at: new Date(run.created + 86400000).toISOString(),
      },
    }).catch(() => false);
    const fresh = this.read("SELECT data FROM runs WHERE id=?", run.id);
    if (!fresh?.agent) return;
    fresh.agent.delivery = accepted ? "accepted" : "failed";
    this.query("UPDATE runs SET data=? WHERE id=?", JSON.stringify(fresh), fresh.id);
  }
  report(id: string, token: string, report: AgentReport, now: number) {
    const run = this.read("SELECT data FROM runs WHERE id=?", id);
    const agent = run?.agent;
    if (
      !run ||
      !agent ||
      !token ||
      agent.token !== token ||
      now >= run.created + 86400000 ||
      agent.delivery === "queued" ||
      run.state === "cancelled"
    )
      return false;
    const previous = agent.reports.at(-1);
    if (report.summary.includes(token)) return false;
    if (previous?.status === report.status && previous.summary === report.summary) return true;
    if (previous && previous.status !== "working") return false;
    if (agent.reports.length >= 10 && report.status === "working") return false;
    agent.reports.push({ ...report, at: now });
    if (report.status === "fixed" && agent.stopOnFix && ["open", "exhausted"].includes(run.state)) {
      this.stop(run, "resolved", "Agent");
    } else {
      this.query("UPDATE runs SET data=? WHERE id=?", JSON.stringify(run), run.id);
    }
    return true;
  }
  revokeAgent(policyToken: string) {
    this.query(
      `UPDATE runs SET data=json_set(data,'$.agent.token','', '$.agent.delivery',
         CASE WHEN json_extract(data,'$.agent.delivery')='queued' THEN 'failed'
              ELSE json_extract(data,'$.agent.delivery') END)
       WHERE created>? AND json_extract(data,'$.agent.policyToken')=?`,
      Date.now() - 86400000,
      policyToken,
    );
  }
  receipt(runId: string, attemptId: string, key: string) {
    const run = this.read("SELECT data FROM runs WHERE id=?", runId);
    if (!run) return false;
    const i = run.attempts.findIndex((a) => a.id === attemptId);
    if (i < 0 || !key || run.steps[i]?.key !== key) return false;
    run.attempts[i].delivered = true;
    this.query("UPDATE runs SET data=? WHERE id=?", JSON.stringify(run), run.id);
    return true;
  }
  acknowledge(runId: string, attemptId: string, key: string) {
    const run = this.read("SELECT data FROM runs WHERE id=?", runId);
    if (!run) return false;
    const i = run.attempts.findIndex((a) => a.id === attemptId);
    if (i < 0 || !key || run.steps[i]?.key !== key) return false;
    this.stop(run, "acknowledged", run.steps[i].name);
    return true;
  }
  cancel(id: string) {
    const run = this.read("SELECT data FROM runs WHERE id=?", id);
    if (run && ["open", "exhausted"].includes(run.state)) this.stop(run, "cancelled");
  }
  history(now: number) {
    return this.query(
      "SELECT data,due FROM runs WHERE created>? ORDER BY created DESC LIMIT 100",
      now - retention,
    ).map((row) => {
      const r: Run = JSON.parse(String(row.data));
      return {
        id: r.id,
        title: r.page.title,
        informational: r.page.info,
        respondBy: r.respondBy,
        nextAt: r.attempts.at(-1)?.status === "sending" ? null : row.due,
        agent: r.agent && {
          delivery:
            r.agent.delivery === "sending" && now - (r.attempts[0]?.at ?? now) > 60000
              ? "unconfirmed"
              : r.agent.delivery,
          reports: r.agent.reports,
        },
        policy: r.policy,
        state: r.state,
        created: r.created,
        closedBy: r.closedBy,
        closedAt: r.closedAt,
        attempts: r.attempts.map(({ name, mode, status, at, delivered }) => ({
          name,
          mode,
          status: delivered ? "delivered" : status,
          at,
        })),
      };
    });
  }
  next(now: number) {
    this.query("DELETE FROM runs WHERE created<=?", now - retention);
    this.query("DELETE FROM recovered WHERE expires<=?", now);
    return this.query(
      "SELECT min(t) AS t FROM (SELECT min(due) AS t FROM runs UNION ALL SELECT min(created)+? FROM runs UNION ALL SELECT min(expires) FROM recovered)",
      retention,
    )[0].t as number | null;
  }
  async tick(
    now: number,
    send: PushExecutor,
    notify: (message: string) => Promise<void>,
    agent?: {
      send: (policy: string, task: AgentTask) => Promise<boolean>;
      waitUntil: (work: Promise<void>) => void;
    },
  ) {
    const run = this.read("SELECT data FROM runs WHERE due<=? ORDER BY due LIMIT 1", now);
    if (!run) return false;
    const last = run.attempts.at(-1);
    const retry = last?.status === "sending";
    const index = run.attempts.length - (retry ? 1 : 0);
    const step = run.steps[index];
    const id = retry ? last.id : crypto.randomUUID();
    if (!retry) run.attempts.push({ id, name: step.name, mode: step.mode, at: now, status: "sending" });
    const launch = agent && run.agent?.delivery === "queued";
    if (launch) run.agent!.delivery = "sending";

    this.update(run, now + 60000);
    if (launch) agent.waitUntil(this.startAgent(run, agent.send));
    // APNs only uses the first 64 characters as the collapse identifier.
    const incident_id = "rt_" + id + "_" + run.id + "_" + run.workspace;
    const result = await send({
      device_key: step.key,
      incident_id,
      id: incident_id,
      title: run.page.title,
      body: run.page.body,
      mode: step.mode,
      caller: run.policy,
      group: run.policy,
    }).catch(() => ({ ok: false }));
    const fresh = this.read("SELECT data FROM runs WHERE id=?", run.id);
    if (!fresh || fresh.state !== "open" || fresh.attempts.at(-1)?.id !== id) return true;
    fresh.attempts[index].status = result.ok ? "sent" : "failed";
    const next = fresh.steps[index + 1];
    if (!next) {
      fresh.state = "exhausted";
      fresh.page.body = "";
    }
    this.update(fresh, next ? Date.now() + (result.ok ? next.delay * 1000 : 0) : null);
    await notify(
      `${fresh.policy} · ${fresh.page.title} · ${step.mode} to ${step.name} · ${fresh.attempts[index].status}`,
    ).catch(() => {});
    return true;
  }
}
