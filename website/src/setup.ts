import type { Member } from "../../server/src/team-types";

export function phoneKey(value: string) {
  const key = value
    .trim()
    .replace(
      /^https:\/\/(?:api\.(?:captern\.app|ringops\.link)|ringops-relay\.capgo\.app)\/([\w-]+)\/?$/i,
      "$1",
    );
  if (!/^[\w-]{6,128}$/.test(key) || /^(team|admin|view)_/.test(key))
    throw new Error("Paste the phone’s push URL from Integrate → Copy, or its device key.");
  return key;
}

// The relay uses a blank key to retain the saved device at the same position.
export function prepareDevice(member: Member, saved: boolean) {
  const name = member.name.trim();
  const key = member.key.trim();
  if (!name) throw new Error("Enter a responder name for this device.");
  if (!saved && !key) throw new Error("Enter a device ID or pair this phone by QR.");
  return { name, key: key ? phoneKey(key) : "" };
}

export const integrations = [
  [
    "OpenStatus",
    "openstatus",
    "In Notifications, create a Webhook channel, paste the URL and attach it to your monitor.",
  ],
  ["Grafana", "grafana", "In Alerting, add a Webhook contact point and route alerts to it."],
  [
    "Alertmanager",
    "alertmanager",
    "Paste the URL into your receiver’s webhook_configs and route alerts to that receiver.",
  ],
  [
    "Uptime Kuma",
    "uptime-kuma",
    "Add a Webhook notification, choose the default JSON body and enable it on your monitor.",
  ],
  [
    "Datadog",
    "datadog",
    "Add a Webhooks integration, paste the URL and mention the webhook in your monitor.",
  ],
  ["curl", "curl", "Run this command in a private terminal. It sends a real alert."],
] as const;

export function endpoint(relay: string, key: string, provider: string) {
  return provider === "curl"
    ? "curl " +
        relay +
        "/push -H 'Content-Type: application/json' -d '" +
        JSON.stringify({ device_key: key, title: "Production API down", body: "HTTP 503" }) +
        "'"
    : relay + "/hook/" + key + "/" + provider;
}
