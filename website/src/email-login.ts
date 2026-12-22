import { authView, loginPath, setPagePath, type AuthView } from "./routes";

type ExistingWorkspace =
  { legacy: string; linkWorkspace?: never } | { linkWorkspace: string; legacy?: never };

type AccountLink = { mode: "verify" | "reset"; token: string };

export function readAccountLink(): AccountLink | null {
  const match = /^#(verify|reset)=(.*)$/.exec(location.hash);
  if (!match) return null;
  // Never send this fragment to the server or keep it in navigation history.
  window.history.replaceState(null, "", location.pathname + location.search);
  return { mode: match[1] === "verify" ? "verify" : "reset", token: match[2] };
}

interface EmailLogin {
  auth: (action: string, extra?: Record<string, unknown>) => Promise<{ email?: string; signedIn?: boolean }>;
  deviceDraft: () => void;
  openWorkspace: (notice?: string) => Promise<void>;
}

const screens = {
  login: ["Sign in to Captern", "Sign in", "Signing in…", ""],
  signup: ["Create an account", "Create account", "Creating account…", "Start free with one phone."],
  link: [
    "Link your workspace",
    "Link workspace",
    "Linking…",
    "Choose an email and password for your existing workspace.",
  ],
  forgot: [
    "Forgot password?",
    "Send reset link",
    "Sending…",
    "Enter your account email to reset your password or set one for the first time.",
  ],
  reset: [
    "Set a new password",
    "Reset password",
    "Resetting…",
    "Choose a new password for your Captern account.",
  ],
  verify: [
    "Confirm your email",
    "Confirm email",
    "Confirming…",
    "Only confirm if you chose the password for this Captern account.",
  ],
} as const;
type Mode = keyof typeof screens;

export function initEmailLogin({ auth, deviceDraft, openWorkspace }: EmailLogin) {
  const el = (id: string) => document.getElementById(id)!;
  const form = el("email-form") as HTMLFormElement;
  const email = el("email") as HTMLInputElement;
  const password = el("password") as HTMLInputElement;
  const submit = el("auth-submit");
  const back = el("back-login");
  const status = el("login-status");
  const notice = el("auth-notice");
  const access = el("access");
  let mode: Mode = "login";
  let existing: ExistingWorkspace | undefined;
  let token = "";

  function reveal(visible: boolean) {
    password.type = visible ? "text" : "password";
    el("toggle-password").setAttribute("aria-label", visible ? "Hide password" : "Show password");
  }

  function show(next: Mode, message = "", push = false) {
    const url = new URL(location.href);
    const path = loginPath(next === "signup" || next === "forgot" ? next : "login", url);
    setPagePath(path, push);
    mode = next;
    if (mode !== "link") existing = undefined;
    if (mode !== "reset" && mode !== "verify") token = "";
    const [title, label, , intro] = screens[mode];
    document.title = title + " · Captern";
    el("auth-title").textContent = title;
    el("auth-intro").textContent = intro;
    el("auth-intro").hidden = !intro;
    el("signup-prompt").hidden = el("other-access").hidden = el("forgot-password").hidden = mode !== "login";
    submit.textContent = label;
    back.hidden = mode === "login";
    back.textContent = existing?.linkWorkspace ? "Sign out" : "Back to sign in";
    notice.textContent = message;
    status.textContent = "";
    email.disabled = el("email-field").hidden = mode === "verify" || mode === "reset";
    password.disabled = el("password-field").hidden = mode === "verify" || mode === "forgot";
    el("device-field").hidden = mode !== "login" && mode !== "signup";
    password.value = "";
    reveal(false);
    const newPassword = mode !== "login" && !password.disabled;
    password.autocomplete = newPassword ? "new-password" : "current-password";
    password.minLength = newPassword ? 12 : 1;
    el("password-hint").hidden = !newPassword;
    el("password-label").textContent = mode === "reset" ? "New password" : "Password";
    requestAnimationFrame(() => {
      // A password manager or a quick tap may have selected a field already.
      if (mode !== next || document.activeElement instanceof HTMLInputElement) return;
      if (!email.disabled && (!email.value || password.disabled)) email.focus();
      else if (!password.disabled) password.focus();
      else submit.focus();
    });
  }

  async function submitForm() {
    const address = email.value.trim();
    if (mode === "forgot") {
      await auth("forgot-password", { email: address });
      show(
        "login",
        "If the address belongs to an account, you’ll receive a password reset link. It expires in one hour.",
      );
    } else if (mode === "verify" || mode === "reset") {
      const verify = mode === "verify";
      const result = verify
        ? await auth("confirm-email", { token })
        : await auth("reset-password", { token, password: password.value });
      email.value = result.email ?? "";
      if (verify && result.signedIn) {
        token = "";
        try {
          return await openWorkspace("Email verified.");
        } catch (error) {
          show("login", "Email confirmed. Sign in with your password.");
          throw error;
        }
      }
      show(
        "login",
        verify
          ? "Email confirmed. Sign in with your password."
          : "Password updated. Sign in with your new password.",
      );
    } else {
      const credentials = { email: address, password: password.value };
      if (mode === "link") {
        await auth("password-signup", { ...credentials, ...existing });
        const where = existing?.linkWorkspace ? " in this browser" : "";
        const here = (el("device-id") as HTMLInputElement).value ? "return to this tab to " : "";
        return show(
          "login",
          `Check ${address} for a confirmation link. Open it${where} within one hour, then ${here}sign in with your password.`,
        );
      }
      deviceDraft();
      const result = await auth(mode === "login" ? "password-login" : "password-signup", credentials);
      if (!result.signedIn) throw new Error("Please sign in again.");
      password.value = "";
      await openWorkspace();
    }
  }

  async function run(button: HTMLElement, label: string, action: () => Promise<void>) {
    if (access.inert) return;
    access.inert = true;
    const original = button.textContent;
    button.textContent = label;
    status.textContent = notice.textContent = "";
    reveal(false);
    try {
      await action();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : "Please try again.";
    } finally {
      access.inert = false;
      if (button.textContent === label) button.textContent = original;
    }
  }

  form.onsubmit = (event) => {
    event.preventDefault();
    void run(submit, screens[mode][2], submitForm);
  };
  el("device-id").onkeydown = (event) => {
    if (event.key === "Enter") form.requestSubmit();
  };
  function link(id: string, destination: AuthView) {
    const anchor = el(id) as HTMLAnchorElement;
    anchor.href = loginPath(destination, new URL(location.href));
    anchor.onclick = (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      show(destination, "", true);
    };
  }
  link("create-account", "signup");
  link("forgot-password", "forgot");
  el("toggle-password").onclick = () => reveal(password.type === "password");
  back.onclick = () =>
    run(back, "Leaving…", async () => {
      if (existing?.linkWorkspace) await auth("logout");
      show("login");
    });

  return {
    showAccess() {
      show(authView(location.pathname) ?? "login");
    },
    linkWorkspace(workspace: ExistingWorkspace) {
      existing = workspace;
      show("link");
    },
    openLink(link: AccountLink) {
      if (!/^[a-f0-9]{64}$/.test(link.token)) {
        show("login");
        status.textContent = "This link is invalid. Request a new one and try again.";
        return;
      }
      token = link.token;
      show(link.mode);
    },
  };
}
