import type { Step } from "../../server/src/team-types";
import { RELAY_URL } from "./config";
import { monitors } from "./docs";
import { endpoint, integrations, phoneKey } from "./setup";

type PersonalPolicy = { mode: Step["mode"]; next: "alarm" | "call" | ""; delay: number };

export function personalWebhook(device: string, slug: string, policy: PersonalPolicy) {
  const key = phoneKey(device);
  const { mode, next, delay } = policy;
  const escalate = mode === "notification" && next !== "";
  const options = escalate
    ? { mode, auto_upgrade: true, upgrade_after: delay, upgrade_to: next }
    : { mode, auto_upgrade: false };

  // Healthchecks sends custom JSON to /push, where auto_upgrade defaults to true.
  if (slug === "healthchecks") {
    const body = (message: string, settings: typeof options) =>
      JSON.stringify({
        title: "$NAME_JSON",
        device_key: key,
        subtitle: "Healthchecks.io",
        body: message,
        ...settings,
      }).replace('"$NAME_JSON"', "$NAME_JSON");
    return {
      url: RELAY_URL + "/push",
      down: body("The check is down.", options),
      up: body("The check is up again.", { mode: "notification", auto_upgrade: false }),
    };
  }

  const url = new URL(endpoint(RELAY_URL, key, slug));
  // Native monitor webhooks already default to an alarm and no automatic upgrade.
  if (mode !== "alarm") url.searchParams.set("mode", mode);
  if (escalate) {
    url.searchParams.set("auto_upgrade", "true");
    url.searchParams.set("upgrade_after", String(delay));
    url.searchParams.set("upgrade_to", next);
  }
  return { url: url.href };
}

export function initPersonal(getKey: () => string) {
  const el = (id: string) => document.getElementById("personal-" + id)!;
  const mode = el("mode") as HTMLSelectElement;
  const next = el("next") as HTMLSelectElement;
  const delay = el("delay") as HTMLSelectElement;
  const providers = el("monitors").querySelectorAll<HTMLButtonElement>("button");
  const input = el("url") as HTMLInputElement;
  const result = el("result");
  let provider = monitors[0];
  const policy = (): PersonalPolicy => ({
    mode: mode.value as Step["mode"],
    next: next.value as PersonalPolicy["next"],
    delay: Number(delay.value),
  });

  function draw() {
    const key = getKey();
    const escalate = mode.value === "notification" && !!next.value;
    const first = mode.selectedOptions[0].text;
    const second = next.selectedOptions[0].text;
    const after = delay.selectedOptions[0].text;
    el("device-label").textContent = key ? "My phone" : "Add device";
    el("escalation").hidden = mode.value !== "notification";
    el("delay-label").hidden = el("second").hidden = el("escalation-hint").hidden = !escalate;
    el("first-step").textContent = first;
    el("when").textContent = "If unanswered after " + after;
    el("second-step").textContent = second;
    el("summary").textContent = first + (escalate ? " → " + second.toLowerCase() + " after " + after : "");

    const { name, slug } = provider;
    for (const button of providers)
      button.setAttribute("aria-pressed", String(button.dataset.provider === slug));
    el("provider").textContent = name;
    (el("guide") as HTMLAnchorElement).href = "/docs/integrations/" + slug;
    const json = slug === "healthchecks";
    el("hint").textContent = json
      ? "Set both webhooks to POST with the application/json content type. Paste the matching body for each event."
      : integrations.find(([, id]) => id === slug)![2];
    el("url-label").textContent = json ? "POST URL for both events" : "Private webhook URL";
    el("bodies").hidden = !json;
    el("ready").hidden = !key;
    el("missing").hidden = !!key;
    input.value = key ? personalWebhook(key, slug, policy()).url : "";
    result.textContent = "";
  }

  for (const control of [mode, next, delay]) control.onchange = draw;
  for (const button of providers) {
    button.onclick = () => {
      provider = monitors.find(({ slug }) => slug === button.dataset.provider)!;
      draw();
    };
  }
  for (const [action, field, label] of [
    ["copy", "url", "URL"],
    ["down", "down", "Down body"],
    ["up", "up", "Recovery body"],
  ] as const) {
    el(action).onclick = async () => {
      const key = getKey();
      if (!key) return;
      const text = personalWebhook(key, provider.slug, policy())[field];
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        result.textContent = label + " copied.";
      } catch {
        result.textContent = "Allow clipboard access in your browser and try again.";
      }
    };
  }
  return draw;
}
