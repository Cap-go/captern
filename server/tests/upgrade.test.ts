import { expect, test } from "bun:test";
import { createAppHandler } from "../src/router";
import { SqliteStore } from "../src/store/sqlite";
import { hookEventToPush } from "../src/hooks";
import { buildTestPush, pushViaHandler } from "../src/testrun";
import type { NormalizedPush } from "../src/types";

function fixture(teamDelivery = false) {
  const store = new SqliteStore(":memory:");
  const queue = store.upgradeQueue();
  const pages: NormalizedPush[] = [];
  const options = {
    store, env: {}, teamDelivery,
    streamHub: {
      publish(_: string, push: NormalizedPush) { pages.push(push); return 1; },
      createSseResponse() { return new Response(); },
    },
  };
  const handler = createAppHandler({
    ...options,
    upgrades: {
      async configure(key, enabled) { queue.configure(key, enabled); },
      async update(key, incident, job) { return queue.update(key, incident, job); },
    },
  });
  const send = pushViaHandler(createAppHandler(options), {});
  const post = (body: object, path = "/push") => handler(new Request("https://example.org" + path, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));
  const push = (fields = {}) => post({ device_key: "phone", body: "Offline", ...fields });
  const configure = (auto_upgrade: boolean) => post({ device_key: "phone", device_token: "sse-stream", auto_upgrade }, "/register");
  const drain = (now: number) => store.upgradeQueue().drain(store, send, now);
  return { pages, queue, handler, post, push, configure, drain };
}

test("direct notification upgrades once after 60s with the same incident and mute source", async () => {
  const { pages, queue, push, drain } = fixture();
  const response = await push({ group: "staging", caller: "DB" });
  expect(await response.json()).toMatchObject({ data: { results: [{ upgrade_scheduled: true }] } });
  const first = pages[0]!;
  const due = first.timestamp + 60000;
  expect(queue.next()).toBe(due);
  await drain(due - 1);
  expect(pages).toHaveLength(1);
  await drain(due);
  await drain(due + 1);
  expect(pages.map(p => p.mode)).toEqual(["notification", "alarm"]);
  expect(pages[1]).toMatchObject({ incident_id: first.incident_id, id: first.id, group: "staging", caller: "DB", body: "Offline" });
  expect(queue.next()).toBeUndefined();
});

test("acknowledging a shared incident stops every scheduled upgrade", async () => {
  const { pages, post, drain } = fixture();
  await post({ device_keys: ["a", "b"], body: "Offline", incident_id: "db" });
  expect((await post({}, "/ack/db")).ok).toBe(true);
  await drain(Date.now() + 61000);
  expect(pages).toHaveLength(2);
});

test("v1 overrides and duplicate requests keep the original deadline and mode", async () => {
  const { handler, queue, pages, drain, push } = fixture();
  await handler(new Request("https://example.org/phone/Offline?upgrade_to=call&upgrade_after=10&incident_id=test1"));
  const due = pages[0]!.timestamp + 10000;
  await push({ incident_id: "test1" });
  expect(queue.next()).toBe(due);
  await drain(due);
  expect(pages.at(-1)?.mode).toBe("call");
});

test("device opt-out clears pending jobs, overrides senders and isolates phones", async () => {
  const { configure, post, queue, push, pages, drain } = fixture();
  await push();
  expect((await configure(false)).ok).toBe(true);
  expect(queue.next()).toBeUndefined();
  await post({ device_keys: ["phone", "other"], body: "Offline", auto_upgrade: true });
  await drain(Date.now() + 61000);
  expect(pages.filter(p => p.mode === "alarm").map(p => p.device_keys)).toEqual([["other"]]);
  await configure(true);
  await push();
  expect(queue.next()).toBeDefined();
});

test("no escalation for opt-out, immediate, passive, expired, deleted or team alerts", async () => {
  const { queue, push, pages, drain } = fixture();
  for (const fields of [{auto_upgrade:false}, {auto_upgrade:"0"}, {mode:"alarm"}, {mode:"call"}, {level:"passive"}, {ttl:30}]) {
    await push(fields);
    expect(queue.next()).toBeUndefined();
  }
  await push({id:"retracted"});
  await push({id:"retracted", delete:"1"});
  expect(queue.next()).toBeUndefined();
  await push();
  await drain(Date.now() + 121000);
  expect(pages).toHaveLength(9);
  const team = fixture(true);
  await team.push();
  expect(team.queue.next()).toBeUndefined();
});

test("invalid settings fail before delivery", async () => {
  const { push, pages } = fixture();
  for (const fields of [{auto_upgrade:"maybe"}, {upgrade_to:"sms"}, {upgrade_after:0}, {upgrade_after:1.2}, {upgrade_after:86401}])
    expect((await push(fields)).status).toBe(400);
  expect(pages).toHaveLength(0);
});

test("test notifications and recoveries stay quiet, firing webhooks can opt in", async () => {
  const { queue, post } = fixture();
  await post(buildTestPush({
    id: "test", device_key: "phone", mode: "notification", status: "scheduled",
    created_at: 0, fire_at: 0, sent_at: null, error: null,
  }));
  const event = { title: "Website", body: "Offline" };
  const page = { ...event, kind: "page", mode: "notification", incident_id: "outage" } as const;
  const optIn = { auto_upgrade: "true" };
  await post(hookEventToPush({ ...event, kind: "resolved" }, "openstatus", "phone", optIn));
  await post(hookEventToPush(page, "openstatus", "phone", {}));
  expect(queue.next()).toBeUndefined();
  await post(hookEventToPush(page, "openstatus", "phone", optIn));
  expect(queue.next()).toBeDefined();
});
