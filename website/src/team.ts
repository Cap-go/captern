import { closeMenu } from "./console";
import { initAdmin } from "./admin";
import { drawOverview, summarizeIncidents, duration } from "./overview";
import { initPersonal } from "./personal";
import { showPairing, stopPairing } from "./pair";
import { phoneKey, integrations, endpoint, prepareDevice } from "./setup";
import { startAuthentication } from "@simplewebauthn/browser";
import { initEmailLogin, readAccountLink } from "./email-login";
import {
  dashboardPaths,
  pagePathChanged,
  requestedView,
  setPagePath,
  viewForPath,
  viewPath,
  type View,
} from "./routes";
import { RELAY_URL } from "./config";
import { renderPolicies } from "./policy-editor";
import type { Config, Member, Policy } from "../../server/src/team-types";

const legacy = location.hostname === "ringops.link";
// Only authenticated requests need the original passkey and cookie origin.
const accountRelay = legacy ? "https://api.ringops.link" : RELAY_URL;
if (legacy) {
  document.getElementById("legacy-access")!.hidden = true;
}

export interface HistoryEntry {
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
// Checkout returns to the apex domain. Keep sign-in on the same origin.
if (location.hostname === "www.captern.app")
  location.replace("https://captern.app" + location.pathname + location.search + location.hash);
const currentUrl = () => new URL(location.href);
const checkoutComplete = () => currentUrl().searchParams.get("checkout") === "complete";
const sessionKey = "ringops.team";
let initialLink = readAccountLink();
const oldKey = initialLink ? "" : sessionStorage.getItem(sessionKey) || "";
let viewerKey = oldKey.startsWith("view_") ? oldKey : "";
if (oldKey.startsWith("admin_")) {
  field("workspace-key").value = oldKey;
  field("workspace-key").closest("details")!.open = true;
  sessionStorage.removeItem(sessionKey);
}
let workspace = "";
let config: Config;
let hasSlack = false;
type Billing = {
  workspace: string;
  email: string;
  verified: boolean;
  until: number;
  paidUntil: number;
  grant: "team" | "trial" | null;
  trialUntil: number | null;
  admin: boolean;
};
type Checkout = { url: string } | { verificationRequired: true } | { active: true };

async function request<T>(action: string, extra: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch(accountRelay + "/team", {
    method: "POST",
    credentials: "include",
    headers: {
      ...(viewerKey ? { authorization: "Bearer " + viewerKey } : {}),
      "content-type": "application/json",
    },
    body: JSON.stringify({ action, ...extra }),
  });
  if (action.startsWith("admin-") && (r.status === 401 || r.status === 403)) {
    siteAdmin = false;
    adminLink.hidden = true;
    el("role").textContent = "Workspace owner";
    if (activeView === "admin") {
      view("overview", false);
      status(r.status === 401 ? "Please sign in again." : "You no longer have administrator access.");
    }
  }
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
  overview: ["Overview", "overview", "Your devices, escalation policies and recent incidents."],
  policies: [
    "Escalation policies",
    "policy-panel",
    "Choose who gets paged and how long to wait for a response.",
  ],
  devices: ["Devices", "device-panel", "Add up to 10 phones using a device ID, push URL or QR code."],
  incidents: ["Incidents", "activity", "The latest 100 incidents from the past 30 days."],
  integrations: [
    "Integrations",
    "integration-panel",
    "Connect a monitor to a saved policy or send a test alert.",
  ],
  billing: ["Settings & billing", "billing", "Manage access to your workspace and your subscription."],
  admin: ["Admin", "admin-panel", "Manage accounts, Team access and trials."],
} as const;
type Plan = "team" | "free" | "viewer";
const personal = {
  policies: ["Personal policy", "personal-policy", "Choose how an alert reaches your phone."],
  devices: ["Devices", "personal-device", "Manage your phone for this session."],
  integrations: [
    "Integrations",
    "personal-integrations",
    "Create a private endpoint for your monitoring tool.",
  ],
  incidents: ["Incidents", "personal-history", "Direct alerts are stored on your phone."],
  overview: ["Overview", "overview", "Set up alerts for your phone and connect your monitoring tools."],
  billing: views.billing,
  admin: views.admin,
} as const;
let activeView: View = "overview";
let pageRevision = 0;
let plan: Plan = "free";
let savedConfig: Config | undefined;
let directKey = "";
const refreshPersonal = initPersonal(() => directKey);
const accounts = initAdmin(request);
const adminLink = document.querySelector<HTMLElement>('[data-section="admin"]')!;
let siteAdmin = false;
let dirty = false;
const savedMembers = new WeakSet<Member>();
function preventLoss(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = true;
}
function pageActions() {
  const team = plan === "team";
  const setup = !el("setup").hidden;
  const full = team && config.members.length >= 10;
  el("editor-actions").hidden = !team || !dirty;
  el("page-actions").hidden = setup;
  el("refresh").hidden = activeView !== "overview" || plan === "free" || dirty;
  el("overview-device").hidden =
    activeView !== "overview" || plan === "viewer" || full || (!team && !!directKey);
  el("resume-setup").hidden = !team || activeView !== "devices" || dirty || el("first-device").hidden;
  el("add-member").hidden = !team || activeView !== "devices" || full;
  el("policy-device").hidden = !team || activeView !== "policies" || full;
  el("add-policy").hidden = !team || activeView !== "policies" || config.policies.length >= 3;
}
function setDirty(value: boolean) {
  dirty = value;
  el("route-warning").hidden = !value;
  field("save").disabled = !value;
  if (value) window.addEventListener("beforeunload", preventLoss);
  else window.removeEventListener("beforeunload", preventLoss);
  pageActions();
}
function changed() {
  setDirty(true);
  status("");
}
function overview() {
  drawOverview({ plan, config: savedConfig, history: incidents, connected: !!directKey });
}
function showConsole(next: Plan, billing?: Billing) {
  plan = next;
  const { email = "", verified = false } = billing ?? {};
  const viewer = plan === "viewer";
  const guest = !viewer && !workspace;
  siteAdmin = billing?.admin === true;
  adminLink.hidden = !siteAdmin;
  // Modified clicks and opening links in new tabs use the same paths as
  // in-place navigation, including guest setup and the original passkey host.
  const url = currentUrl();
  for (const link of document.querySelectorAll<HTMLAnchorElement>("#console a[href]")) {
    const key = link.origin === url.origin && viewForPath(link.pathname);
    if (key) link.href = viewPath(key, url);
  }
  field("password").value = "";
  el("access").hidden = el("loading").hidden = true;
  el("console").hidden = false;
  el("console").dataset.plan = plan;
  const policyLink = document.querySelector<HTMLElement>('[data-section="policies"]')!;
  policyLink.title = plan === "free" ? "Personal policy" : "Escalation policies";
  policyLink.setAttribute("aria-label", policyLink.title);
  policyLink.querySelector("span")!.textContent = policyLink.title;
  el("account").hidden = guest;
  el("free-login").hidden = !guest;
  el("identity").textContent = viewer ? "Team workspace" : email;
  el("identity").title = email;
  el("account-email").textContent = email;
  el("role").textContent = viewer ? "Read-only viewer" : siteAdmin ? "Site administrator" : "Workspace owner";
  el("plan").textContent = viewer ? "Viewer" : plan === "team" ? "Team" : "Free";
  el("sharing").hidden = el("delete-group").hidden = plan !== "team";
  el("team-choice").hidden = guest || plan !== "free";
  el("email-group").hidden = !email;
  el("stripe-billing").hidden = !!billing?.grant && billing.paidUntil <= Date.now();
  if (!verified)
    el("verification-note").textContent = "You can use your workspace without verifying your email.";
  showVerification(verified);
  el("signin-for-team").hidden = !guest;
  if (plan === "free") {
    el("billing-period").textContent =
      "Free includes one phone and personal webhooks. Team adds up to 10 phones, escalation policies and shared incident history for $9 a month or $90 a year.";
    el("device-count").textContent = el("policy-count").textContent = el("incident-count").textContent = "";
    if (billing?.trialUntil)
      el("billing-period").prepend("Your Team trial ended on " + date(billing.trialUntil) + ". ");
  } else if (billing) {
    const paid = billing.paidUntil > Date.now();
    const period = [];
    if (billing.grant === "team") period.push("Your Team access is permanent.");
    if (billing.trialUntil && billing.trialUntil > Date.now()) {
      period.push("Your Team trial ends on " + date(billing.trialUntil) + ".");
      if (!paid) el("plan").textContent = "Team trial";
    }
    if (paid) period.push("Your subscription is paid through " + date(billing.paidUntil) + ".");
    el("billing-period").textContent = period.join(" ");
  }
}
function selectPage(key: View, panel: string, title: string, subtitle: string, push: boolean) {
  if (activeView === "admin" && key !== "admin") accounts.close();
  stopPairing();
  window.clearInterval(pollTest);
  status("");
  pageRevision++;
  activeView = key;
  closeMenu();
  for (const section of document.querySelectorAll<HTMLElement>(".console-main > section"))
    section.hidden = section.id !== panel;
  for (const item of document.querySelectorAll<HTMLElement>("[data-section]")) {
    if (item.dataset.section === key) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  el("workspace-title").textContent = el("crumb").textContent = title;
  el("subtitle").textContent = subtitle;
  for (const step of Object.keys(titles)) el(step).hidden = true;
  el("page-header").hidden = panel === "setup" && plan === "team";
  document.title = title + " · Captern";
  setPagePath(viewPath(key, currentUrl(), panel === "setup"), push);
  pageActions();
  window.scrollTo({ top: 0, behavior: "instant" });
  if (!el("page-header").hidden) el("workspace-title").focus({ preventScroll: true });
}
function view(key: View, push = true) {
  if (key === "admin" && !siteAdmin) key = "overview";
  if (plan === "viewer" && key !== "incidents") key = "overview";
  if (plan === "free" && key === "devices" && !directKey) return beginSetup(false, push);
  const [title, panel, description] = (plan === "free" ? personal : views)[key];
  const subtitle =
    plan === "viewer" && key === "overview"
      ? "Read-only access to your team’s incident history."
      : description;
  selectPage(key, panel, title, subtitle, push);
  if (key === "admin") accounts.open();
  if (key === "overview") overview();
  if (plan === "free" && (key === "policies" || key === "integrations")) refreshPersonal();
}
function navigate(key: View, push = true) {
  if (plan === "team" && !el("setup").hidden) sessionStorage.removeItem(setupKey());
  view(key, push);
  if (key === "billing") void refreshVerification();
  if (plan !== "free" && (activeView === "incidents" || activeView === "overview"))
    history().catch((error) => status(error.message));
}
el("console").addEventListener("click", (event) => {
  if (!(event.target instanceof Element) || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
    return;
  const link = event.target.closest("a");
  if (!link || link.origin !== location.origin || link.target || link.hasAttribute("download")) return;
  const key = viewForPath(link.pathname);
  if (!key) return;
  event.preventDefault();
  navigate(key);
});
window.addEventListener("popstate", () => {
  // A pasted email link can navigate within an already open login page.
  if (/^#(verify|reset)=/.test(location.hash)) {
    if (el("access").hidden || el("access").inert) return location.reload();
    return openLink(readAccountLink()!);
  }
  if (!pagePathChanged()) return;
  if (el("console").hidden) {
    if (!el("access").hidden && !el("access").inert) showAccess();
    return;
  }
  if (el("console").inert) {
    setPagePath(viewPath(activeView, currentUrl()), false);
    return;
  }
  navigate(requestedView(currentUrl()), false);
});
function policies() {
  renderPolicies(config, enabledAgents, changed, status, random);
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
  pageActions();
}
function addDevice(key = "", push = true) {
  view("devices", push);
  if (config.members.length >= 10) return status("Team supports up to 10 devices.");
  const last = config.members.at(-1)!;
  if (!savedMembers.has(last) && !last.key && !last.name) {
    last.key = key;
    if (key) changed();
  } else {
    config.members.push({ name: "", key });
    changed();
  }
  members();
  policies();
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
let historyRevision = 0;
function drawHistory(entries: HistoryEntry[]) {
  historyRevision++;
  incidents = entries;
  const now = Date.now();
  const pending = (e: HistoryEntry) => !e.informational && (e.state === "open" || e.state === "exhausted");
  const late = (e: HistoryEntry) => pending(e) && !!e.respondBy && e.respondBy < now;
  const summary = summarizeIncidents(entries, now);
  el("pending-count").textContent = String(summary.pending);
  el("late-count").textContent = String(summary.late);
  el("median").textContent = summary.median;
  el("incident-count").textContent = summary.pending ? String(summary.pending) : "";
  if (!el("overview").hidden) overview();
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
    if (!viewerKey.startsWith("view_") && pending(e))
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
  const revision = ++historyRevision;
  const data = await request<Dashboard>("read");
  if (revision === historyRevision && plan !== "free") drawHistory(data.history);
}
handle(el("refresh-history"), history);
field("search").oninput = () => drawHistory(incidents);
field("filter").onchange = () => drawHistory(incidents);
field("workspace-key").onkeydown = (event) => {
  if (event.key === "Enter") el("open").click();
};
window.setInterval(() => {
  if (
    plan !== "free" &&
    (!el("activity").hidden || !el("overview").hidden) &&
    !document.hidden &&
    !el("history").contains(document.activeElement)
  )
    history().catch(() => status("Could not refresh incident history. Check your connection and sign-in."));
}, 30000);
function render(d: Dashboard) {
  hasSlack = d.config.hasSlack;
  // Build editors from a copy so unsaved rows never appear on Overview.
  savedConfig = { members: d.config.members, policies: d.config.policies, slack: "" };
  config = structuredClone(savedConfig);
  el("device-count").textContent = config.members.length ? String(config.members.length) : "";
  el("policy-count").textContent = config.policies.length ? String(config.policies.length) : "";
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
  const target = requestedView(currentUrl());
  const revision = pageRevision;
  if (viewerKey.startsWith("view_")) {
    const data = await request<Dashboard>("read");
    sessionStorage.setItem(sessionKey, viewerKey);
    field("workspace-key").value = field("device-id").value = "";
    showConsole("viewer");
    drawHistory(data.history);
    view(target, false);
    return;
  }
  const billing = await request<Billing>("billing");
  if (revision !== pageRevision) return;
  workspace = billing.workspace;
  const device = field("device-id").value.trim();
  if (billing.until > Date.now()) {
    const data = await request<Dashboard>("read");
    if (revision !== pageRevision) return;
    const justPaid = (!el("setup").hidden && !el("purchase").hidden) || checkoutComplete();
    showConsole("team", billing);
    render(data);
    if (device) {
      field("device-id").value = "";
      addDevice(device, false);
    } else if (
      target === "devices" &&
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
      view(justPaid ? "overview" : target, false);
    }
    return;
  }
  showConsole("free", billing);
  setDirty(false);
  teamSetup = false;
  if (device) {
    field("first-url").value = device;
    field("device-id").value = "";
    return beginSetup(false, false);
  }
  if (!el("purchase").hidden && !el("setup").hidden) {
    return status(
      "Payment not confirmed yet. Check your receipt or contact support before subscribing again.",
    );
  }
  if (checkoutComplete()) {
    screen("purchase", false);
    return status("Waiting for payment confirmation. No need to subscribe again.");
  }
  view(target, false);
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
function deviceDraft() {
  const device = field("device-id").value.trim();
  if (device) field("device-id").value = phoneKey(device);
}
const { linkWorkspace, openLink, showAccess } = initEmailLogin({
  auth,
  deviceDraft,
  openWorkspace: async (notice) => {
    sessionStorage.removeItem(sessionKey);
    viewerKey = "";
    field("workspace-key").value = "";
    await openWorkspace();
    if (notice) status(notice);
  },
});
handle(el("legacy-login"), async () => {
  deviceDraft();
  const { id, options } = await auth("login");
  const response = await startAuthentication({ optionsJSON: options });
  const result = await auth("verify", { id, response });
  field("workspace-key").value = "";
  if (!result.email) return linkWorkspace({ linkWorkspace: result.linkWorkspace ?? "" });
  await openWorkspace();
});
handle(el("direct"), () => {
  deviceDraft();
  field("first-url").value = field("device-id").value;
  field("device-id").value = "";
  setPagePath(dashboardPaths.devices + "?free=1", false);
  showConsole("free");
  beginSetup(false, false);
});
handle(el("open"), async () => {
  const key = field("workspace-key").value.trim();
  if (/^admin_[a-f0-9]{64}$/.test(key)) {
    field("workspace-key").value = "";
    return linkWorkspace({ legacy: key });
  }
  if (!/^view_[a-f0-9]{64}_[a-f0-9]{32}$/.test(key)) throw new Error("Enter a valid admin or viewer key.");
  viewerKey = key;
  try {
    await openWorkspace();
  } catch (error) {
    viewerKey = "";
    throw error;
  }
});
function showVerification(verified: boolean) {
  el("verified-email").hidden = !verified;
  el("verify-email").hidden = verified;
  if (!verified) return;
  el("verification-note").textContent = "Use this email and your password to sign in.";
  if (!el("checkout-verification").hidden && !el("purchase").hidden)
    status("Email verified. Choose a plan to continue to checkout.");
  el("checkout-verification").hidden = true;
}

async function sendVerification() {
  // Keep the result beside both send buttons so it follows the user between
  // Settings and checkout and disappears once the address is verified.
  const note = (text: string) => {
    el("verification-note").textContent = el("checkout-note").textContent = text;
  };
  note("Sending verification link…");
  try {
    const result = await auth("request-verification");
    if (result.verified) return showVerification(true);
    if (!el("verified-email").hidden) return;
    note(`Check ${el("account-email").textContent} for a verification link. It expires in one hour.`);
    el("verify-email").textContent = el("verify-checkout").textContent = "Resend link";
  } catch (error) {
    if (el("verified-email").hidden)
      note(error instanceof Error ? error.message : "Couldn’t send the link. Try again.");
  }
}
handle(el("verify-email"), sendVerification);
handle(el("verify-checkout"), sendVerification);

// A confirmation link can open in another tab. Refresh just the email status,
// never the dashboard or the user's in-progress device and policy edits.
let refreshingVerification = false;
async function refreshVerification() {
  if (
    refreshingVerification ||
    document.hidden ||
    !workspace ||
    activeView !== "billing" ||
    !el("verified-email").hidden
  )
    return;
  refreshingVerification = true;
  try {
    const billing = await request<Billing>("billing");
    if (billing.workspace === workspace && billing.verified) showVerification(true);
  } catch {
    // An explicit verification request or checkout will surface any error.
  } finally {
    refreshingVerification = false;
  }
}
window.addEventListener("focus", refreshVerification);
document.addEventListener("visibilitychange", refreshVerification);

// A manual check and the post-checkout poll must never race to open the workspace.
let checkingPayment = false;
async function checkPayment(interval?: "month" | "year") {
  if (checkingPayment || el("purchase").hidden) return;
  checkingPayment = true;
  try {
    if (interval) {
      const revision = pageRevision;
      const result = await request<Checkout>("checkout", { interval });
      if (pageRevision !== revision) return;
      if ("url" in result) return location.assign(result.url);
      if ("verificationRequired" in result) {
        showVerification(false);
        el("checkout-verification").hidden = false;
        requestAnimationFrame(() => el("verify-checkout").focus());
        return;
      }
    }
    await openWorkspace();
  } finally {
    checkingPayment = false;
  }
}
handle(el("check"), checkPayment);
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
handle(el("refresh"), () => updateWorkspace(openWorkspace));
handle(el("discard"), async () => {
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
  location.replace(legacy ? "/login?legacy=1" : "/login");
});
for (const interval of ["month", "year"] as const) handle(el(interval), () => checkPayment(interval));
handle(el("overview-device"), () => (plan === "team" ? addDevice() : view("devices")));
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
  if (initialLink) {
    openLink(initialLink);
    initialLink = null;
    return false;
  }
  if (currentUrl().searchParams.get("free") === "1") {
    showConsole("free");
    view(requestedView(currentUrl()), false);
    return false;
  }
  if (!viewerKey) {
    const session = await auth("session");
    if (!session.signedIn) {
      showAccess();
      return false;
    }
    if (!session.email) {
      linkWorkspace({ linkWorkspace: session.linkWorkspace ?? "" });
      return false;
    }
  }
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
  purchase: "Activate Captern Team",
  phone: "Connect your phone",
  policy: "Choose who rings next",
  "test-phone": "Test your alert",
  connect: "Connect your monitor",
};
let teamSetup = false;
let pollTest = 0;
// Only non-secret progress markers are kept for reloads in this tab.
const setupKey = () => "captern.setup." + workspace;
const testKey = () => setupKey() + ".test";
const routeKey = () => (teamSetup ? "team_" + workspace + "_" + config.policies[0].token : directKey);

function screen(id: keyof typeof titles, push = true) {
  const description = id === "phone" ? "Connect a phone by device ID or scan a QR code with Captern." : "";
  selectPage(id === "purchase" ? "billing" : "devices", "setup", titles[id], description, push);
  el("setup").setAttribute("aria-labelledby", teamSetup ? "setup-title" : "workspace-title");
  for (const page of Object.keys(titles)) el(page).hidden = page !== id;
  el("setup-error").textContent = "";
  el("setup-title").textContent = titles[id];
  if (id === "phone" && !field("first-url").value) pairPhone("first");
  if (id === "policy" && field("use-backup").checked && !field("second-url").value) pairPhone("second");
  const steps = ["phone", "policy", "test-phone", "connect"];
  const index = steps.indexOf(id);
  el("progress").hidden = index < 0;
  el("step-label").textContent = "TEAM · STEP " + (index + 1) + " OF " + steps.length;
  el("progress")
    .querySelectorAll("li:not([hidden])")
    .forEach((item, i) => {
      item.className = i === index ? "current" : i < index ? "complete" : "";
    });
  el("skip").hidden = !teamSetup || id === "connect";
  el("skip").textContent = id === "test-phone" ? "Open dashboard instead" : "Set up later";
  queueMicrotask(() => {
    if (!el("setup").hidden) el(teamSetup ? "setup-title" : "workspace-title").focus({ preventScroll: true });
  });
}
function dashboard(key: View = "overview") {
  sessionStorage.removeItem(setupKey());
  sessionStorage.removeItem(testKey());
  view(key);
}
function beginSetup(team: boolean, push = true) {
  teamSetup = team;
  el("setup-phone-intro").textContent = team
    ? "Allow notifications in the app’s Setup tab, then pair your phone below."
    : "Your device ID stays in this tab until you leave or reload. Webhooks you copy keep working.";
  el("verify-phone").textContent = team ? "Continue" : "Connect phone";
  el("phone-back").hidden = team;
  el("name-label").hidden = !team;
  status("");
  screen("phone", push);
}
handle(el("team-choice"), () => {
  el("checkout-verification").hidden = true;
  screen("purchase");
});
handle(el("plans-back"), () => navigate("billing"));
handle(el("phone-back"), () => view("overview"));
handle(el("test-direct"), showTest);
handle(el("change-direct"), () => {
  field("first-url").value = "";
  el("first-paired").hidden = true;
  beginSetup(false);
});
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
    el("device-count").textContent = "1";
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
  await updateWorkspace(async () => {
    const latest = await request<Dashboard>("read");
    if (latest.config.policies.length)
      throw new Error("This workspace was configured elsewhere. Reload to see the saved policy.");
    const saved = await request<Dashboard>("save", { config: { members, policies: [policy], slack: "" } });
    render(saved);
    field("first-url").value = field("second-url").value = "";
    sessionStorage.setItem(setupKey(), "test");
  });
  showTest();
});

function showTest() {
  screen("test-phone");
  el("test-result").textContent = "";
  el("received").hidden = el("cancel-test").hidden = true;
  el("try-page").hidden = false;
  el("test-back").hidden = el("skip-direct-test").hidden = teamSetup;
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
  field("first-url").value = "";
  el("first-paired").hidden = true;
  screen("phone");
});
handle(el("try-page"), async () => {
  const revision = pageRevision;
  const title = "Captern setup " + random().slice(0, 8);
  const response = await fetch(RELAY_URL + "/push", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      device_key: routeKey(),
      title,
      mode: "notification",
      ...(!teamSetup && { auto_upgrade: false }),
      body: teamSetup
        ? "Acknowledge this test to stop escalation."
        : "Your phone is connected. Return to setup to add your monitor.",
    }),
  });
  if (!response.ok)
    throw new Error("Test failed. Check notification permissions and your saved phone, then try again.");
  if (revision !== pageRevision || el("test-phone").hidden) return;
  if (teamSetup) {
    sessionStorage.setItem(testKey(), title);
    watchTest(title);
  } else {
    el("test-result").textContent = "Test sent. Look for “" + title + "” on your phone.";
    el("try-page").textContent = "Send again";
    el("skip-direct-test").hidden = true;
    el("received").hidden = false;
  }
});
function watchTest(title: string) {
  const revision = pageRevision;
  el("try-page").hidden = true;
  el("test-result").textContent = "Waiting for acknowledgement in the app…";
  const refresh = async () => {
    const data = await request<Dashboard>("read");
    if (revision !== pageRevision || sessionStorage.getItem(testKey()) !== title || el("test-phone").hidden)
      return;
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
    if (refreshing || document.hidden || revision !== pageRevision) return;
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
  const revision = pageRevision;
  drawHistory((await request<Dashboard>("cancel", { id: run.id })).history);
  sessionStorage.removeItem(testKey());
  if (revision !== pageRevision) return;
  showTest();
  el("test-result").textContent = "Future steps stopped. Dismiss any active alarm on your phone.";
});
function connect() {
  sessionStorage.setItem(setupKey(), "connect");
  screen("connect");
  el("test-success").textContent = "Test acknowledged. Escalation stopped.";
  el("setup-route").replaceChildren(routePicker(routeKey(), true));
  el("finish").textContent = "Open dashboard";
}
handle(el("received"), () => view("integrations"));
handle(el("finish"), () => {
  dashboard();
  status("Production is ready. Edit the escalation steps or add another device.");
});

resume()
  .then((signedIn) => {
    if (!signedIn) {
      if (el("console").hidden) el("access").hidden = false;
      return;
    }
    if (!checkoutComplete()) return;
    let tries = 0;
    const poll = window.setInterval(async () => {
      if (el("setup").hidden || el("purchase").hidden || ++tries > 10) {
        clearInterval(poll);
        return;
      }
      try {
        await checkPayment();
      } catch {
        clearInterval(poll);
      }
    }, 3000);
  })
  .catch((e) => {
    if (viewerKey) {
      sessionStorage.removeItem(sessionKey);
      viewerKey = "";
    }
    el("console").hidden = true;
    el("access").hidden = false;
    showAccess();
    status(e.message);
  })
  .finally(() => {
    el("loading").hidden = true;
  });
