import { RELAY_URL } from "./config";
import type { Config, Policy, Step } from "../../server/src/team-types";

interface HistoryEntry {
  id: string;
  title: string;
  created: number;
  policy: string;
  state: string;
  closedBy?: string;
  closedAt?: number;
  attempts: { name: string; mode: string; at: number; status: string }[];
}
interface Dashboard {
  config: Config & { hasSlack: boolean };
  history: HistoryEntry[];
}
const el = (id: string) => document.getElementById(id)!;
const field = (id: string) => el(id) as HTMLInputElement;
const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text = "") => {
  const n = document.createElement(tag);
  n.textContent = text;
  return n;
};
const status = (msg: string) => {
  el("status").textContent = msg;
};
const row = (...children: HTMLElement[]) => {
  const r = node("div");
  r.className = "row";
  r.append(...children);
  return r;
};
const date = (t: number) => new Date(t).toLocaleString();
const random = () => crypto.randomUUID().replaceAll("-", "");
// Checkout returns to the apex domain. Keep the saved key on that same origin.
if (location.hostname === "www.ringops.link")
  location.replace("https://ringops.link/team" + location.search + location.hash);
const sessionKey = "ringops.team";
let admin = sessionStorage.getItem(sessionKey) || "";
let workspace = "";
let config: Config;
let hasSlack = false;
const links = {
  month: "https://buy.stripe.com/dRmfZi5QB77m84ZfWq83C00",
  year: "https://buy.stripe.com/bJeeVe7YJ77mbhb39E83C01",
};

async function request<T>(action: string, extra: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch(RELAY_URL + "/team", {
    method: "POST",
    headers: { authorization: "Bearer " + admin, "content-type": "application/json" },
    body: JSON.stringify({ action, ...extra }),
  });
  if (!r.ok) throw new Error((await r.json()).message || "Workspace unavailable");
  return r.json();
}
function handle(button: HTMLElement, fn: () => unknown) {
  button.onclick = async () => {
    button.setAttribute("disabled", "");
    try {
      await fn();
    } catch (e) {
      status(e instanceof Error ? e.message : "Please try again.");
    } finally {
      button.removeAttribute("disabled");
    }
  };
}
function button(text: string, fn: () => unknown) {
  const b = node("button", text);
  handle(b, fn);
  return b;
}
function input(label: string, value: string, change: (v: string) => void, type = "text") {
  const n = node("input");
  n.value = value;
  n.placeholder = label;
  n.type = type;
  n.autocomplete = "off";
  n.setAttribute("aria-label", label);
  n.oninput = () => change(n.value);
  return n;
}
function select(label: string, options: string[], index: number, change: (i: number) => void) {
  const n = node("select");
  n.setAttribute("aria-label", label);
  options.forEach((o) => n.add(new Option(o)));
  n.selectedIndex = index;
  n.onchange = () => change(n.selectedIndex);
  return n;
}
const defaultPolicy = (): Policy => ({
  name: "Production",
  token: random(),
  weekly: false,
  steps: [
    { delay: 0, mode: "notification", target: 0 },
    { delay: 60, mode: "alarm", target: 0 },
  ],
});
function members() {
  el("members").replaceChildren();
  config.members.forEach((m, i) => {
    const name = input("Name " + (i + 1), m.name, (v) => (m.name = v));
    name.onchange = policies;
    const r = row(
      name,
      input("Device key " + (i + 1), m.key, (v) => (m.key = v), "password"),
    );
    if (i === config.members.length - 1 && i > 0)
      r.append(
        button("Remove", () => {
          if (config.policies.some((p) => p.steps.some((s) => s.target === i)))
            return status("Reassign this responder’s steps first.");
          config.members.pop();
          members();
          policies();
        }),
      );
    el("members").append(r);
  });
  el("add-member").hidden = config.members.length === 10;
}
function policies() {
  el("policies").replaceChildren();
  config.policies.forEach((p, i) => {
    const a = node("article");
    a.append(
      row(
        input("Policy name", p.name, (v) => (p.name = v)),
        button("Rotate URL", () => {
          if (confirm("Replace this policy URL on save? Existing integrations will need the new URL.")) {
            p.token = random();
            status("Save changes to activate the new URL.");
          }
        }),
      ),
    );
    const weekly = node("input");
    weekly.type = "checkbox";
    weekly.checked = p.weekly;
    weekly.onchange = () => {
      p.weekly = weekly.checked;
      policies();
    };
    const label = node("label");
    label.append(weekly, " Rotate all assignments every Monday at 00:00 UTC");
    a.append(label);
    const offset = p.weekly
      ? Math.floor((Date.now() - Date.UTC(1970, 0, 5)) / 604800000) % config.members.length
      : 0;
    const names = config.members.map(
      (_, j) =>
        config.members[(j + offset) % config.members.length].name ||
        "Responder " + (((j + offset) % config.members.length) + 1),
    );
    if (p.weekly)
      a.append(
        node(
          "p",
          "Showing this week’s assignments. Next Monday each step moves to the next phone in list order.",
        ),
      );
    p.steps.forEach((s, j) => {
      const r = row(node("strong", String(j + 1)));
      if (j === 0) r.append(node("span", "Immediately"));
      else {
        const delay = input("Delay in seconds", String(s.delay), (v) => (s.delay = Number(v)), "number");
        delay.min = "15";
        delay.max = "3600";
        r.append(delay, node("span", "sec later"));
      }
      const modes: Step["mode"][] = ["notification", "alarm", "call"];
      r.append(
        select("Responder", names, s.target, (v) => (s.target = v)),
        select(
          "Alert type",
          ["Notification", "Alarm", "Call-style"],
          modes.indexOf(s.mode),
          (v) => (s.mode = modes[v]),
        ),
      );
      if (j > 0)
        r.append(
          button("Remove", () => {
            p.steps.splice(j, 1);
            policies();
          }),
        );
      a.append(r);
    });
    const controls = row();
    if (p.steps.length < 10)
      controls.append(
        button("Add step", () => {
          p.steps.push({ target: Math.min(config.members.length - 1, 1), mode: "call", delay: 120 });
          policies();
        }),
      );
    if (config.policies.length > 1)
      controls.append(
        button("Remove policy", () => {
          config.policies.splice(i, 1);
          policies();
        }),
      );
    a.append(controls);
    el("policies").append(a);
  });
  el("add-policy").hidden = config.policies.length === 3;
}
async function copy(value: string) {
  await navigator.clipboard.writeText(value);
  status("Copied to clipboard. Keep it private.");
}
function routes() {
  el("routes").replaceChildren();
  for (const p of config.policies) {
    const key = "team_" + workspace + "_" + p.token;
    const providers = ["openstatus", "grafana", "alertmanager", "uptime-kuma", "datadog", "curl"];
    const display = node("input");
    display.readOnly = true;
    display.type = "password";
    display.setAttribute("aria-label", "Private endpoint");
    const choose = (i: number) => {
      display.value =
        providers[i] === "curl"
          ? "curl " +
            RELAY_URL +
            "/push -H 'Content-Type: application/json' -d '" +
            JSON.stringify({ device_key: key, title: "Production API down", body: "HTTP 503" }) +
            "'"
          : RELAY_URL + "/hook/" + key + "/" + providers[i];
    };
    choose(0);
    el("routes").append(
      node("strong", p.name),
      row(
        select(
          "Integration",
          ["OpenStatus", "Grafana", "Alertmanager", "Uptime Kuma", "Datadog", "curl"],
          0,
          choose,
        ),
        display,
        button("Copy", () => copy(display.value)),
        button("Send test", async () => {
          if (!confirm("Start a real escalation for this policy? This may ring every phone in the policy."))
            return;
          const r = await fetch(RELAY_URL + "/push", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              device_key: key,
              title: "RingOps Team test",
              body: "Acknowledge this test to stop escalation.",
            }),
          });
          if (!r.ok) throw new Error("Could not start test. Check the subscription and saved policy.");
          await history();
          status("Test queued. Refresh history to see attempts.");
        }),
      ),
    );
  }
}
function drawHistory(entries: HistoryEntry[]) {
  el("history").replaceChildren();
  if (!entries.length) el("history").append(node("p", "No incidents yet."));
  for (const e of entries) {
    const a = node("article");
    a.append(
      node("strong", e.title),
      node(
        "p",
        e.policy +
          " · " +
          date(e.created) +
          " · " +
          (e.state === "exhausted" ? "All steps attempted" : e.state) +
          (e.closedBy ? " by " + e.closedBy : "") +
          (e.closedAt ? " · " + date(e.closedAt) : ""),
      ),
    );
    for (const t of e.attempts)
      a.append(node("p", date(t.at) + " · " + t.name + " · " + t.mode + " · " + t.status));
    if (!admin.startsWith("view_") && (e.state === "open" || e.state === "exhausted"))
      a.append(
        button("Cancel incident", async () => {
          if (confirm("Stop future steps for this incident?"))
            drawHistory((await request<Dashboard>("cancel", { id: e.id })).history);
        }),
      );
    el("history").append(a);
  }
}
async function history() {
  drawHistory((await request<Dashboard>("read")).history);
}
el("history").before(button("Refresh history", history));
function render(d: Dashboard) {
  hasSlack = d.config.hasSlack;
  config = { members: d.config.members, policies: d.config.policies, slack: "" };
  field("slack").value = "";
  field("slack").placeholder = hasSlack
    ? "Connected · leave blank to keep"
    : "https://hooks.slack.com/services/…";
  field("remove-slack").checked = false;
  routes();
  if (!config.members.length) config.members.push({ name: "", key: "" });
  if (!config.policies.length) config.policies.push(defaultPolicy());
  members();
  policies();
  drawHistory(d.history);
  el("dashboard").hidden = false;
  el("activity").hidden = false;
}
async function openWorkspace() {
  if (admin.startsWith("view_")) {
    await history();
    sessionStorage.setItem(sessionKey, admin);
    el("access").hidden = true;
    el("sharing").hidden = true;
    el("activity").hidden = false;
    el("forget").hidden = false;
    status("Read-only incident history.");
    return;
  }
  if (!/^admin_[a-f0-9]{64}$/.test(admin)) throw new Error("Enter a valid workspace key.");
  const billing = await request<{ workspace: string; until: number }>("billing");
  workspace = billing.workspace;
  sessionStorage.setItem(sessionKey, admin);
  el("access").hidden = true;
  el("forget").hidden = false;
  el("clear").hidden = false;
  const paid = billing.until > Date.now();
  el("activity").hidden = !paid;
  el("purchase").hidden = paid;
  el("dashboard").hidden = !paid;
  field("new-key").value = admin;
  if (paid) {
    render(await request<Dashboard>("read"));
    status("Team active through " + date(billing.until));
  } else
    status(
      location.search.includes("checkout=complete")
        ? "Waiting for Stripe confirmation. Check payment again in a moment."
        : "No active Team subscription for this key.",
    );
}
handle(el("viewer"), async () => {
  if (!confirm("Replace any previous viewer key?")) return;
  const { token } = await request<{ token: string }>("viewer");
  field("viewer-key").value = "view_" + workspace + "_" + token;
  el("viewer-row").hidden = false;
});
handle(el("copy-viewer"), () => copy(field("viewer-key").value));
handle(el("generate"), () => {
  admin = "admin_" + random() + random();
  return openWorkspace();
});
handle(el("open"), () => {
  admin = field("admin").value.trim();
  return openWorkspace();
});
handle(el("check"), openWorkspace);
handle(el("refresh"), openWorkspace);
handle(el("forget"), () => {
  sessionStorage.removeItem(sessionKey);
  location.replace("/team");
});
handle(el("copy"), () => copy(admin));
handle(el("reveal"), () => {
  const f = field("new-key");
  f.type = f.type === "password" ? "text" : "password";
  el("reveal").textContent = f.type === "password" ? "Show" : "Hide";
});
field("saved").onchange = () => {
  for (const id of ["month", "year"]) field(id).disabled = !field("saved").checked;
};
for (const interval of ["month", "year"] as const)
  handle(el(interval), async () => {
    if (!field("saved").checked) return;
    if ((await request<{ until: number }>("billing")).until > Date.now()) return openWorkspace();
    location.assign(links[interval] + "?client_reference_id=ro_" + workspace);
  });
handle(el("add-member"), () => {
  config.members.push({ name: "", key: "" });
  members();
  policies();
});
handle(el("add-policy"), () => {
  config.policies.push({ ...defaultPolicy(), name: "Policy " + (config.policies.length + 1) });
  policies();
});
handle(el("save"), async () => {
  config.slack = field("remove-slack").checked
    ? ""
    : field("slack").value.trim() || (hasSlack ? "unchanged" : "");
  render(await request<Dashboard>("save", { config }));
  status("Saved. Your policy URLs are ready.");
});
handle(el("clear"), async () => {
  if (
    !confirm(
      "Permanently remove responders, policies and history? This stops escalation but does not cancel Stripe billing.",
    )
  )
    return;
  await request("clear");
  location.reload();
});
if (admin)
  openWorkspace()
    .then(() => {
      if (!location.search.includes("checkout=complete")) return;
      let tries = 0;
      const poll = window.setInterval(async () => {
        if (el("purchase").hidden || ++tries > 10) {
          clearInterval(poll);
          return;
        }
        try {
          await openWorkspace();
        } catch {
          clearInterval(poll);
        }
      }, 3000);
    })
    .catch((e) => status(e.message));
else if (location.search.includes("checkout=complete"))
  status("Enter the workspace key you saved before checkout.");
