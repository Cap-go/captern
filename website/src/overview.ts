import type { Config } from "../../server/src/team-types";
import type { HistoryEntry } from "./team";

interface OverviewData {
  plan: "team" | "free" | "viewer";
  config?: Config;
  history: HistoryEntry[];
  connected: boolean;
}

const element = (id: string) => document.getElementById("overview-" + id)!;

function node(tag: string, text = "") {
  const part = document.createElement(tag);
  part.textContent = text;
  return part;
}

export function duration(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return seconds + "s";
  return Math.floor(seconds / 60) + "m" + (seconds % 60 ? " " + (seconds % 60) + "s" : "");
}

export function summarizeIncidents(history: HistoryEntry[], now: number) {
  const pending = history.filter((e) => !e.informational && (e.state === "open" || e.state === "exhausted"));
  const times = history
    .filter((e) => !e.informational && e.state === "acknowledged" && e.closedAt)
    .map((e) => e.closedAt! - e.created)
    .sort((a, b) => a - b);
  const mid = Math.floor(times.length / 2);
  return {
    pending: pending.length,
    late: pending.filter((e) => e.respondBy && e.respondBy < now).length,
    median: times.length ? duration((times[mid] + times[Math.floor((times.length - 1) / 2)]) / 2) : "—",
  };
}

function metric(id: string, value: string | number, hint: string) {
  const card = element(id);
  card.hidden = false;
  card.querySelector("strong")!.textContent = String(value);
  card.querySelector(".console-metric-hint")!.textContent = hint;
}

function showTeam(config: Config, now: number) {
  const { members, policies } = config;
  metric("devices", members.length, "Enrolled phones");
  metric("policies", policies.length, "Saved escalation policies");
  const assignments = members.map(() => 0);
  for (const policy of policies) {
    const route = node("div");
    const heading = node("div");
    heading.append(node("b", policy.name), node("small", policy.weekly ? "Weekly rotation" : "Fixed order"));
    const steps = node("ol");
    // Match the relay's Monday 00:00 UTC rotation for a new incident.
    const offset = policy.weekly ? Math.floor((now - Date.UTC(1970, 0, 5)) / 604800000) : 0;
    const responders = new Set<number>();
    for (const step of policy.steps) {
      const index = (step.target + offset) % members.length;
      const row = node("li");
      const mode = { notification: "Notify", alarm: "Alarm", call: "Call" }[step.mode];
      row.append(
        node("small", step.delay ? duration(step.delay * 1000) + " later" : "Now"),
        node("span", mode),
        node("b", members[index].name),
      );
      steps.append(row);
      responders.add(index);
    }
    for (const index of responders) assignments[index]++;
    route.append(heading, steps);
    element("routes").append(route);
  }
  members.forEach(({ name }, i) => {
    const item = node("li");
    const count = assignments[i];
    const initials = node(
      "span",
      name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => Array.from(w)[0])
        .join("")
        .toUpperCase(),
    );
    initials.setAttribute("aria-hidden", "true");
    item.append(initials, node("b", name), node("small", count === 1 ? "1 policy" : count + " policies"));
    element("roster").append(item);
  });
}

function showHistory(entries: HistoryEntry[], viewer: boolean, now: number) {
  const { pending, late, median } = summarizeIncidents(entries, now);
  metric("pending", pending, viewer ? "Unanswered incidents" : late + " past target");
  if (viewer) {
    metric("late", late, "Still awaiting response");
  }
  metric("median", median, "Acknowledged incidents");
  element("connect").hidden = viewer;
  for (const entry of entries.slice(0, 5)) {
    const item = node("li");
    const details = node("div");
    const date = new Date(entry.created).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });
    details.append(node("b", entry.title), node("small", entry.policy + " · " + date));
    const status = node("span", entry.state === "exhausted" ? "All steps attempted" : entry.state);
    status.dataset.state = entry.state;
    item.append(details, status);
    element("recent").append(item);
  }
}

export function drawOverview({ plan, config, history, connected }: OverviewData) {
  const now = Date.now();
  for (const card of document.querySelectorAll<HTMLElement>("#overview .console-metric")) card.hidden = true;
  for (const id of ["routes", "roster", "recent"]) element(id).replaceChildren();
  element("free").hidden = plan !== "free";
  element("team").hidden = plan !== "team";
  element("history").hidden = plan === "free";
  if (plan === "free") {
    metric(
      "devices",
      connected ? "1 / 1" : "0 / 1",
      connected ? "Connected for this session" : "Add your phone to get started",
    );
    metric("policies", "Personal", "Choose how your phone alerts you");
    element("monitors").hidden = false;
    element("free").classList.toggle("overview-connected", connected);
    element("phone-title").textContent = connected ? "Phone connected" : "Add your phone";
    element("phone-hint").textContent = connected
      ? "Your device ID is available in this tab."
      : "Enter the device ID from your Captern app.";
    return;
  }
  if (plan === "team") showTeam(config ?? { members: [], policies: [], slack: "" }, now);
  showHistory(history, plan === "viewer", now);
}
