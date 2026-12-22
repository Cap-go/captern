import { showPairing, stopPairing } from "./pair";
import { phoneKey, integrations, endpoint, prepareDevice } from "./setup";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { RELAY_URL } from "./config";
import { renderPolicies } from "./policy-editor";
import type { Config, Member, Policy } from "../../server/src/team-types";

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
  el(el("access").hidden ? "status" : "login-status").textContent = msg;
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
    if (el("access").contains(button)) status("");
    el("setup-error").textContent = "";
    const setupAction = el("setup").contains(button);
    const authAction = el("access").contains(button);
    if (authAction) el("access").inert = true;
    if (setupAction) el("setup").inert = true;
    button.setAttribute("disabled", "");
    try {
      await fn();
    } catch (e) {
      const message =
        e instanceof Error && e.name === "NotAllowedError"
          ? "Passkey request cancelled or timed out. Try again when you’re ready."
          : e instanceof Error
            ? e.message
            : "Please try again.";
      if (el("setup").contains(button)) el("setup-error").textContent = message;
      else status(message);
    } finally {
      if (authAction) el("access").inert = false;
      if (setupAction) el("setup").inert = false;
      if (button.id !== "save" || dirty) button.removeAttribute("disabled");
    }
  };
}
function button(text: string, fn: () => unknown) {
  const b = node("button", text);
  b.type = "button";
  handle(b, fn);
  return b;
}
function input(label: string, value: string, change: (v: string) => void, type = "text") {
  const n = node("input");
  n.value = value;
  n.name = label;
  n.type = type;
  n.autocomplete = "off";
  n.oninput = () => change(n.value);
  return n;
}
function select(label: string, options: string[], index: number, change: (i: number) => void) {
  const n = node("select");
  n.setAttribute("aria-label", label);
  n.name = label;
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
const views = {
  policies: ["Escalation policies", "policy-panel"],
  devices: ["Devices", "device-panel"],
  incidents: ["Incident history", "activity"],
  integrations: ["Integrations", "integration-panel"],
  billing: ["Settings", "billing"],
} as const;
type View = keyof typeof views;
let activeView: View = "policies";
let dirty = false;
const savedMembers = new WeakSet<Member>();
function preventLoss(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}
function setDirty(value: boolean) {
  dirty = value;
  el("route-warning").hidden = !value;
  field("save").disabled = !value;
  el("refresh").textContent = value ? "Discard changes" : "Reload";
  el("resume-setup").hidden = value || el("first-device").hidden;
  if (value) window.addEventListener("beforeunload", preventLoss);
  else window.removeEventListener("beforeunload", preventLoss);
}
function changed() {
  setDirty(true);
  status("");
  el("policy-count").textContent = String(config.policies.length);
}
function showConsole() {
  el("access").hidden = el("loading").hidden = true;
  el("console").hidden = false;
}
function closeMenu() {
  el("sections-toggle").setAttribute("aria-expanded", "false");
}
el("sections-toggle").onclick = () => {
  const toggle = el("sections-toggle");
  toggle.setAttribute("aria-expanded", String(toggle.getAttribute("aria-expanded") !== "true"));
};
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && el("sections-toggle").getAttribute("aria-expanded") === "true") {
    closeMenu();
    el("sections-toggle").focus();
  }
});
function view(key: View) {
  const viewer = admin.startsWith("view_");
  if (viewer && key !== "incidents") return;
  stopPairing();
  status("");
  activeView = key;
  closeMenu();
  el("page-header").hidden = false;
  el("sidebar").hidden = viewer;
  el("dashboard").hidden = viewer || key === "incidents";
  el("editor-actions").hidden = key === "incidents" || key === "billing";
  for (const [name, [, panel]] of Object.entries(views)) el(panel).hidden = name !== key;
  for (const item of document.querySelectorAll<HTMLElement>("[data-section]")) {
    if (item.dataset.section === key) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  el("workspace-title").textContent = views[key][0];
  document.title = views[key][0] + " · Captern";
  window.history.replaceState(null, "", "#" + key);
  window.scrollTo({ top: 0, behavior: "instant" });
  el("workspace-title").focus({ preventScroll: true });
}
for (const item of document.querySelectorAll<HTMLElement>("[data-section]")) {
  handle(item, async () => {
    const key = item.dataset.section as View;
    view(key);
    if (key === "incidents") await history();
  });
}
function policies() {
  renderPolicies(config, enabledAgents, changed, status, random);
  el("policy-count").textContent = String(config.policies.length);
}
function members() {
  stopPairing();
  el("members").replaceChildren();
  config.members.forEach((m, i) => {
    const saved = savedMembers.has(m);
    const device = node("article");
    device.className = "device";
    const title = node("h2", "Device " + (i + 1));
    const state = node("span", saved ? "Saved" : "New");
    title.append(state);
    const name = input("name-" + i, m.name, (v) => {
      m.name = v;
      changed();
    });
    name.placeholder = "Responder name";
    name.maxLength = 60;
    name.onchange = policies;
    const nameLabel = node("label", "Responder name");
    nameLabel.append(name);
    const keyField = input(
      "device-" + i,
      m.key,
      (v) => {
        stopPairing();
        m.key = v;
        changed();
      },
      "password",
    );
    keyField.placeholder = saved ? "Saved · leave blank to keep" : "Paste a device key or private URL";
    const keyLabel = node("label", "Device ID or push URL");
    keyLabel.append(keyField);
    const qr = node("div");
    const pair = button("Pair by QR", () =>
      showPairing(qr, (key) => {
        m.key = keyField.value = key;
        changed();
        status("Phone paired. Save changes to connect it to your workspace.");
      }),
    );
    const controls = row(nameLabel, keyLabel, pair);
    // The relay retains masked keys by position, so only the last row can be removed.
    if (i === config.members.length - 1 && i > 0) {
      controls.append(
        button("Remove", () => {
          if (config.policies.some((p) => p.steps.some((step) => step.target === i)))
            return status("Reassign this device’s steps in Policies before removing it.");
          config.members.pop();
          changed();
          members();
          policies();
        }),
      );
    }
    device.append(title, controls, qr);
    el("members").append(device);
  });
  const full = config.members.length >= 10;
  el("device-count").textContent = String(config.members.length);
  el("add-member").hidden = el("policy-device").hidden = full;
}
function addDevice(key = "") {
  view("devices");
  if (config.members.length >= 10) return status("Team supports up to 10 devices.");
  const last = config.members.at(-1)!;
  if (!savedMembers.has(last) && !last.key && !last.name) last.key = key;
  else config.members.push({ name: "", key });
  members();
  policies();
  changed();
  el("members").lastElementChild!.querySelector("input")!.focus();
  if (key) status("Device ID added to your draft. Enter a responder name and save changes.");
}
async function copy(value: string) {
  await navigator.clipboard.writeText(value);
  status("Copied to clipboard. Keep it private.");
}
function routes() {
  el("routes").replaceChildren();
  if (!config.policies.length)
    el("routes").append(node("p", "Save your first device and policy to get a private URL."));
  for (const p of config.policies) {
    const key = "team_" + workspace + "_" + p.token;
    const route = node("article");
    route.append(
      node("h2", p.name),
      routePicker(key),
      row(
        button("Send test", async () => {
          if (dirty) return status("Save or discard your changes before testing a policy.");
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
    el("routes").append(route);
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
  config.members.forEach((member) => savedMembers.add(member));
  el("first-device").hidden = el("resume-setup").hidden = !!config.members.length;
  routes();
  if (!config.members.length) config.members.push({ name: "", key: "" });
  if (!config.policies.length) config.policies.push(defaultPolicy());
  members();
  policies();
  drawHistory(d.history);
  setDirty(false);
}
async function openWorkspace() {
  if (admin.startsWith("view_")) {
    await history();
    sessionStorage.setItem(sessionKey, admin);
    field("admin").value = "";
    field("device-id").value = "";
    showConsole();
    el("account").hidden = false;
    el("plan").textContent = "Read only";
    view("incidents");
    return;
  }

  const billing = await request<{ workspace: string; until: number }>("billing");
  workspace = billing.workspace;
  const paid = billing.until > Date.now();
  const device = field("device-id").value.trim();
  if (paid) {
    const data = await request<Dashboard>("read");
    showConsole();
    el("account").hidden = false;
    el("plan").textContent = "Team beta · Admin";
    el("billing-period").textContent = "Team is active through " + date(billing.until) + ".";
    const fresh = !data.config.policies.length;
    render(data);
    if (device) {
      field("device-id").value = "";
      dashboard("devices");
      addDevice(device);
    } else if (fresh) dashboard(location.hash === "#billing" ? "billing" : "devices");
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
    } else {
      const requested = location.hash.slice(1);
      dashboard(Object.hasOwn(views, requested) ? (requested as View) : "policies");
    }
  } else {
    showConsole();
    el("plan").textContent = "Free";
    teamSetup = false;
    if (device) {
      field("first-url").value = device;
      field("device-id").value = "";
      return beginSetup(false);
    }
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
function deviceDraft() {
  const device = field("device-id").value.trim();
  if (device) field("device-id").value = phoneKey(device);
}
el("switch-auth").onclick = () => {
  const signup = !el("login").hidden;
  el("login").hidden = signup;
  el("register").hidden = !signup;
  el("auth-title").textContent = signup ? "Create an account" : "Sign in to Captern";
  el("auth-intro").textContent = signup
    ? "Create a passkey with Face ID, a fingerprint or your device PIN. Team policies require a subscription."
    : "Manage your devices, escalation policies and incidents.";
  el("auth-prompt").textContent = signup ? "Already registered?" : "New to Captern?";
  el("switch-auth").textContent = signup ? "Sign in" : "Create an account";
  status("");
};
field("device-id").onkeydown = (event) => {
  if (event.key === "Enter") el(el("login").hidden ? "register" : "login").click();
};
handle(el("login"), () => {
  deviceDraft();
  return passkey("login");
});
handle(el("register"), () => {
  deviceDraft();
  return legacy ? location.assign("https://captern.app/team") : passkey("register");
});
handle(el("direct"), () => {
  deviceDraft();
  field("first-url").value = field("device-id").value;
  field("device-id").value = "";
  beginSetup(false);
});
handle(el("backup"), () => passkey("backup"));
handle(el("setup-backup"), () => passkey("backup"));
handle(el("open"), async () => {
  const key = field("admin").value.trim();
  if (/^admin_[a-f0-9]{64}$/.test(key)) {
    deviceDraft();
    return passkey("register", key);
  }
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
async function updateWorkspace(action: () => Promise<void>) {
  // Neither a late QR approval nor a new edit should be overwritten by the response.
  stopPairing();
  el("console").inert = true;
  try {
    await action();
  } finally {
    el("console").inert = false;
  }
}
handle(el("refresh"), async () => {
  if (dirty && !confirm("Discard unsaved changes across all sections?")) return;
  await updateWorkspace(openWorkspace);
});
handle(el("forget"), async () => {
  if (dirty && !confirm("Discard unsaved changes and sign out?")) return;
  await auth("logout");
  setDirty(false);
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
handle(el("add-member"), () => addDevice());
handle(el("policy-device"), () => addDevice());
handle(el("to-policies"), () => view("policies"));
field("slack").oninput = field("remove-slack").onchange = changed;
handle(el("add-policy"), () => {
  config.policies.push({ ...defaultPolicy(), name: "Policy " + (config.policies.length + 1) });
  policies();
  changed();
  el("policies").lastElementChild!.querySelector("input")!.focus();
});
handle(el("save"), async () => {
  const members: Member[] = [];
  for (const [i, m] of config.members.entries()) {
    try {
      members.push(prepareDevice(m, savedMembers.has(m)));
    } catch (error) {
      view("devices");
      el("members").children[i].querySelectorAll("input")[m.name.trim() ? 1 : 0].focus();
      throw error;
    }
  }
  const invalid = el("policies").querySelector<HTMLInputElement>("input:invalid");
  if (invalid) {
    view("policies");
    invalid.closest("details")?.setAttribute("open", "");
    invalid.reportValidity();
    return;
  }
  if (config.policies.some((p) => enabledAgents.has(p) && !p.agentUrl)) {
    view("policies");
    return status("Enter an HTTPS webhook URL or disconnect the agent.");
  }
  config.slack = field("remove-slack").checked
    ? ""
    : field("slack").value.trim() || (hasSlack ? "unchanged" : "");
  const firstSave = !el("first-device").hidden;
  await updateWorkspace(async () => {
    const data = await request<Dashboard>("save", { config: { ...config, members } });
    render(data);
  });
  view(firstSave ? "policies" : activeView);
  status(firstSave ? "Device saved. Review your Production policy below." : "Changes saved.");
});
handle(el("clear"), async () => {
  if (
    !confirm(
      "Permanently remove responders, policies and history? This stops escalation but does not cancel Stripe billing.",
    )
  )
    return;
  await request("clear");
  setDirty(false);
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
  display.name = "private-endpoint";
  display.setAttribute("aria-label", "Private endpoint");
  const copyButton = button("Copy", async () => {
    if (!guided && dirty) return status("Save or discard your changes before copying an endpoint.");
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
  showConsole();
  el("sidebar").hidden = el("page-header").hidden = true;
  el("free-login").hidden = !!workspace;
  el("setup-account").hidden = !workspace;
  el("setup").hidden = false;
  el("clear").hidden = true;
  el("dashboard").hidden = el("activity").hidden = el("resume-setup").hidden = true;
  document.title = titles[id] + " · Captern";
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
function dashboard(key: View = "policies") {
  stopPairing();
  window.clearInterval(pollTest);
  el("setup").hidden = el("setup-account").hidden = el("free-login").hidden = true;
  el("clear").hidden = el("account").hidden = false;
  el("resume-setup").hidden = el("first-device").hidden;
  sessionStorage.removeItem(setupKey());
  sessionStorage.removeItem(testKey());
  view(key);
}
function beginSetup(team: boolean) {
  teamSetup = team;
  el("setup-phone-intro").textContent = team
    ? "Allow notifications in the app’s Setup tab, then pair your phone below."
    : "Free alerts go directly to your phone. Only Team saves devices and escalation policies to your account.";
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
handle(el("resume-setup"), () => {
  if (dirty) return status("Save or discard your draft before starting guided setup.");
  beginSetup(true);
});
handle(el("skip"), () => {
  dashboard(config.members[0]?.name ? "policies" : "devices");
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
    field("first-url").focus();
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
  status("Production is ready. Edit the escalation steps or add another device.");
});

resume()
  .then((signedIn) => {
    if (!signedIn) {
      if (el("setup").hidden) el("access").hidden = false;
      return;
    }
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
    el("access").hidden = false;
    status(e.message);
  })
  .finally(() => {
    el("loading").hidden = true;
  });
