type ExistingWorkspace =
  { legacy: string; linkWorkspace?: never } | { linkWorkspace: string; legacy?: never };

interface EmailLogin {
  start: (email: string, existing?: ExistingWorkspace) => Promise<{ id: string }>;
  verify: (id: string, code: string) => Promise<unknown>;
  openWorkspace: () => Promise<void>;
  logout: () => Promise<unknown>;
}

export function initEmailLogin({ start, verify, openWorkspace, logout }: EmailLogin) {
  const el = (id: string) => document.getElementById(id)!;
  const email = el("email") as HTMLInputElement;
  const code = el("email-code") as HTMLInputElement;
  const resend = el("email-resend") as HTMLButtonElement;
  const originalTitle = el("auth-title").textContent;
  const originalIntro = el("auth-intro").textContent;

  // A legacy workspace is linked only after its owner verifies an email.
  let link: ExistingWorkspace | undefined;
  let challenge = "";
  let timer = 0;

  function showEmail() {
    window.clearInterval(timer);
    challenge = code.value = "";
    el("login-status").textContent = el("resend-status").textContent = el("sent-email").textContent = "";
    el("code-form").hidden = true;
    el("email-form").hidden = false;
    el("other-access").hidden = !!link;
    el("link-cancel").hidden = !link;
    el("link-cancel").textContent = link?.legacy ? "Cancel linking" : "Sign out";
    el("auth-title").textContent = link ? "Link your email" : originalTitle;
    el("auth-intro").textContent = link?.legacy
      ? "Verify your email to sign in to this workspace. This will retire your old admin key."
      : link
        ? "Verify an email address for your existing workspace. You’ll use it to sign in next time."
        : originalIntro;
    requestAnimationFrame(() => email.focus());
  }

  function countdown() {
    window.clearInterval(timer);
    const ready = Date.now() + 60000;
    const update = () => {
      const remaining = Math.ceil((ready - Date.now()) / 1000);
      resend.disabled = remaining > 0;
      resend.textContent = remaining > 0 ? "Resend in " + remaining + "s" : "Resend code";
      if (!resend.disabled) window.clearInterval(timer);
    };
    update();
    timer = window.setInterval(update, 1000);
  }

  async function run(label: HTMLElement, progress: string, action: () => Promise<void>) {
    if (el("access").inert) return;
    const text = label.textContent;
    label.textContent = progress;
    el("login-status").textContent = el("resend-status").textContent = "";
    el("access").inert = true;
    try {
      await action();
    } catch (error) {
      el("login-status").textContent = error instanceof Error ? error.message : "Please try again.";
    } finally {
      el("access").inert = false;
      if (label.textContent === progress) label.textContent = text;
      if (!el("access").hidden && !el("code-form").hidden) {
        code.focus();
        code.select();
      }
    }
  }

  async function send() {
    const address = email.value.trim();
    const result = await start(address, link);
    challenge = result.id;
    code.value = "";
    el("sent-email").textContent = address;
    el("email-form").hidden = el("other-access").hidden = true;
    el("code-form").hidden = false;
    countdown();
  }
  el("email-form").onsubmit = (event) => {
    event.preventDefault();
    void run(el("email-start-label"), "Sending code…", send);
  };
  resend.onclick = () =>
    run(resend, "Sending…", async () => {
      await send();
      el("resend-status").textContent = "We sent a new code. Use the latest one.";
    });
  el("email-change").onclick = showEmail;
  el("link-cancel").onclick = () =>
    run(el("link-cancel"), "Leaving…", async () => {
      if (link && !link.legacy) await logout();
      link = undefined;
      email.value = "";
      showEmail();
    });

  // Mobile keyboards and paste can insert a separator between groups of digits.
  code.oninput = () => {
    code.value = code.value.replace(/\D/g, "").slice(0, 6);
  };
  el("code-form").onsubmit = (event) => {
    event.preventDefault();
    void run(el("email-verify"), "Verifying…", async () => {
      await verify(challenge, code.value);
      window.clearInterval(timer);
      link = undefined;
      challenge = code.value = email.value = "";
      el("sent-email").textContent = "";
      try {
        await openWorkspace();
      } catch {
        showEmail();
        throw new Error("Your email is verified. Reload the page to reopen your workspace.");
      }
    });
  };

  return function linkWorkspace(existing: ExistingWorkspace) {
    link = existing;
    showEmail();
  };
}
