import type { Config, Policy, Step } from "../../server/src/team-types";

const modes: Step["mode"][] = ["notification", "alarm", "call"];
const savedAgent = new WeakSet<Policy>();

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function action(label: string, run: () => void, className = "") {
  const button = node("button", className, label);
  button.type = "button";
  button.onclick = run;
  return button;
}

function field(name: string, type: string, value: string, update: (value: string) => void) {
  const input = node("input");
  input.type = type;
  input.name = name;
  input.autocomplete = "off";
  input.value = value;
  input.oninput = () => update(input.value);
  return input;
}

function labelled(text: string, control: HTMLElement) {
  const label = node("label", "policy-field");
  label.append(node("span", "policy-caption", text), control);
  return label;
}

function checkbox(name: string, text: string, checked: boolean, update: (value: boolean) => void) {
  const label = node("label", "policy-check");
  const input = node("input");
  input.type = "checkbox";
  input.name = input.id = name;
  input.checked = checked;
  input.oninput = () => update(input.checked);
  label.htmlFor = name;
  label.append(input, node("span", "", text));
  return label;
}

function picker(name: string, options: string[], selected: number, update: (index: number) => void) {
  const wrapper = node("span", "policy-picker");
  const select = node("select");
  select.name = name;
  options.forEach((value) => select.add(new Option(value)));
  select.selectedIndex = selected;
  select.oninput = () => update(select.selectedIndex);
  wrapper.append(select);
  return wrapper;
}

function seconds(name: string, label: string, value: number, max: number, update: (value: number) => void) {
  const input = field(name, "number", String(value), (v) => update(Number(v)));
  input.setAttribute("aria-label", label);
  input.min = "15";
  input.max = String(max);
  input.required = true;
  return input;
}

export function renderPolicies(
  config: Config,
  enabledAgents: WeakSet<Policy>,
  changed: () => void,
  status: (msg: string) => void,
  random: () => string,
) {
  const list = document.getElementById("policies")!;
  list.replaceChildren();
  document.getElementById("add-policy")!.hidden = config.policies.length >= 3;

  config.policies.forEach((policy, index) => {
    const id = "policy-" + index;
    const card = node("article", "policy-editor");
    card.oninput = changed;
    const header = node("div", "policy-header");
    const name = field(id + "-name", "text", policy.name, (v) => (policy.name = v));
    name.maxLength = 60;
    name.required = true;
    name.placeholder = "Policy name";
    const rotation = node(
      "p",
      "policy-hint",
      "Showing this week’s assignments. Each step moves to the next device on Monday at 00:00 UTC.",
    );
    rotation.hidden = !policy.weekly;
    header.append(
      labelled("Policy name", name),
      checkbox(id + "-weekly", "Rotate weekly", policy.weekly, (checked) => {
        policy.weekly = checked;
        rotation.hidden = !checked;
        timeline();
      }),
    );

    const steps = node("ol", "policy-steps");
    steps.setAttribute("role", "list");
    steps.setAttribute("aria-label", "Escalation steps");
    const add = action(
      "Add step",
      () => {
        policy.steps.push({ target: config.members.length > 1 ? 1 : 0, mode: "call", delay: 120 });
        timeline();
        steps.lastElementChild?.querySelector("input")?.focus();
        changed();
      },
      "policy-add",
    );
    function timeline() {
      steps.replaceChildren();
      add.hidden = policy.steps.length >= 10;
      // Use the same Monday boundary as the relay, preserving actual target indices.
      const offset = policy.weekly ? Math.floor((Date.now() - Date.UTC(1970, 0, 5)) / 604800000) : 0;
      const devices = config.members.map((_, i) => {
        const n = (i + offset) % config.members.length;
        return config.members[n].name.trim() || "Device " + (n + 1);
      });
      policy.steps.forEach((step, i) => {
        const key = id + "-step-" + i;
        const line = node("li", "policy-step");
        const when = node("div", "policy-when");
        if (i === 0) when.textContent = "Immediately";
        else {
          const delay = seconds(
            key + "-delay",
            "Delay in seconds",
            step.delay,
            3600,
            (v) => (step.delay = v),
          );
          when.append("After ", delay, " sec");
        }
        line.append(
          node("span", "policy-marker", String(i + 1)),
          when,
          labelled(
            "Responder",
            picker(key + "-target", devices, step.target, (v) => (step.target = v)),
          ),
          labelled(
            "Alert type",
            picker(
              key + "-mode",
              ["Notification", "Alarm", "Call-style"],
              modes.indexOf(step.mode),
              (v) => (step.mode = modes[v]),
            ),
          ),
        );
        if (i > 0) {
          const remove = action(
            "Remove",
            () => {
              policy.steps.splice(i, 1);
              timeline();
              (steps.children[i]?.querySelector("button") ?? add).focus();
              changed();
            },
            "policy-remove-step",
          );
          remove.setAttribute("aria-label", "Remove step " + (i + 1));
          line.append(remove);
        }
        steps.append(line);
      });
    }
    timeline();

    const settings = node("details", "policy-options");
    const target = seconds(
      id + "-response",
      "Response target in seconds",
      policy.responseSeconds ?? 300,
      86400,
      (v) => (policy.responseSeconds = v),
    );
    const goal = node("div", "policy-goal");
    goal.append("Response target", target, " seconds");
    const actions = node("div", "policy-actions");
    actions.append(
      action("Rotate URL", () => {
        const reenter = policy.agentUrl === "unchanged";
        if (
          !confirm(
            "Replace this policy URL on save? Update every monitor that uses it." +
              (reenter ? " You’ll need to enter the agent webhook URL again." : ""),
          )
        )
          return;
        policy.token = random();
        savedAgent.delete(policy);
        url.placeholder = "https://…";
        if (reenter) {
          updateAgent();
          agent.open = true;
          url.focus();
        }
        changed();
        status(
          reenter
            ? "Re-enter the agent webhook URL before saving."
            : "Save changes to activate the new policy URL.",
        );
      }),
    );
    if (config.policies.length > 1) {
      actions.append(
        action(
          "Remove policy",
          () => {
            if (!confirm("Remove this policy on save? Its integrations will stop working.")) return;
            config.policies.splice(index, 1);
            renderPolicies(config, enabledAgents, changed, status, random);
            document.getElementById("add-policy")!.focus();
            changed();
          },
          "policy-danger",
        ),
      );
    }
    settings.append(
      node("summary", "", "Policy settings"),
      goal,
      node(
        "p",
        "policy-hint",
        "History marks unanswered incidents late after this interval. Step delays control when each phone rings.",
      ),
      actions,
    );

    const agent = node("details", "policy-options");
    if (policy.agentUrl === "unchanged") savedAgent.add(policy);
    if (policy.agentUrl) enabledAgents.add(policy);
    const fields = node("div", "policy-agent");
    fields.hidden = !enabledAgents.has(policy);
    agent.open = !fields.hidden && !policy.agentUrl;
    const summary = node("summary", "", "AI agent webhook");
    const agentState = () => (fields.hidden ? "Off" : policy.agentUrl ? "On" : "URL needed");
    const state = node("span", "policy-state", agentState());
    summary.append(state);
    const url = field(
      id + "-agent-url",
      "password",
      policy.agentUrl === "unchanged" ? "" : policy.agentUrl || "",
      updateAgent,
    );
    url.maxLength = 2048;
    url.placeholder = savedAgent.has(policy) ? "Leave blank to keep the saved URL" : "https://…";
    const stop = checkbox(
      id + "-trust",
      "Allow a fixed report to stop paging without human acknowledgement",
      !!policy.stopOnFix,
      (v) => (policy.stopOnFix = v),
    );
    function updateAgent() {
      policy.agentUrl = fields.hidden ? "" : url.value.trim() || (savedAgent.has(policy) ? "unchanged" : "");
      state.textContent = agentState();
    }
    const enable = checkbox(
      id + "-agent",
      "Start an agent task with the first page",
      !fields.hidden,
      (checked) => {
        fields.hidden = !checked;
        if (checked) enabledAgents.add(policy);
        else {
          enabledAgents.delete(policy);
          stop.querySelector("input")!.checked = policy.stopOnFix = false;
        }
        updateAgent();
      },
    );
    const guide = node("a", "", "Agent setup guide");
    guide.href = "/docs/agents";
    const hint = node(
      "p",
      "policy-hint",
      "Only use a trusted HTTPS endpoint. It receives the incident title, body, policy, deadline and a reply token for that incident. Treat monitor text as untrusted. ",
    );
    hint.append(guide);
    fields.append(
      labelled("Private agent webhook URL", url),
      hint,
      stop,
      node("p", "policy-hint", "Changing or disconnecting the webhook invalidates outstanding reply tokens."),
    );
    agent.append(summary, enable, fields);
    card.append(header, rotation, steps, add, settings, agent);
    list.append(card);
  });
}
