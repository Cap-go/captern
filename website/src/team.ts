import { showPairing, stopPairing } from "./pair";
import { phoneKey, integrations, endpoint } from "./setup";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { RELAY_URL } from "./config";
import type { Config, Policy, Step } from "../../server/src/team-types";

const legacy = location.hostname === "ringops.link";
// Only authenticated requests need the original passkey and cookie origin.
const accountRelay = legacy ? "https://api.ringops.link" : RELAY_URL;
if (legacy) {
  document.getElementById("legacy-access")!.hidden = true;
}

interface HistoryEntry {
  id: string;
  title: string;
  created: number;
  policy: string;
  state: string;
  informational?: boolean;
  respondBy?: number;
  nextAt?: number;
  agent?: { delivery: string; reports: { status: string; summary: string; at: number }[] };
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
// Checkout returns to the apex domain. Use the same origin for passkey verification.
if (location.hostname === "www.captern.app")
  location.replace("https://captern.app/team" + location.search + location.hash);
const sessionKey = "ringops.team";
const oldKey = sessionStorage.getItem(sessionKey) || "";
let admin = oldKey.startsWith("view_") ? oldKey : "";
if (oldKey.startsWith("admin_")) {
  field("admin").value = oldKey;
  field("admin").closest("details")!.open = true;
  sessionStorage.removeItem(sessionKey);
}
let workspace = "";
let config: Config;
let hasSlack = false;
const links = {
  month: "https://buy.stripe.com/dRmfZi5QB77m84ZfWq83C00",
  year: "https://buy.stripe.com/bJeeVe7YJ77mbhb39E83C01",
};

async function request<T>(action: string, extra: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch(accountRelay + "/team", {
    method: "POST",
    credentials: "include",
    headers: { ...(admin ? { authorization: "Bearer " + admin } : {}), "content-type": "application/json" },
    body: JSON.stringify({ action, ...extra }),
  });
  if (r.status === 401) throw new Error("Please sign in again.");
  if (!r.ok) throw new Error((await r.json()).message || "Workspace unavailable");
  return r.json();
}
function handle(button: HTMLElement, fn: () => unknown) {
  button.onclick = async () => {
    el("setup-error").textContent = "";
    const setupAction = el("setup").contains(button);
    if (setupAction) el("setup").inert = true;
    button.setAttribute("disabled", "");
    try {
      await fn();
    } catch (e) {
      const message = e instanceof Error ? e.message : "Please try again.";
      if (el("setup").contains(button)) el("setup-error").textContent = message;
      else status(message);
    } finally {
      if (setupAction) el("setup").inert = false;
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
const enabledAgents = new WeakSet<Policy>();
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
  stopPairing();
  el("members").replaceChildren();
  config.members.forEach((m, i) => {
    const name = input("Name " + (i + 1), m.name, (v) => (m.name = v));
    name.onchange = policies;
    const keyField = input("Push URL or key " + (i + 1), m.key, (v) => (m.key = v), "password");
    const qr = node("div");
    keyField.addEventListener("input", stopPairing);
    const r = row(
      name,
      keyField,
      button("Pair by QR", () =>
        showPairing(qr, (key) => {
          m.key = keyField.value = key;
          status("Phone paired. Save changes to update the responder.");
        }),
      ),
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
    el("members").append(r, qr);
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
    const target = input(
      "Response target in seconds",
      String(p.responseSeconds ?? 300),
      (value) => (p.responseSeconds = Number(value)),
      "number",
    );
    target.min = "15";
    target.max = "86400";
    a.append(
      row(node("strong", "Response target"), target, node("span", "seconds")),
      node(
        "p",
        "Measured from incident creation. The target flags overdue incidents in history. Step delays control when the next phone rings.",
      ),
    );
    const agent = node("details");
    agent.className = "agent-config";
    agent.open = !!p.agentUrl || enabledAgents.has(p);
    const enabled = node("input");
    enabled.type = "checkbox";
    enabled.checked = agent.open;
    const enableLabel = node("label");
    enableLabel.append(enabled, " Start an agent task alongside the first page");
    const saved = p.agentUrl === "unchanged";
    if (enabled.checked) enabledAgents.add(p);
    const url = input(
      saved ? "Connected · leave blank to keep" : "https://…",
      saved ? "" : p.agentUrl || "",
      (value) => (p.agentUrl = value.trim() || (saved ? "unchanged" : "")),
      "password",
    );
    url.setAttribute("aria-label", "Private agent webhook URL");
    const stop = node("input");
    stop.type = "checkbox";
    stop.checked = !!p.stopOnFix;
    const stopLabel = node("label");
    stopLabel.append(stop, " Trust a fixed report to stop future pages without human acknowledgement");
    stop.onchange = () => (p.stopOnFix = stop.checked);
    const fields = node("div");
    fields.append(
      node(
        "p",
        "Send the incident title, body, policy name, response deadline and a one-incident reply token to a trusted HTTPS webhook. Treat monitor text as untrusted input.",
      ),
      url,
      stopLabel,
      node("p", "Leave this off to keep paging people until a human acknowledges or the monitor recovers."),
    );
    fields.hidden = !enabled.checked;
    enabled.onchange = () => {
      if (enabled.checked) enabledAgents.add(p);
      else enabledAgents.delete(p);
      fields.hidden = !enabled.checked;
      p.agentUrl = enabled.checked ? url.value.trim() || (saved ? "unchanged" : "") : "";
      if (!enabled.checked) stop.checked = p.stopOnFix = false;
    };
    agent.append(node("summary", "AI agent webhook"), enableLabel, fields);
    a.append(agent);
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
    el("routes").append(
      node("strong", p.name),
      routePicker(key),
      row(
        button("Send test", async () => {
          if (
            !confirm("Start a real escalation? This may ring every phone and start any connected agent task.")
          )
            return;
          const r = await fetch(RELAY_URL + "/push", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              device_key: key,
              title: "Captern Team test",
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
let incidents: HistoryEntry[] = [];
const duration = (ms: number) => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 60 ? seconds + "s" : Math.floor(seconds / 60) + "m " + (seconds % 60) + "s";
};
function drawHistory(entries: HistoryEntry[]) {
  incidents = entries;
  const now = Date.now();
  const pending = (e: HistoryEntry) => !e.informational && (e.state === "open" || e.state === "exhausted");
  const late = (e: HistoryEntry) => pending(e) && !!e.respondBy && e.respondBy < now;
  const times = entries
    .filter((e) => !e.informational && e.state === "acknowledged" && e.closedAt)
    .map((e) => e.closedAt! - e.created)
    .sort((a, b) => a - b);
  const mid = Math.floor(times.length / 2);
  el("pending-count").textContent = String(entries.filter(pending).length);
  el("late-count").textContent = String(entries.filter(late).length);
  el("median").textContent = times.length
    ? duration((times[mid] + times[Math.floor((times.length - 1) / 2)]) / 2)
    : "—";
  const filter = field("filter").value;
  const search = field("search").value.trim().toLowerCase();
  entries = entries.filter(
    (e) =>
      (e.title + " " + e.policy).toLowerCase().includes(search) &&
      (filter === "all" ||
        (filter === "pending" && pending(e)) ||
        (filter === "late" && late(e)) ||
        (filter === "agent" && !!e.agent) ||
        e.state === filter),
  );
  el("history").replaceChildren();
  if (!entries.length)
    el("history").append(node("p", incidents.length ? "No matching incidents." : "No incidents yet."));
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
    if (pending(e) && e.respondBy) {
      const target = node(
        "p",
        (late(e) ? "Past target · " : "Respond by ") +
          date(e.respondBy) +
          (e.nextAt ? " · Next page " + date(e.nextAt) : ""),
      );
      if (late(e)) target.className = "late";
      a.append(target);
    }
    if (e.state === "acknowledged" && e.closedAt)
      a.append(
        node(
          "p",
          "Acknowledged in " +
            duration(e.closedAt - e.created) +
            (e.respondBy ? (e.closedAt <= e.respondBy ? " · On target" : " · Late") : ""),
        ),
      );
    if (e.agent) {
      const task = node("div");
      task.className = "report";
      task.append(node("p", "Agent webhook · " + e.agent.delivery));
      for (const report of e.agent.reports)
        task.append(node("p", date(report.at) + " · " + report.status + " · " + report.summary));
      a.append(task);
    }
    for (const t of e.attempts)
      a.append(node("p", date(t.at) + " · " + t.name + " · " + t.mode + " · " + t.status));
    if (!admin.startsWith("view_") && pending(e))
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
handle(el("refresh-history"), history);
field("search").oninput = () => drawHistory(incidents);
field("filter").onchange = () => drawHistory(incidents);
field("admin").onkeydown = (event) => {
  if (event.key === "Enter") el("open").click();
};
window.setInterval(() => {
  if (!el("activity").hidden && !document.hidden && !el("history").contains(document.activeElement))
    history().catch(() => status("Could not refresh incident history. Check your connection and sign-in."));
}, 30000);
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
    el("account").hidden = false;
    el("backup").hidden = true;
    status("Read-only incident history.");
    return;
  }

  const billing = await request<{ workspace: string; until: number }>("billing");
  workspace = billing.workspace;
  el("access").hidden = true;
  el("account").hidden = false;
  const paid = billing.until > Date.now();

  if (paid) {
    const data = await request<Dashboard>("read");
    const fresh = !data.config.policies.length;
    render(data);
    status("Team active through " + date(billing.until));
    if (fresh) beginSetup(true);
    else if (
      sessionStorage.getItem(setupKey()) &&
      data.config.policies.length === 1 &&
      !config.policies[0].agentUrl &&
      !hasSlack &&
      !config.policies[0].weekly &&
      config.policies[0].steps.length === 2
    ) {
      teamSetup = true;
      if (sessionStorage.getItem(setupKey()) === "connect") connect();
      else showTest();
    } else dashboard();
  } else {
    teamSetup = false;
    const checking = location.search.includes("checkout=complete") || !el("purchase").hidden;
    if (checking && !el("purchase").hidden) {
      status("Payment not confirmed yet. Check your receipt or contact support before subscribing again.");
      return;
    }
    status(checking ? "Waiting for payment confirmation. No need to subscribe again." : "");
    screen(checking ? "purchase" : "choice");
  }
}
handle(el("viewer"), async () => {
  if (!confirm("Replace any previous viewer key?")) return;
  const { token } = await request<{ token: string }>("viewer");
  field("viewer-key").value = "view_" + workspace + "_" + token;
  el("viewer-row").hidden = false;
});
handle(el("copy-viewer"), () => copy(field("viewer-key").value));
async function auth(action: string, extra: Record<string, unknown> = {}) {
  const res = await fetch(accountRelay + "/team/auth", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, ...extra }),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.message || "Sign-in failed.");
  return result;
}
async function passkey(action: "register" | "login" | "backup", legacy?: string) {
  const { id, options } = await auth(action, { legacy });
  const response =
    action === "login"
      ? await startAuthentication({ optionsJSON: options })
      : await startRegistration({ optionsJSON: options });
  await auth("verify", { id, response });
  if (action === "backup") return status("Backup passkey added.");
  admin = "";
  field("admin").value = "";
  await openWorkspace();
}
handle(el("login"), () => passkey("login"));
handle(el("register"), () => (legacy ? location.assign("https://captern.app/team") : passkey("register")));
handle(el("backup"), () => passkey("backup"));
handle(el("open"), async () => {
  const key = field("admin").value.trim();
  if (/^admin_[a-f0-9]{64}$/.test(key)) return passkey("register", key);
  if (!/^view_[a-f0-9]{64}_[a-f0-9]{32}$/.test(key)) throw new Error("Enter a valid admin or viewer key.");
  admin = key;
  try {
    await openWorkspace();
  } catch (error) {
    admin = "";
    throw error;
  }
});
handle(el("check"), openWorkspace);
handle(el("refresh"), openWorkspace);
handle(el("forget"), async () => {
  await auth("logout");
  sessionStorage.removeItem(setupKey());
  sessionStorage.removeItem(testKey());
  sessionStorage.removeItem(sessionKey);
  location.replace("/team");
});
for (const interval of ["month", "year"] as const)
  handle(el(interval), async () => {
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
  if (config.policies.some((p) => enabledAgents.has(p) && !p.agentUrl))
    return status("Enter an HTTPS webhook URL or disconnect the agent.");
  config.slack = field("remove-slack").checked
    ? ""
    : field("slack").value.trim() || (hasSlack ? "unchanged" : "");
  const members = config.members.map((m) => ({ ...m, key: m.key ? phoneKey(m.key) : "" }));
  render(await request<Dashboard>("save", { config: { ...config, members } }));
  el("resume-setup").hidden = true;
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
  sessionStorage.removeItem(setupKey());
  sessionStorage.removeItem(testKey());
  location.reload();
});
async function resume() {
  if (new URLSearchParams(location.search).has("free")) {
    el("access").hidden = true;
    beginSetup(false);
    return false;
  }
  if (!admin && !(await auth("session")).signedIn) return false;
  await openWorkspace();
  return true;
}
function routePicker(key: string, guided = false) {
  const display = node("input");
  display.readOnly = true;
  display.type = "password";
  display.setAttribute("aria-label", "Private endpoint");
  const copyButton = button("Copy", async () => {
    await copy(display.value);
    copyButton.textContent = "Copied ✓";
  });
  const choose = (index: number) => {
    const [name, slug, tip] = integrations[index];
    display.value = endpoint(RELAY_URL, key, slug);
    copyButton.textContent = slug === "curl" ? "Copy command" : "Copy URL";
    if (guided) {
      el("provider-help").textContent = tip;
      const link = el("provider-guide") as HTMLAnchorElement;
      link.href = slug === "curl" ? "/docs/api" : "/docs/integrations/" + slug;
      link.textContent = name + " setup guide ↗";
    }
  };
  choose(0);
  return row(
    select(
      "Integration",
      integrations.map(([name]) => name),
      0,
      choose,
    ),
    display,
    copyButton,
  );
}

const titles = {
  choice: "Get your first alert",
  purchase: "Activate Captern Team",
  phone: "Connect your phone",
  policy: "Choose who rings next",
  "test-phone": "Test your alert",
  connect: "Connect your monitor",
  done: "Phone setup complete",
};
let teamSetup = false;
let directKey = "";
let pollTest = 0;
// Only non-secret progress markers are kept for reloads in this tab.
const setupKey = () => "captern.setup." + workspace;
const testKey = () => setupKey() + ".test";
const routeKey = () => (teamSetup ? "team_" + workspace + "_" + config.policies[0].token : directKey);

function screen(id: keyof typeof titles) {
  stopPairing();
  window.clearInterval(pollTest);
  el("setup").hidden = false;
  el("clear").hidden = true;
  el("dashboard").hidden = el("activity").hidden = el("resume-setup").hidden = true;
  el("workspace-title").textContent = "Getting started";
  for (const page of Object.keys(titles)) el(page).hidden = page !== id;
  el("setup-error").textContent = "";
  el("setup-title").textContent = titles[id];
  if (id === "phone" && !field("first-url").value) pairPhone("first");
  if (id === "policy" && field("use-backup").checked && !field("second-url").value) pairPhone("second");
  el("account").hidden = !workspace;
  const steps = teamSetup ? ["phone", "policy", "test-phone", "connect"] : ["phone", "test-phone", "connect"];
  const index = steps.indexOf(id);
  el("progress").hidden = index < 0;
  el("policy-label").hidden = !teamSetup;
  el("step-label").textContent =
    index < 0 ? "CAPTERN" : (teamSetup ? "TEAM" : "FREE") + " · STEP " + (index + 1) + " OF " + steps.length;
  el("progress")
    .querySelectorAll("li:not([hidden])")
    .forEach((item, i) => {
      item.className = i === index ? "current" : i < index ? "complete" : "";
    });
  el("skip").hidden = !teamSetup || id === "connect";
  el("skip").textContent = id === "test-phone" ? "Open dashboard instead" : "Set up later";
  queueMicrotask(() => {
    if (!el("setup").hidden) el("setup-title").focus({ preventScroll: true });
  });
  if (el("setup").getBoundingClientRect().top < 90) el("setup").scrollIntoView({ block: "start" });
}
function dashboard() {
  stopPairing();
  window.clearInterval(pollTest);
  el("workspace-title").textContent = "Incident dashboard";
  el("setup").hidden = true;
  el("clear").hidden = false;
  el("dashboard").hidden = el("activity").hidden = false;
  el("resume-setup").hidden = !!config.members[0]?.name;
  sessionStorage.removeItem(setupKey());
  sessionStorage.removeItem(testKey());
}
function beginSetup(team: boolean) {
  teamSetup = team;
  el("phone-back").hidden = team;
  el("name-label").hidden = !team;
  status("");
  screen("phone");
}
handle(el("solo"), () => beginSetup(false));
handle(el("team-choice"), () => screen("purchase"));
handle(el("upgrade"), () => (workspace ? screen("purchase") : location.assign("/team")));
handle(el("plans-back"), () => {
  status("");
  screen("choice");
});
handle(el("phone-back"), () => (workspace ? screen("choice") : location.assign("/team")));
handle(el("policy-back"), () => screen("phone"));
handle(el("resume-setup"), () => beginSetup(true));
handle(el("skip"), () => {
  dashboard();
  status("Continue setup when you’re ready. Any active test continues until acknowledged or cancelled.");
});

function pairPhone(which: "first" | "second") {
  void showPairing(el(which + "-pair"), (key) => {
    field(which + "-url").value = key;
    el("setup-error").textContent = "";
    el(which + "-paired").hidden = false;
    if (which === "first") {
      if (!teamSetup || field("first-name").value.trim()) return checkedPhone(key);
      field("first-name").focus();
    } else field("second-name").focus();
  });
}
for (const which of ["first", "second"] as const) {
  handle(el(which + "-reset"), () => {
    field(which + "-url").value = "";
    el(which + "-paired").hidden = true;
    pairPhone(which);
  });
  field(which + "-url").oninput = () => {
    stopPairing();
    el(which + "-paired").hidden = true;
    if (!field(which + "-url").value) pairPhone(which);
  };
}
function responder(which: string) {
  const name = field(which + "-name").value.trim();
  if (!name) throw new Error("Enter a name so you can identify the responder in incident history.");
  return { name, key: phoneKey(field(which + "-url").value) };
}
function previewPolicy() {
  const backup = field("use-backup").checked;
  el("second").hidden = !backup;
  const minutes = Number(field("delay").value) / 60;
  const who = backup ? field("second-name").value.trim() || "your teammate" : "your phone";
  el("plan-summary").textContent =
    "Notify " +
    field("first-name").value.trim() +
    " now → alarm on " +
    who +
    " after " +
    minutes +
    (minutes === 1 ? " minute." : " minutes.") +
    " If delivery fails, the alarm starts immediately.";
}
field("use-backup").onchange = () => {
  previewPolicy();
  if (field("use-backup").checked && !field("second-url").value) pairPhone("second");
  else stopPairing();
};
field("delay").onchange = field("second-name").oninput = previewPolicy;
handle(el("verify-phone"), async () => {
  if (!field("first-url").value.trim()) {
    (el("manual") as HTMLDetailsElement).open = true;
    throw new Error("Scan the code with Captern, or paste your push URL to continue.");
  }
  const key = teamSetup ? responder("first").key : phoneKey(field("first-url").value);
  if (!el("first-paired").hidden) return checkedPhone(key);
  const check = await fetch(RELAY_URL + "/register/" + key, { cache: "no-store" });
  if (check.status === 404)
    throw new Error(
      "Phone not found. Open Captern, check Setup and copy the latest push URL from Integrate.",
    );
  if (!check.ok || !(await check.json()).data?.registered)
    throw new Error("Couldn’t check your phone. Check your connection and try again.");
  if (el("phone").hidden || phoneKey(field("first-url").value) !== key) return;
  checkedPhone(key);
});
function checkedPhone(key: string) {
  if (!teamSetup) {
    directKey = key;
    return showTest();
  }
  el("first-person").textContent = field("first-name").value.trim();
  previewPolicy();
  screen("policy");
}
handle(el("create-policy"), async () => {
  const members = [responder("first")];
  if (field("use-backup").checked) {
    members.push(responder("second"));
    if (members[1].key === members[0].key) throw new Error("Choose a different phone for your teammate.");
  }
  const policy = defaultPolicy();
  policy.steps[1].delay = Number(field("delay").value);
  policy.steps[1].target = members.length - 1;
  const latest = await request<Dashboard>("read");
  if (latest.config.policies.length)
    throw new Error("This workspace was configured elsewhere. Reload to see the saved policy.");
  const saved = await request<Dashboard>("save", { config: { members, policies: [policy], slack: "" } });
  render(saved);
  field("first-url").value = field("second-url").value = "";
  sessionStorage.setItem(setupKey(), "test");
  showTest();
});

function showTest() {
  screen("test-phone");
  el("test-result").textContent = "";
  el("received").hidden = el("cancel-test").hidden = true;
  el("try-page").hidden = false;
  el("test-back").hidden = teamSetup;
  el("try-page").textContent = teamSetup ? "Start test escalation" : "Send test notification";
  el("test-instructions").textContent = teamSetup
    ? "This is a real escalation. Acknowledge the notification in Captern to stop the alarm. A failed push advances immediately."
    : "Keep your phone nearby. We’ll send one notification without starting an alarm.";
  if (teamSetup) {
    const step = config.policies[0].steps[1];
    if (step)
      el("test-instructions").append(
        " After " +
          step.delay +
          " seconds without a response, " +
          config.members[step.target].name +
          " gets the alarm.",
      );
    const pending = sessionStorage.getItem(testKey());
    if (pending) watchTest(pending);
  }
}
handle(el("test-back"), () => {
  field("first-url").value = directKey = "";
  el("first-paired").hidden = true;
  screen("phone");
});
handle(el("try-page"), async () => {
  const title = "Captern setup " + random().slice(0, 8);
  const response = await fetch(RELAY_URL + "/push", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      device_key: routeKey(),
      title,
      mode: "notification",
      body: teamSetup
        ? "Acknowledge this test to stop escalation."
        : "Your phone is connected. Return to setup to add your monitor.",
    }),
  });
  if (!response.ok)
    throw new Error("Test failed. Check notification permissions and your saved phone, then try again.");
  if (el("test-phone").hidden) return;
  if (teamSetup) {
    sessionStorage.setItem(testKey(), title);
    watchTest(title);
  } else {
    el("test-result").textContent = "Test sent. Look for “" + title + "” on your phone.";
    el("try-page").textContent = "Send again";
    el("received").hidden = false;
  }
});
function watchTest(title: string) {
  el("try-page").hidden = true;
  el("test-result").textContent = "Waiting for acknowledgement in the app…";
  const refresh = async () => {
    const data = await request<Dashboard>("read");
    if (sessionStorage.getItem(testKey()) !== title || el("test-phone").hidden) return;
    drawHistory(data.history);
    const run = incidents.find((e) => e.title === title);
    if (!run) {
      el("test-result").textContent =
        "Looking for the test in incident history. If it has expired, open the dashboard to send a new one.";
      return;
    }
    if (run.state === "acknowledged") {
      sessionStorage.removeItem(testKey());
      return connect();
    }
    if (run.state === "cancelled" || run.state === "resolved") {
      sessionStorage.removeItem(testKey());
      showTest();
      el("test-result").textContent = "Test stopped. You can try again.";
      return;
    }
    const last = run.attempts.at(-1);
    el("test-result").textContent = last
      ? last.name +
        " · " +
        last.mode +
        " · " +
        last.status +
        ". Acknowledge on the phone or stop the test here."
      : "Waiting for the first notification…";
    el("cancel-test").hidden = false;
  };
  let refreshing = false;
  const check = () => {
    if (refreshing || document.hidden) return;
    refreshing = true;
    return refresh()
      .catch(() => {
        el("test-result").textContent =
          "Couldn’t refresh. Retrying… Open the dashboard to check incident history.";
      })
      .finally(() => {
        refreshing = false;
      });
  };
  pollTest = window.setInterval(check, 3000);
  void check();
}
handle(el("cancel-test"), async () => {
  const run = incidents.find((e) => e.title === sessionStorage.getItem(testKey()));
  if (!run) return;
  drawHistory((await request<Dashboard>("cancel", { id: run.id })).history);
  sessionStorage.removeItem(testKey());
  showTest();
  el("test-result").textContent = "Future steps stopped. Dismiss any active alarm on your phone.";
});
function connect() {
  if (teamSetup) sessionStorage.setItem(setupKey(), "connect");
  screen("connect");
  el("test-success").textContent = teamSetup
    ? "Test acknowledged. Escalation stopped."
    : "You confirmed the notification arrived.";
  el("setup-route").replaceChildren(routePicker(routeKey(), true));
  el("finish").textContent = teamSetup ? "Open dashboard" : "Finish setup";
}
handle(el("received"), connect);
handle(el("another"), connect);
handle(el("finish"), () => {
  if (!teamSetup) return screen("done");
  dashboard();
  status("Production is ready. Add responders, edit escalation steps or connect an agent below.");
});

resume()
  .then((signedIn) => {
    if (!signedIn) return;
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
  .catch((e) => {
    if (admin) {
      sessionStorage.removeItem(sessionKey);
      admin = "";
    }
    status(e.message);
  });
