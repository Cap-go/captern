export const monitors = [
  { slug: "openstatus", name: "OpenStatus", intro: "Ring on outages, notify quietly on slow responses and see when a monitor recovers." },
  { slug: "grafana", name: "Grafana", intro: "Send grouped alerts from a Grafana contact point and open the affected dashboard from your phone." },
  { slug: "alertmanager", name: "Prometheus Alertmanager", intro: "Route alert groups to Captern and choose the alert mode with a Prometheus label." },
  { slug: "uptime-kuma", name: "Uptime Kuma", intro: "Connect a JSON webhook to ring when a monitor goes down and notify you when it comes back." },
  { slug: "datadog", name: "Datadog", intro: "Page a responder from a monitor and group repeat alerts by their Datadog alert cycle." },
  { slug: "healthchecks", name: "Healthchecks.io", intro: "Use separate JSON payloads for missed check-ins and recoveries." },
];

export const providers = [
  ...monitors,
  { slug: "other", name: "Other tools", intro: "Send a page from a script, a CI job or any tool that supports HTTP requests." },
];

export const apiSections = [
  ["v1", "URL pushes"],
  ["v2", "JSON pushes"],
  ["bark-fields", "Bark fields"],
  ["captern-fields", "On-call fields"],
  ["modes", "Alert modes"],
  ["endpoints", "Other endpoints"],
  ["encryption", "Encryption"],
];
