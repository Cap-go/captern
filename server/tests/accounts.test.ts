import { Database, type SQLQueryBindings } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { account, authenticate, enrolled, site, legacySite } from "../src/accounts";
import { digest } from "../src/billing";
import { hashPassword } from "../src/passwords";

// Workers exposes this method on SubtleCrypto. Bun provides it through node:crypto.
if (typeof crypto.subtle.timingSafeEqual === "undefined") {
  beforeAll(() => {
    Object.defineProperty(crypto.subtle, "timingSafeEqual", { value: timingSafeEqual, configurable: true });
  });
  afterAll(() => {
    Reflect.deleteProperty(crypto.subtle, "timingSafeEqual");
  });
}

const address = "customer@example.com";
const workspace = "a".repeat(64);
const password = "test password 1";
const credentials = { email: address, password };
const changed = "test password 2";

function request(action: string, extra = {}, cookie = "", origin = site, relay = "api.captern.app") {
  return new Request("https://" + relay + "/team/auth", {
    method: "POST",
    headers: { origin, cookie, "content-type": "application/json", "cf-connecting-ip": "192.0.2.1" },
    body: JSON.stringify({ action, ...extra }),
  });
}

function fixture() {
  const sql = new Database(":memory:");
  for (const migration of ["0002_team_billing", "0003_passkeys", "0004_customer_email", "0005_passwords"])
    sql.exec(readFileSync(import.meta.dir + "/../migrations/" + migration + ".sql", "utf8"));

  function prepare(query: string, args: SQLQueryBindings[] = []) {
    const run = () => {
      const results = sql.query(query).all(...args);
      const changes = sql.query("SELECT changes()").values()[0][0];
      return { results, success: true, meta: { changes } };
    };
    return {
      bind: (...values: SQLQueryBindings[]) => prepare(query, values),
      first: (field?: string) => {
        const row = sql.query(query).get(...args) as Record<string, unknown> | null;
        return field ? (row?.[field] ?? null) : row;
      },
      run,
      all: run,
    };
  }
  const db = {
    prepare,
    batch: sql.transaction((items: ReturnType<typeof prepare>[]) => items.map((item) => item.run())),
  } as unknown as D1Database;

  const mail: { to: string; link: URL }[] = [];
  const sender: SendEmail = {
    async send(message) {
      if (!("text" in message) || typeof message.to !== "string") throw new Error("Missing message");
      const body = message.text ?? "";
      const link = body.match(/https:\/\/[^\s]+#(?:verify|reset)=[a-f0-9]{64}\b/)?.[0];
      if (!link || /\b\d{6}\b/.test(body.replace(link, "")))
        throw new Error("Expected a link without a code");
      mail.push({ to: message.to, link: new URL(link) });
      return { messageId: "test-message" };
    },
  };
  const auth = (action: string, extra = {}, cookie = "") =>
    authenticate(request(action, extra, cookie), db, sender);
  const linkToken = (purpose: "verify" | "reset") => {
    const { link } = mail.at(-1)!;
    expect(link.origin + link.pathname + link.search).toBe(site + "/team");
    expect(link.hash.startsWith("#" + purpose + "=")).toBeTrue();
    return link.hash.split("=")[1];
  };
  const signup = async (email = address) => {
    const before = mail.length;
    const res = await auth("password-signup", { email, password });
    expect(res.ok).toBeTrue();
    expect(await res.json()).toMatchObject({ signedIn: true, email: email.trim().toLowerCase() });
    expect(mail).toHaveLength(before);
    const cookie = res.headers.get("set-cookie");
    expect(cookie).toBeTruthy();
    return cookie!;
  };
  const verification = async (cookie: string) => {
    const before = mail.length;
    const res = await auth("request-verification", {}, cookie);
    expect(res.ok).toBeTrue();
    expect(await res.json()).toEqual({ sent: true });
    expect(mail).toHaveLength(before + 1);
    return { token: linkToken("verify") };
  };
  const linkWorkspace = async (cookie = "", legacy?: string) => {
    const before = mail.length;
    const res = await auth(
      "password-signup",
      { ...credentials, legacy, linkWorkspace: cookie ? workspace : undefined },
      cookie,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: true });
    expect(res.headers.has("set-cookie")).toBeFalse();
    expect(mail).toHaveLength(before + 1);
    return { token: linkToken("verify") };
  };
  const confirm = async (proof: { token: string }, cookie = "", signedIn = false) => {
    const res = await auth("confirm-email", proof, cookie);
    expect(res.ok).toBeTrue();
    expect(await res.json()).toEqual({ email: address, signedIn });
    expect(res.headers.has("set-cookie")).toBeFalse();
  };
  const login = async (value = password) => {
    const res = await auth("password-login", { email: address.toUpperCase(), password: value });
    expect(res.ok).toBeTrue();
    expect(await res.json()).toMatchObject({ signedIn: true, email: address });
    return res.headers.get("set-cookie")!;
  };
  const session = async (token: string) => {
    sql.run("INSERT INTO team_sessions VALUES(?,?,?)", [await digest(token), workspace, Date.now() + 60000]);
    return "__Host-ringops=" + token;
  };
  const cooldown = () => sql.run("UPDATE team_email_sends SET sent=sent-61000");
  return {
    db,
    sql,
    mail,
    auth,
    sender,
    signup,
    verification,
    linkWorkspace,
    confirm,
    linkToken,
    login,
    session,
    cooldown,
    [Symbol.dispose]: () => sql.close(),
  };
}

test("signup opens the workspace immediately and returning users never need to open their inbox", async () => {
  using t = fixture();
  const cookie = await t.signup("  Customer@Example.COM  ");
  expect(cookie).toContain("HttpOnly");
  expect(cookie).toContain("Secure");
  expect(cookie).toContain("SameSite=Strict");
  const id = await account(request("session", {}, cookie), t.db);
  expect(id).toBeTruthy();
  expect(await enrolled(t.db, id!)).toBeTrue();
  expect(await (await t.auth("session", {}, cookie)).json()).toMatchObject({
    signedIn: true,
    email: address,
  });
  const row = t.sql.query("SELECT * FROM team_emails").get() as { password_hash: string };
  expect(row).toMatchObject({ workspace: id, email: address, verified_at: 0 });
  expect(row.password_hash).toBeString();
  expect(row.password_hash).not.toContain(password);
  expect(t.sql.query("SELECT * FROM team_email_links").all()).toHaveLength(0);
  expect(t.sql.query("SELECT * FROM team_email_sends").all()).toHaveLength(0);
  await t.auth("logout", {}, cookie);
  expect(await account(request("session", {}, await t.login()), t.db)).toBe(id);
  expect(t.mail).toHaveLength(0);
});

test("signup and subsequent login work with email delivery disabled", async () => {
  using t = fixture();
  const signup = await authenticate(request("password-signup", credentials), t.db);
  expect(signup.ok).toBeTrue();
  const cookie = signup.headers.get("set-cookie")!;
  const id = await account(request("session", {}, cookie), t.db);
  expect(id).toBeTruthy();
  await t.auth("logout", {}, cookie);
  const login = await authenticate(request("password-login", credentials), t.db);
  expect(login.ok).toBeTrue();
  expect(await account(request("session", {}, login.headers.get("set-cookie")!), t.db)).toBe(id);
});

test("explicit verification uses the session address and preserves the current session", async () => {
  using t = fixture();
  const cookie = await t.signup();
  const id = await account(request("session", {}, cookie), t.db);
  expect((await t.auth("request-verification", { email: address })).ok).toBeFalse();
  expect(t.mail).toHaveLength(0);
  const res = await t.auth("request-verification", { email: "other@example.com" }, cookie);
  expect(res.ok).toBeTrue();
  expect(t.mail[0].to).toBe(address);
  const proof = { token: t.linkToken("verify") };
  expect(t.sql.query("SELECT token_hash FROM team_email_links").values()[0][0]).not.toBe(proof.token);
  await t.confirm(proof, cookie, true);
  expect(await account(request("session", {}, cookie), t.db)).toBe(id);
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(1);
  expect(t.sql.query("SELECT workspace,email FROM team_emails WHERE verified_at>0").get()).toEqual({
    workspace: id,
    email: address,
  });
  expect((await t.auth("confirm-email", proof, cookie)).ok).toBeFalse();
  expect(await (await t.auth("request-verification", {}, cookie)).json()).toEqual({ verified: true });
  expect(t.mail).toHaveLength(1);
});

test("verification in another browser does not sign in or change the other user's session", async () => {
  using t = fixture();
  const owner = await t.signup();
  const proof = await t.verification(owner);
  const other = await t.signup("other@example.org");
  const otherID = await account(request("session", {}, other), t.db);
  await t.confirm(proof, other);
  expect(await account(request("session", {}, other), t.db)).toBe(otherID);
  expect(t.sql.query("SELECT email FROM team_emails WHERE verified_at>0").all()).toEqual([
    { email: address },
  ]);
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(2);
});

test("the upgrade activates only valid pending signups and keeps their original password and confirmation link", async () => {
  using t = fixture();
  const token = "1".repeat(64);
  const hash = await hashPassword(password);
  const expires = Date.now() + 60_000;
  const insert = t.sql.query("INSERT INTO team_email_links VALUES (?,?,?,?,?,?,?,?)");
  insert.run(await digest(token), "verify", address, "captern.app", null, null, hash, expires);
  insert.run("old", "verify", "expired@example.org", "captern.app", null, null, hash, 0);
  insert.run("link", "verify", "linked@example.org", "captern.app", workspace, null, hash, expires);
  insert.run("reset", "reset", "reset@example.org", "captern.app", workspace, null, null, expires);
  t.sql.exec(readFileSync(import.meta.dir + "/../migrations/0006_activate_signups.sql", "utf8"));
  expect(t.sql.query("SELECT email,verified_at FROM team_emails").all()).toEqual([
    { email: address, verified_at: 0 },
  ]);
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(0);
  const cookie = await t.login();
  const id = await account(request("session", {}, cookie), t.db);
  expect(id).toMatch(/^[a-f0-9]{64}$/);
  await t.confirm({ token }, cookie, true);
  expect(t.sql.query("SELECT workspace FROM team_emails WHERE verified_at>0").get()).toEqual({
    workspace: id,
  });
  expect(t.mail).toHaveLength(0);
});

test("successful password logins neither consume the failure allowance nor send mail", async () => {
  using t = fixture();
  const cookie = await t.signup();
  await t.confirm(await t.verification(cookie), cookie, true);
  const next = await t.auth("password-login", credentials, cookie);
  expect(next.ok).toBeTrue();
  expect(await account(request("session", {}, cookie), t.db)).toBeNull();
  expect(await account(request("session", {}, next.headers.get("set-cookie")!), t.db)).toBeTruthy();
  expect(
    t.sql.query("SELECT * FROM team_login_attempts WHERE source NOT LIKE 'signup:%'").all(),
  ).toHaveLength(0);
  expect(t.mail).toHaveLength(1);
});

test("old emailed-code actions are retired and cannot send mail or start a session", async () => {
  using t = fixture();
  expect((await t.auth("email-start", { email: address })).ok).toBeFalse();
  expect((await t.auth("email-verify", { id: "a".repeat(64), code: "123456" })).ok).toBeFalse();
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(0);
  expect(t.mail).toHaveLength(0);
});

test("invalid addresses, passwords and untrusted sites never create accounts", async () => {
  using t = fixture();
  for (const email of ["", "invalid", "a@b@c.example", "a@example.com\r\nBcc: other@example.com"])
    expect((await t.auth("password-signup", { email, password })).status).toBe(400);
  for (const password of [undefined, 123, "x".repeat(11), "x".repeat(129)])
    expect((await t.auth("password-signup", { email: address, password })).status).toBe(400);
  const start = (origin = site) => request("password-signup", credentials, "", origin);
  expect((await authenticate(start("https://example.com"), t.db, t.sender)).status).toBe(403);
  expect((await authenticate(start(legacySite), t.db, t.sender)).status).toBe(403);
  expect(t.mail).toHaveLength(0);
  expect(t.sql.query("SELECT * FROM team_emails").all()).toHaveLength(0);
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(0);
});

test("failed verification delivery cannot invalidate the account or its session", async () => {
  using t = fixture();
  const cookie = await t.signup();
  const req = () => request("request-verification", {}, cookie);
  expect((await authenticate(req(), t.db)).status).toBe(503);
  const broken = {
    async send() {
      throw new Error("Delivery failed");
    },
  };
  expect((await authenticate(req(), t.db, broken)).status).toBe(503);
  expect(t.sql.query("SELECT * FROM team_email_links").all()).toHaveLength(0);
  expect(t.sql.query("SELECT verified_at FROM team_emails").get()).toEqual({ verified_at: 0 });
  expect(await account(request("session", {}, cookie), t.db)).toBeTruthy();
});

test("links are bound to their purpose, site and expiration time", async () => {
  using t = fixture();
  const expired = await t.verification(await t.signup("expired@example.com"));
  t.sql.run("UPDATE team_email_links SET expires=0");
  expect((await t.auth("confirm-email", expired)).ok).toBeFalse();
  const proof = await t.verification(await t.signup());
  expect((await t.auth("reset-password", { ...proof, password: changed })).ok).toBeFalse();
  const otherSite = request("confirm-email", proof, "", legacySite, "api.ringops.link");
  expect((await authenticate(otherSite, t.db, t.sender)).ok).toBeFalse();
  expect(t.sql.query("SELECT * FROM team_emails WHERE verified_at>0").all()).toHaveLength(0);
  await t.confirm(proof);
  const other = request(
    "password-signup",
    { email: "legacy@example.com", password },
    "",
    legacySite,
    "api.ringops.link",
  );
  const registered = await authenticate(other, t.db, t.sender);
  expect(registered.ok).toBeTrue();
  const verify = request(
    "request-verification",
    {},
    registered.headers.get("set-cookie")!,
    legacySite,
    "api.ringops.link",
  );
  expect((await authenticate(verify, t.db, t.sender)).ok).toBeTrue();
  const { link } = t.mail.at(-1)!;
  expect(link.origin + link.pathname + link.search).toBe(legacySite + "/team?legacy=1");
  expect(link.hash.startsWith("#verify=")).toBeTrue();
});

test("a resend observes the cooldown and replaces the previous verification link", async () => {
  using t = fixture();
  const cookie = await t.signup();
  const first = await t.verification(cookie);
  expect((await t.auth("request-verification", {}, cookie)).status).toBe(429);
  expect(t.mail).toHaveLength(1);
  t.cooldown();
  const second = await t.verification(cookie);
  expect((await t.auth("confirm-email", first)).ok).toBeFalse();
  await t.confirm(second);
});

test("concurrent signup creates exactly one account and one session", async () => {
  using t = fixture();
  const signup = () => t.auth("password-signup", credentials);
  const results = await Promise.all([signup(), signup()]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(results.filter((r) => r.headers.has("set-cookie"))).toHaveLength(1);
  expect(t.sql.query("SELECT * FROM team_emails").all()).toHaveLength(1);
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(1);
  expect(t.mail).toHaveLength(0);
});

test("concurrent sends reserve a single delivery, and confirmations consume a link once", async () => {
  using t = fixture();
  const cookie = await t.signup();
  const send = () => t.auth("request-verification", {}, cookie);
  const starts = await Promise.all([send(), send()]);
  expect(starts.map((r) => r.status).sort()).toEqual([200, 429]);
  expect(t.mail).toHaveLength(1);
  const token = t.linkToken("verify");
  const verify = () => t.auth("confirm-email", { token });
  const results = await Promise.all([verify(), verify()]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(t.sql.query("SELECT * FROM team_emails WHERE verified_at>0").all()).toHaveLength(1);
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(1);
});

test("duplicate registration cannot change an existing password or its workspace", async () => {
  using t = fixture();
  await t.signup();
  const original = t.sql.query("SELECT * FROM team_emails").get();
  const res = await t.auth("password-signup", { email: address.toUpperCase(), password: changed });
  expect(res.headers.has("set-cookie")).toBeFalse();
  expect(res.status).toBe(409);
  expect((await t.auth("forgot-password", { email: address })).ok).toBeTrue();
  expect(t.mail).toHaveLength(1);
  expect(t.sql.query("SELECT * FROM team_emails").all()).toEqual([original]);
  expect((await t.auth("password-login", { email: address, password: changed })).status).toBe(401);
  await t.login();
});

test("invalid credentials get a generic response and failed sign-ins are limited per address", async () => {
  using t = fixture();
  await t.auth("logout", {}, await t.signup());
  const unknown = await t.auth("password-login", { email: "other@example.com", password });
  const wrong = await t.auth("password-login", { email: address, password: changed });
  expect(wrong.status).toBe(401);
  expect(unknown.status).toBe(wrong.status);
  expect(await unknown.json()).toEqual(await wrong.json());
  const invalid = { email: address.toUpperCase(), password: changed };
  for (let i = 1; i < 10; i++) expect((await t.auth("password-login", invalid)).status).toBe(401);
  expect((await t.auth("password-login", credentials)).status).toBe(429);
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(0);
  t.sql.run("UPDATE team_login_attempts SET attempted=attempted-901000 WHERE source NOT LIKE 'signup:%'");
  await t.login();
  expect(t.mail).toHaveLength(0);
});

test("the signup limit leaves password sign-in available and expires after 15 minutes", async () => {
  using t = fixture();
  await t.signup();
  for (let i = 1; i < 30; i++) {
    t.sql.run(
      "INSERT INTO team_login_attempts(destination,source,attempted) SELECT ?,source,attempted FROM team_login_attempts WHERE source LIKE 'signup:%' LIMIT 1",
      [await digest("signup" + i + "@example.com")],
    );
  }
  const email = "next@example.com";
  const blocked = await t.auth("password-signup", { email, password });
  expect(blocked.status).toBe(429);
  expect(blocked.headers.has("set-cookie")).toBeFalse();
  expect(t.sql.query("SELECT * FROM team_emails WHERE email=?").get(email)).toBeNull();
  await t.login();
  t.sql.run("UPDATE team_login_attempts SET attempted=attempted-901000 WHERE source LIKE 'signup:%'");
  await t.signup(email);
  expect(t.mail).toHaveLength(0);
});

test("the login source limit applies across different email addresses", async () => {
  using t = fixture();
  const login = (i: number) => t.auth("password-login", { email: "user" + i + "@example.com", password });
  expect((await login(0)).status).toBe(401);
  // Fill the rest of the window without doing dozens of password derivations.
  for (let i = 1; i < 60; i++) {
    t.sql.run(
      "INSERT INTO team_login_attempts(destination,source,attempted) SELECT ?,source,attempted FROM team_login_attempts WHERE source NOT LIKE 'signup:%' LIMIT 1",
      [await digest("user" + i + "@example.com")],
    );
  }
  expect((await login(60)).status).toBe(429);
  expect(t.mail).toHaveLength(0);
});

test("recovery resets the password once, revokes existing sessions and never signs the user in", async () => {
  using t = fixture();
  const a = await t.signup();
  await t.confirm(await t.verification(a), a, true);
  const b = await t.login();
  const id = await account(request("session", {}, a), t.db);
  t.cooldown();
  const unknown = await t.auth("forgot-password", { email: "absent@example.com" });
  expect(unknown.ok).toBeTrue();
  expect(t.mail).toHaveLength(1);
  const known = await t.auth("forgot-password", { email: address });
  expect(known.ok).toBeTrue();
  expect(await unknown.json()).toEqual(await known.json());
  expect(t.mail).toHaveLength(2);
  const token = t.linkToken("reset");
  expect((await t.auth("confirm-email", { token })).ok).toBeFalse();
  expect((await t.auth("reset-password", { token, password: "short" })).ok).toBeFalse();
  expect(await account(request("session", {}, a), t.db)).toBe(id);
  const reset = () => t.auth("reset-password", { token, password: changed });
  const results = await Promise.all([reset(), reset()]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  const result = results.find((r) => r.ok)!;
  expect(result.headers.has("set-cookie")).toBeFalse();
  expect(await result.json()).toEqual({ email: address });
  expect((await reset()).ok).toBeFalse();
  expect(await account(request("session", {}, a), t.db)).toBeNull();
  expect(await account(request("session", {}, b), t.db)).toBeNull();
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(0);
  expect((await t.auth("password-login", credentials)).status).toBe(401);
  expect(await account(request("session", {}, await t.login(changed)), t.db)).toBe(id);
  expect(t.mail).toHaveLength(2);
});

test("unverified customers can recover their password without creating a second workspace", async () => {
  using t = fixture();
  const cookie = await t.signup();
  const id = await account(request("session", {}, cookie), t.db);
  expect((await t.auth("forgot-password", { email: address })).ok).toBeTrue();
  const res = await t.auth("reset-password", { token: t.linkToken("reset"), password: changed });
  expect(res.ok).toBeTrue();
  expect(res.headers.has("set-cookie")).toBeFalse();
  expect(await account(request("session", {}, cookie), t.db)).toBeNull();
  expect(await account(request("session", {}, await t.login(changed)), t.db)).toBe(id);
  expect(t.mail).toHaveLength(1);
});

test("previously verified accounts can set a first password through recovery and keep their workspace", async () => {
  using t = fixture();
  t.sql.run("INSERT INTO team_emails(workspace,email,verified_at) VALUES(?,?,?)", [
    workspace,
    address,
    Date.now(),
  ]);
  expect((await t.auth("password-login", credentials)).status).toBe(401);
  expect(t.mail).toHaveLength(0);
  expect((await t.auth("forgot-password", { email: address })).ok).toBeTrue();
  const reset = () => t.auth("reset-password", { token: t.linkToken("reset"), password });
  t.sql.run("UPDATE team_email_links SET expires=0");
  expect((await reset()).ok).toBeFalse();
  t.cooldown();
  expect((await t.auth("forgot-password", { email: address })).ok).toBeTrue();
  expect((await reset()).ok).toBeTrue();
  expect(await account(request("session", {}, await t.login()), t.db)).toBe(workspace);
});

test("hourly delivery limits apply independently to the destination and request source", async () => {
  using t = fixture();
  const cookie = await t.signup();
  const send = () => t.auth("request-verification", {}, cookie);
  for (let i = 0; i < 6; i++) {
    expect((await send()).ok).toBeTrue();
    t.cooldown();
  }
  expect((await send()).status).toBe(429);
  const reset = (email: string) => t.auth("forgot-password", { email });
  for (let i = 0; i < 24; i++) {
    const email = "user" + i + "@example.com";
    t.sql.run("INSERT INTO team_emails(workspace,email,verified_at) VALUES(?,?,?)", [
      String(i),
      email,
      Date.now(),
    ]);
    expect((await reset(email)).ok).toBeTrue();
  }
  expect((await reset("next@example.com")).status).toBe(429);
  expect(t.mail).toHaveLength(30);
  t.sql.run("UPDATE team_email_sends SET sent=sent-3600000");
  expect((await send()).ok).toBeTrue();
});

test("expired or switched sessions cannot turn email linking into a new account", async () => {
  using t = fixture();
  const cookie = await t.session("f".repeat(64));
  const result = (await (await t.auth("session", {}, cookie)).json()) as { linkWorkspace: string };
  expect(result.linkWorkspace).toBe(workspace);
  const start = (linkWorkspace: string) =>
    t.auth("password-signup", { ...credentials, linkWorkspace }, cookie);
  expect((await start("other-workspace")).status).toBe(401);
  expect((await t.auth("password-signup", credentials, cookie)).ok).toBeFalse();
  await t.auth("logout", {}, cookie);
  expect((await start(result.linkWorkspace)).status).toBe(401);
  expect(t.mail).toHaveLength(0);
  expect(t.sql.query("SELECT * FROM team_emails").all()).toHaveLength(0);
});

test("only the original passkey session can attach a verified email", async () => {
  using t = fixture();
  t.sql.run("INSERT INTO team_passkeys VALUES('sample',?,X'01',0)", [workspace]);
  const cookie = await t.session("b".repeat(64));
  expect(await (await t.auth("session", {}, cookie)).json()).toMatchObject({ signedIn: true, email: null });
  const proof = await t.linkWorkspace(cookie);
  const other = await t.session("c".repeat(64));
  expect((await t.auth("confirm-email", proof, other)).ok).toBeFalse();
  expect(t.sql.query("SELECT * FROM team_emails").all()).toHaveLength(0);
  t.cooldown();
  await t.confirm(await t.linkWorkspace(cookie), cookie);
  expect(await account(request("session", {}, cookie), t.db)).toBeNull();
  expect(await account(request("session", {}, await t.login()), t.db)).toBe(workspace);
  expect(t.sql.query("SELECT email FROM team_emails WHERE workspace=?").get(workspace)).toEqual({
    email: address,
  });
  const relink = { email: "different@example.com", password, linkWorkspace: workspace };
  expect((await t.auth("password-signup", relink, other)).ok).toBeFalse();
});

test("an email cannot overwrite another verified workspace during migration", async () => {
  using t = fixture();
  const legacy = "admin_" + "a".repeat(64);
  const id = await digest(legacy);
  t.sql.run("INSERT INTO team_subscriptions(subscription,workspace) VALUES('sub_test',?)", [id]);
  const proof = await t.linkWorkspace("", legacy);
  t.sql.run("INSERT INTO team_emails(workspace,email,verified_at) VALUES(?,?,?)", [
    id,
    "existing@example.com",
    Date.now(),
  ]);
  expect((await t.auth("confirm-email", proof)).ok).toBeFalse();
  expect(t.sql.query("SELECT email FROM team_emails").all()).toEqual([{ email: "existing@example.com" }]);
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(0);
});

test("an old admin key links once and only with an existing subscription", async () => {
  using t = fixture();
  const legacy = "admin_" + "a".repeat(64);
  const id = await digest(legacy);
  expect((await t.auth("password-signup", { ...credentials, legacy })).ok).toBeFalse();
  expect(t.mail).toHaveLength(0);
  t.sql.run("INSERT INTO team_subscriptions(subscription,workspace) VALUES('sub_test',?)", [id]);
  const proof = await t.linkWorkspace("", legacy);
  expect(await enrolled(t.db, id)).toBeFalse();
  await t.confirm(proof);
  expect(await account(request("session", {}, await t.login()), t.db)).toBe(id);
  expect(await enrolled(t.db, id)).toBeTrue();
  expect((await t.auth("password-signup", { email: "new@example.com", password, legacy })).ok).toBeFalse();
  expect(t.mail).toHaveLength(1);
});

test("sessions require the right origin, expire and are revoked on logout", async () => {
  using t = fixture();
  const cookie = await t.session("b".repeat(64));
  expect(await account(request("session", {}, cookie, "https://other.example"), t.db)).toBeNull();
  expect(await account(request("session", {}, cookie), t.db)).toBe(workspace);
  t.sql.run("UPDATE team_sessions SET expires=0");
  expect(await account(request("session", {}, cookie), t.db)).toBeNull();
  t.sql.run("UPDATE team_sessions SET expires=?", [Date.now() + 60000]);
  const res = await t.auth("logout", {}, cookie);
  expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
  expect(await account(request("session", {}, cookie), t.db)).toBeNull();
});

test("passkey recovery uses the matching relay, consumes challenges and cannot enroll new passkeys", async () => {
  using t = fixture();
  for (const host of ["ringops.link", "captern.app"]) {
    const req = request("login", {}, "", "https://" + host, "api." + host);
    const { options } = (await (await authenticate(req, t.db)).json()) as { options: { rpId: string } };
    expect(options.rpId).toBe(host);
  }
  expect((await authenticate(request("login", {}, "", legacySite), t.db)).status).toBe(403);
  const { id } = (await (await t.auth("login")).json()) as { id: string };
  expect((await t.auth("verify", { id, response: { id: "unknown" } })).ok).toBeFalse();
  expect(t.sql.query("SELECT * FROM team_challenges WHERE id=?").get(id)).toBeNull();
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(0);
  expect((await t.auth("register")).ok).toBeFalse();
  expect((await t.auth("backup", {}, await t.session("b".repeat(64)))).ok).toBeFalse();
});
