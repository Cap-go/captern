interface Account {
  workspace: string;
  email: string | null;
  verified: boolean;
  self: boolean;
  admin: boolean;
  paidUntil: number;
  grant: "team" | "trial" | null;
  trialUntil: number | null;
  sessions: number;
}
type Operation = "team" | "trial" | "revoke" | "signout";
type Entry = { action: Operation; actor: string; at: number; trialUntil: number | null };
type Request = <T>(action: string, extra?: Record<string, unknown>) => Promise<T>;

const el = (id: string) => document.getElementById("admin-" + id)!;
const button = (id: string) => el(id) as HTMLButtonElement;
const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text = "") => {
  const part = document.createElement(tag);
  part.textContent = text;
  return part;
};
const message = (error: unknown) => (error instanceof Error ? error.message : "Please try again.");
const date = (time: number) =>
  new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const day = 86_400_000;
const lastTrial = Math.min(Date.UTC(10000, 0) - 1, new Date("9999-12-31T23:59:59.999").getTime());
const pageSize = 25;

function localTime(time: number) {
  return new Date(time - new Date(time).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function name(a: Account) {
  return a.email || "Legacy workspace " + a.workspace.slice(0, 10);
}

function identity(a: Account) {
  const status = a.email ? (a.verified ? "Verified" : "Unverified") : "No email linked";
  return [a.self && "You", a.admin && "Admin", status].filter(Boolean).join(" · ");
}

function access(a: Account) {
  const now = Date.now();
  const paid = a.paidUntil > now;
  const trial = (a.trialUntil ?? 0) > now;
  const plan = paid || a.grant === "team" ? "Team" : trial ? "Team trial" : "Free";
  const label = node("span", plan);
  label.dataset.plan = plan;
  const details = node("div");
  details.append(label);
  if (a.grant === "team") details.append(node("small", "Permanent"));
  if (a.trialUntil)
    details.append(node("small", (trial ? "Trial ends " : "Trial ended ") + date(a.trialUntil)));
  if (paid) details.append(node("small", "Paid through " + date(a.paidUntil)));
  return details;
}

function describe(action: Operation, until?: number | null) {
  if (action === "trial" && until) return "Trial set until " + date(until);
  if (action === "team") return "Permanent Team access granted";
  if (action === "revoke") return "Access grant revoked";
  return "All sessions signed out";
}

export function initAdmin(request: Request) {
  const search = el("search") as HTMLInputElement;
  const dialog = el("dialog") as HTMLDialogElement;
  const end = el("trial-end") as HTMLInputElement;
  const rows = el("rows");
  const status = el("status");
  let offset = 0;
  let revision = 0;
  let timer = 0;
  let selected: Account | null = null;
  let saving = false;

  function row(a: Account) {
    const tr = node("tr");
    const account = node("th");
    account.scope = "row";
    account.append(node("b", name(a)), node("small", identity(a)));
    const plan = node("td");
    plan.append(access(a));
    const sessions = node("td", String(a.sessions));
    sessions.append(node("span", a.sessions === 1 ? " session" : " sessions"));
    const actions = node("td");
    const manage = node("button", a.admin || a.self ? "Details" : "Manage");
    manage.type = "button";
    manage.setAttribute("aria-label", manage.textContent + " for " + name(a));
    manage.setAttribute("aria-haspopup", "dialog");
    manage.onclick = () => show(a);
    actions.append(manage);
    tr.append(account, plan, sessions, actions);
    return tr;
  }

  async function load(start = 0, notice = "") {
    clearTimeout(timer);
    const current = ++revision;
    const query = search.value.trim();
    status.textContent = "Loading accounts…";
    rows.replaceChildren();
    rows.inert = false;
    el("table").hidden = el("pages").hidden = true;
    el("count").textContent = "";
    try {
      const result = await request<{ accounts: Account[]; total: number }>("admin-list", {
        search: query,
        offset: start,
      });
      if (current !== revision) return;
      const { accounts, total } = result;
      if (start && start >= total) {
        void load(0, notice);
        return;
      }
      offset = start;
      rows.replaceChildren(...accounts.map(row));
      status.textContent = total ? notice : query ? "No accounts match your search." : "No accounts yet.";
      el("count").textContent = total.toLocaleString();
      el("table").hidden = !total;
      el("pages").hidden = total <= pageSize;
      el("range").textContent = start + 1 + "–" + (start + accounts.length) + " of " + total;
      button("prev").disabled = !start;
      button("next").disabled = start + accounts.length >= total;
    } catch (error) {
      if (current === revision) status.textContent = message(error);
    }
  }

  async function show(a: Account) {
    selected = a;
    el("name").textContent = name(a);
    el("identity").textContent = a.email ? identity(a) : a.workspace;
    el("access").replaceChildren(access(a));
    el("actions").hidden = a.admin || a.self;
    el("protected").hidden = !el("actions").hidden;
    button("team").hidden = a.grant === "team";
    button("revoke").hidden = !a.grant;
    button("signout").disabled = !a.sessions;
    el("sessions").textContent = a.sessions + (a.sessions === 1 ? " active session" : " active sessions");
    const now = Date.now();
    end.min = localTime(now + 60_000);
    end.max = localTime(lastTrial);
    const activeTrial = a.trialUntil && a.trialUntil > now ? a.trialUntil : null;
    end.value = localTime(Math.min(lastTrial, activeTrial ?? now + 14 * day));
    button("trial").textContent = activeTrial ? "Update trial" : "Set trial";
    for (const preset of document.querySelectorAll<HTMLButtonElement>("#admin-presets button")) {
      const time = (activeTrial ?? now) + Number(preset.dataset.days) * day;
      preset.disabled = time > lastTrial;
      preset.onclick = () => (end.value = localTime(time));
    }
    el("error").textContent = "";
    const history = el("history");
    history.textContent = "Loading…";
    dialog.showModal();
    dialog.scrollTop = 0;
    try {
      const { events } = await request<{ events: Entry[] }>("admin-history", { target: a.workspace });
      if (selected !== a) return;
      history.textContent = events.length ? "" : "No recent actions.";
      for (const entry of events) {
        const item = node("div", describe(entry.action, entry.trialUntil));
        item.append(node("small", date(entry.at) + " · " + entry.actor));
        history.append(item);
      }
    } catch (error) {
      if (selected === a) history.textContent = message(error);
    }
  }

  async function update(operation: Operation) {
    const a = selected;
    if (!a || a.self || a.admin || saving) return;
    const trialUntil = operation === "trial" ? new Date(end.value).getTime() : undefined;
    const confirmation = {
      team: "Grant permanent Team access to " + name(a),
      trial: "Set a Team trial for " + name(a) + " until " + (trialUntil && date(trialUntil)),
      revoke: "Remove the access grant for " + name(a) + " and keep any paid subscription",
      signout: "Sign " + name(a) + " out of every session",
    }[operation];
    const replace = a.grant && (operation === "trial" || operation === "team");
    if (!confirm(confirmation + "?" + (replace ? "\nThis replaces the current access grant." : ""))) return;
    saving = true;
    el("actions").inert = button("close").disabled = true;
    el("error").textContent = "";
    try {
      await request("admin-update", { target: a.workspace, operation, trialUntil });
      if (selected !== a) return;
      dialog.close();
      await load(offset, name(a) + " · " + describe(operation, trialUntil));
    } catch (error) {
      if (selected === a) el("error").textContent = message(error);
    } finally {
      saving = false;
      el("actions").inert = button("close").disabled = false;
    }
  }

  search.oninput = () => {
    ++revision;
    rows.inert = true;
    el("pages").hidden = true;
    clearTimeout(timer);
    timer = window.setTimeout(() => load(), 250);
  };
  search.onkeydown = (event) => {
    if (event.key === "Enter") void load();
  };
  button("refresh").onclick = () => load(offset);
  button("prev").onclick = () => load(Math.max(0, offset - pageSize));
  button("next").onclick = () => load(offset + pageSize);
  button("close").onclick = () => dialog.close();
  dialog.oncancel = (event) => {
    if (saving) event.preventDefault();
  };
  dialog.onclose = () => {
    if (dialog.open) return;
    selected = null;
    for (const id of ["name", "identity", "history", "access", "error"]) el(id).replaceChildren();
  };
  el("trial-form").onsubmit = (event) => {
    event.preventDefault();
    void update("trial");
  };
  for (const action of ["team", "revoke", "signout"] as const) {
    button(action).onclick = () => update(action);
  }
  return {
    open() {
      void load();
    },
    close() {
      ++revision;
      clearTimeout(timer);
      dialog.close();
      selected = null;
      rows.replaceChildren();
      el("count").textContent = el("range").textContent = "";
      el("table").hidden = el("pages").hidden = true;
      search.value = status.textContent = "";
    },
  };
}
