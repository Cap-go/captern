import { expect, test } from "bun:test";
import { HOOK_PLATFORMS, hookEventToPush, parseHookEvent } from "../server/src/hooks";
import { monitors } from "./src/docs";
import { personalWebhook } from "./src/personal";

const key = "test-phone";
const alarm = { mode: "alarm", next: "call", delay: 120 } as const;
const escalation = { ...alarm, mode: "notification" } as const;

test("each monitor has a working endpoint and starts with an immediate alarm", () => {
  for (const { slug } of monitors) {
    if (slug === "healthchecks") continue;
    expect(HOOK_PLATFORMS).toContain(slug);
    expect(personalWebhook(key, slug, alarm).url).toBe("https://api.captern.app/hook/test-phone/" + slug);
  }
  expect(() => personalWebhook("team_not_a_phone", "grafana", alarm)).toThrow();
});

test("the relay honors the selected modes and only escalates unanswered notifications", async () => {
  for (const policy of [
    alarm,
    { ...alarm, mode: "call" },
    escalation,
    { ...escalation, next: "" },
  ] as const) {
    const url = new URL(personalWebhook(key, "openstatus", policy).url);
    const query = Object.fromEntries(url.searchParams);
    const event = await parseHookEvent("openstatus", { status: "error" }, query);
    if (event.kind !== "page") throw new Error("Expected a page");
    const push = hookEventToPush(event, "openstatus", key, query);
    expect(push.mode).toBe(policy.mode);
    if (policy === escalation) {
      expect(push).toMatchObject({ auto_upgrade: "true", upgrade_after: "120", upgrade_to: "call" });
    } else {
      expect(push.auto_upgrade).toBe(false);
    }
  }
});

test("Healthchecks uses separate POST templates, with escalation disabled for recovery", () => {
  const { url, down, up } = personalWebhook(key, "healthchecks", escalation);
  const render = (text: string) => JSON.parse(text.replace("$NAME_JSON", '"Cron"'));
  expect(url).toBe("https://api.captern.app/push");
  expect(render(down!)).toMatchObject({
    device_key: key,
    title: "Cron",
    mode: "notification",
    auto_upgrade: true,
    upgrade_after: 120,
    upgrade_to: "call",
  });
  expect(render(up!)).toMatchObject({
    device_key: key,
    title: "Cron",
    mode: "notification",
    auto_upgrade: false,
  });
  const plain = personalWebhook(key, "healthchecks", { ...escalation, next: "" });
  expect(render(plain.down!).auto_upgrade).toBe(false);
});
