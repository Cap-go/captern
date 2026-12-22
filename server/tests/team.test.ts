import { dispatchAgent, parseReport, validAgentUrl, type AgentTask } from "../src/agent";
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { applyBilling, checkout, paidThrough, validSignature } from "../src/billing";
import { Escalations } from "../src/escalation";
import { validConfig, parsePage, plan } from "../src/policy";
import type { Config } from "../src/team-types";

const workspace = "a".repeat(64);
const config: Config = {
  members: [
    { name: "A", key: "device-a" },
    { name: "B", key: "device-b" },
  ],
  slack: "",
  policies: [
    {
      name: "Prod",
      weekly: false,
      token: "b".repeat(32),
      steps: [
        { target: 0, delay: 0, mode: "notification" },
        { target: 1, delay: 60, mode: "alarm" },
      ],
    },
  ],
};
const policy = config.policies[0];
function engine() {
  const db = new Database(":memory:");
  return new Escalations((sql, ...args) => db.query(sql).all(...args) as Record<string, unknown>[]);
}
const event = async (status = "error", cronTimestamp = 100) =>
  (await parsePage("openstatus", { status, monitor: { id: 123, name: "API" }, cronTimestamp }))!;
const ok = async () => ({ ok: true, error: null });
const silent = async () => {};
test("policy limits and rotation across Monday UTC", () => {
  expect(validConfig(config)).toBeTrue();
  expect(validConfig({ ...config, policies: Array(4).fill(policy) })).toBeFalse();
  expect(validConfig({ ...config, members: Array(11).fill(config.members[0]) })).toBeFalse();
  expect(validConfig({ ...config, slack: "https://example.com/" })).toBeFalse();
  expect(
    validConfig({
      ...config,
      policies: [{ ...policy, steps: [policy.steps[0], { ...policy.steps[1], delay: 0 }] }],
    }),
  ).toBeFalse();
  const monday = Date.UTC(2026, 11, 14);
  const rotate = (time: number) => plan(config, { ...policy, weekly: true }, time)[0].name;
  expect(rotate(monday - 1)).not.toBe(rotate(monday));
  expect(rotate(monday)).toBe(rotate(monday + 6 * 86400000));
});
test("receipt alone never stops escalation, one matching ack does", async () => {
  const e = engine(),
    now = Date.now();
  expect(e.receive(workspace, config, policy, await event(), now)).toBe("queued");
  let id = "";
  await e.tick(
    now,
    async (p) => {
      id = p.incident_id!;
      expect(p.device_key).toBe("device-a");
      return ok();
    },
    silent,
  );
  const [, attempt, run, team] = id.split("_");
  expect(team).toBe(workspace);
  expect(e.receipt(run, attempt, "device-a")).toBeTrue();
  expect(e.acknowledge(run, attempt, "device-b")).toBeFalse();
  expect(await e.tick(now + 30000, ok, silent)).toBeFalse();
  expect(
    await e.tick(
      now + 61000,
      async (p) => {
        expect(p.mode).toBe("alarm");
        expect(p.device_key).toBe("device-b");
        return ok();
      },
      silent,
    ),
  ).toBeTrue();
  expect(e.acknowledge(run, attempt, "device-a")).toBeTrue();
  expect(e.history(now)[0].closedBy).toBe("A");
  expect(JSON.stringify(e.history(now))).not.toContain("device-a");
  expect(e.receive(workspace, config, policy, await event(), now + 1)).toBe("duplicate");
  e.receive(workspace, config, policy, await event("recovered", 101), now + 2);
  expect(e.receive(workspace, config, policy, await event("error", 102), now + 3)).toBe("queued");
});
test("acknowledgement while provider request is in flight cannot be overwritten", async () => {
  const e = engine(),
    now = Date.now();
  e.receive(workspace, config, policy, await event(), now);
  await e.tick(
    now,
    async (p) => {
      const [, attempt, run] = p.incident_id!.split("_");
      expect(e.acknowledge(run, attempt, "device-a")).toBeTrue();
      return ok();
    },
    silent,
  );
  expect(await e.tick(now + 90000, ok, silent)).toBeFalse();
  expect(e.history(now)[0].state).toBe("acknowledged");
});
test("recovery cancels queued steps only for the matching policy", async () => {
  const e = engine(),
    now = Date.now();
  const page = await event();
  e.receive(workspace, config, policy, page, now);
  e.receive(workspace, config, { ...policy, token: "d".repeat(32) }, page, now);
  expect(e.receive(workspace, config, policy, await event("recovered", 99), now)).toBe("stale");
  e.receive(workspace, config, policy, await event("recovered", 101), now);
  expect(await e.tick(now, ok, silent)).toBeTrue();
  expect(await e.tick(now, ok, silent)).toBeFalse();
  expect(
    e
      .history(now)
      .map((x) => x.state)
      .sort(),
  ).toEqual(["open", "resolved"]);
  expect(e.next(now + 31 * 86400000)).toBeNull();
});
test("downstream failure advances without waiting and exhausted run does not loop", async () => {
  const e = engine(),
    now = Date.now();
  e.receive(workspace, config, policy, await event(), now);
  await e.tick(
    now,
    async () => {
      throw new Error("offline");
    },
    silent,
  );
  expect(await e.tick(Date.now(), ok, silent)).toBeTrue();
  expect(await e.tick(now + 90000, ok, silent)).toBeFalse();
  expect(e.history(now)[0].attempts.map((t) => t.status)).toEqual(["failed", "sent"]);
});
test("degraded uses only one quiet notification and does not block a down event", async () => {
  const e = engine(),
    now = Date.now();
  e.receive(workspace, config, policy, await event("degraded"), now);
  await e.tick(
    now,
    async (p) => {
      expect(p.mode).toBe("notification");
      return ok();
    },
    silent,
  );
  expect(await e.tick(now + 90000, ok, silent)).toBeFalse();
  expect(e.receive(workspace, config, policy, await event(), now + 1)).toBe("queued");
});
test("Stripe signature requires an exact body and recent timestamp", async () => {
  const t = Math.floor(Date.now() / 1000),
    raw = '{"type":"invoice.paid"}';
  const sig = createHmac("sha256", "fixture")
    .update(t + "." + raw)
    .digest("hex");
  const h = "t=" + t + ",v1=" + sig;
  expect(await validSignature(raw, h, "fixture", Date.now())).toBeTrue();
  expect(await validSignature(raw + " ", h, "fixture", Date.now())).toBeFalse();
  expect(await validSignature(raw, h, "fixture", Date.now() + 301000)).toBeFalse();
});
test("checkout requires verification only when starting a new paid plan", () => {
  for (const interval of ["month", "year"]) {
    expect(checkout(workspace, interval, false, 0)).toEqual({ verificationRequired: true });
    expect(checkout(workspace, interval, false, Date.now() + 60000)).toEqual({ active: true });
    const result = checkout(workspace, interval, true, 0);
    const url = new URL(result!.url!);
    expect(url.origin).toBe("https://buy.stripe.com");
    expect(url.searchParams.get("client_reference_id")).toBe("ro_" + workspace);
  }
  expect(checkout(workspace, "month", true, 0)).not.toEqual(checkout(workspace, "year", true, 0));
  expect(checkout(workspace, "other", true, 0)).toBeNull();
});

test("billing grants access only for paid Team periods, independent of webhook order", async () => {
  const db = new Database(":memory:");
  db.exec(await Bun.file(new URL("../migrations/0002_team_billing.sql", import.meta.url)).text());
  const d1 = {
    prepare: (query: string) => ({
      bind: (...args: (string | number)[]) => ({
        run: () => db.query(query).run(...args),
        first: () => db.query(query).values(...args)[0][0],
      }),
    }),
  } as unknown as D1Database;
  const fire = (type: string, object: Parameters<typeof applyBilling>[1]["data"]["object"]) =>
    applyBilling(d1, { type, livemode: true, data: { object } });
  const invoice = {
    id: "in",
    parent: { subscription_details: { subscription: "sub" } },
    lines: {
      data: [
        { pricing: { price_details: { price: "price_1UnOtyL3LOdgivG1vDf366C6" } }, period: { end: 1000 } },
      ],
    },
  };
  await fire("invoice.paid", invoice);
  expect(await paidThrough(d1, workspace)).toBe(0);
  await fire("checkout.session.completed", {
    id: "cs",
    payment_link: "plink_1UnOuqL3LOdgivG1ixFZeH5t",
    subscription: "sub",
    client_reference_id: "ro_" + workspace,
  });
  expect(await paidThrough(d1, workspace)).toBe(1000000);
  await fire("invoice.paid", invoice);
  expect(await paidThrough(d1, "other")).toBe(0);
  await fire("customer.subscription.deleted", { id: "sub" });
  await fire("invoice.paid", invoice);
  expect(await paidThrough(d1, workspace)).toBe(0);
});
test("custom push and explicit recovery share a key and suppress retries", async () => {
  const e = engine(),
    now = Date.now();
  const page = await parsePage("push", { title: "Down", incident_id: "i1" });
  const done = await parsePage("push", { status: "resolved", incident_id: "i1" });
  e.receive(workspace, config, policy, page!, now);
  e.receive(workspace, config, policy, done!, now);
  expect(await e.tick(now, ok, silent)).toBeFalse();
  expect(e.receive(workspace, config, policy, page!, now)).toBe("duplicate");
});
test("an older OpenStatus event cannot reopen a recovered monitor", async () => {
  const e = engine(),
    now = Date.now();
  e.receive(workspace, config, policy, await event(), now);
  e.receive(workspace, config, policy, await event("recovered", 103), now + 1);
  expect(e.receive(workspace, config, policy, await event("error", 102), now + 2)).toBe("stale");
});

const agentPolicy = { ...policy, responseSeconds: 90, agentUrl: "https://bot.example.com/private" };
const fixed = { status: "fixed", summary: "Rolled back and verified." } as const;
async function withAgent(stopOnFix = false) {
  const e = engine();
  const now = Date.now();
  const page = await event();
  e.receive(workspace, config, { ...agentPolicy, stopOnFix }, page, now);
  const tasks: AgentTask[] = [];
  const background: Promise<void>[] = [];
  const hooks = {
    send: async (_: string, task: AgentTask) => {
      tasks.push(task);
      return true;
    },
    waitUntil: (work: Promise<void>) => {
      background.push(work);
    },
  };
  let attempt = "";
  await e.tick(
    now,
    async (p) => {
      attempt = p.incident_id!.split("_")[1];
      return ok();
    },
    silent,
    hooks,
  );
  await Promise.all(background);
  const task = tasks[0];
  const [team, id, token] = task.callback.token.split(".");
  expect(team).toBe(workspace);
  expect(id).toBe(task.incident_id);
  expect(Date.parse(task.respond_by)).toBe(now + 90000);
  expect(task.body).toBe(page.body);
  expect(JSON.stringify(task)).not.toContain("device-a");
  return { e, now, id, token, hooks, attempt, tasks };
}
test("optional agent only starts once and a report alone does not silence pages", async () => {
  const { e, now, id, token, hooks, tasks } = await withAgent();
  expect(e.report(id, token, { status: "working", summary: "Investigating" }, now)).toBeTrue();
  expect(e.report(id, token, fixed, now)).toBeTrue();
  expect(e.report(id, token, fixed, now)).toBeTrue();
  expect(e.report(id, token, { status: "failed", summary: "oops" }, now)).toBeFalse();
  expect(e.history(now)[0].agent?.reports).toHaveLength(2);
  expect(JSON.stringify(e.history(now))).not.toContain(token);
  expect(e.history(now)[0].agent?.delivery).toBe("accepted");
  expect(await e.tick(now + 65000, ok, silent, hooks)).toBeTrue();
  expect(tasks).toHaveLength(1);
});
test("trusted resolution stops further escalation, with no fabricated human ack", async () => {
  const { e, now, id, token } = await withAgent(true);
  expect(e.report(id, "bad", fixed, now)).toBeFalse();
  expect(e.report(id, token, fixed, now + 86400000)).toBeFalse();
  expect(e.report(id, token, fixed, now)).toBeTrue();
  expect(await e.tick(now + 65000, ok, silent)).toBeFalse();
  expect(e.history(now)[0].state).toBe("resolved");
});
test("app ack wins even if agent reports later", async () => {
  const { e, now, id, token, attempt } = await withAgent(true);
  expect(e.acknowledge(id, attempt, "device-a")).toBeTrue();
  expect(e.report(id, token, fixed, now)).toBeTrue();
  expect(e.history(now)[0].closedBy).toBe("A");
  expect(e.history(now)[0].state).toBe("acknowledged");
  expect(await e.tick(now + 65000, ok, silent)).toBeFalse();
});
test("disconnect invalidates replies and agent failures never block human paging", async () => {
  const { e, now, id, token } = await withAgent(true);
  e.revokeAgent(policy.token);
  expect(e.report(id, token, fixed, now)).toBeFalse();
  expect(await e.tick(now + 65000, ok, silent)).toBeTrue();
  const other = engine();
  other.receive(workspace, config, agentPolicy, await event(), now);
  const work: Promise<void>[] = [];
  await other.tick(now, ok, silent, {
    send: async () => {
      throw Error("offline");
    },
    waitUntil: (p) => work.push(p),
  });
  await Promise.all(work);
  expect(other.history(now)[0].agent?.delivery).toBe("failed");
  expect(await other.tick(now + 65000, ok, silent)).toBeTrue();
});
test("no task for unconfigured policies or informational alerts", async () => {
  for (const [p, status] of [
    [policy, "error"],
    [agentPolicy, "degraded"],
  ] as const) {
    const e = engine(),
      now = Date.now();
    e.receive(workspace, config, p, await event(status), now);
    await e.tick(now, ok, silent, {
      send: async () => true,
      waitUntil: () => {
        throw Error("unexpected");
      },
    });
    expect(e.history(now)[0].agent).toBeUndefined();
  }
});
test("task envelope and callback validation", async () => {
  for (const url of [
    "http://example.org",
    "https://127.0.0.1",
    "https://[::1]",
    "https://localhost",
    "https://a:b@host.test",
    "https://api.captern.app/push",
  ])
    expect(validAgentUrl(url)).toBeFalse();
  expect(parseReport({ status: "ok", summary: "done" })).toBeNull();
  expect(parseReport({ ...fixed, summary: "x".repeat(501) })).toBeNull();
  expect(validConfig({ ...config, policies: [{ ...agentPolicy, responseSeconds: 0 }] })).toBeFalse();
  const { tasks } = await withAgent();
  let called = false;
  expect(
    await dispatchAgent(agentPolicy.agentUrl, tasks[0], (async (_url, init) => {
      called = true;
      expect(init?.redirect).toBe("manual");
      expect(new Headers(init?.headers).get("Idempotency-Key")).toBe(tasks[0].incident_id);
      return new Response(null, { status: 202 });
    }) as typeof fetch),
  ).toBeTrue();
  expect(called).toBeTrue();
});

test("rapid callback and HTTP completion cannot undo a concurrent phone acknowledgement", async () => {
  const e = engine();
  const now = Date.now();
  e.receive(workspace, config, { ...agentPolicy, stopOnFix: true }, await event(), now);
  let task!: AgentTask;
  let finish!: (accepted: boolean) => void;
  const delivery = new Promise<boolean>((resolve) => (finish = resolve));
  const work: Promise<void>[] = [];
  await e.tick(
    now,
    async (p) => {
      const [, attempt, id] = p.incident_id!.split("_");
      expect(e.acknowledge(id, attempt, "device-a")).toBeTrue();
      expect(e.report(id, task.callback.token.split(".")[2], fixed, now)).toBeTrue();
      finish(true);
      return ok();
    },
    silent,
    {
      send: async (_, incoming) => {
        task = incoming;
        return delivery;
      },
      waitUntil: (p) => work.push(p),
    },
  );
  await Promise.all(work);
  expect(e.history(now)[0]).toMatchObject({
    state: "acknowledged",
    closedBy: "A",
    agent: { delivery: "accepted", reports: [fixed] },
  });
});
