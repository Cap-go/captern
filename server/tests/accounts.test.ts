import { Database, type SQLQueryBindings } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { account, authenticate, enrolled, site, legacySite } from "../src/accounts";
import { digest } from "../src/billing";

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
  const signup = async (email = address, cookie = "", legacy?: string) => {
    const before = mail.length;
    const res = await auth(
      "password-signup",
      { email, password, legacy, linkWorkspace: cookie ? workspace : undefined },
      cookie,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: true });
    expect(res.headers.has("set-cookie")).toBeFalse();
    expect(mail).toHaveLength(before + 1);
    return { token: linkToken("verify") };
  };
  const confirm = async (proof: { token: string }, cookie = "") => {
    const res = await auth("confirm-email", proof, cookie);
    expect(res.ok).toBeTrue();
    expect(await res.json()).toEqual({ email: address });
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
    confirm,
    linkToken,
    login,
    session,
    cooldown,
    [Symbol.dispose]: () => sql.close(),
  };
}

test("signup verifies email once, then every sign-in uses a password without sending email", async () => {
  using t = fixture();
  const proof = await t.signup("  Customer@Example.COM  ");
  expect(t.mail[0].to).toBe(address);
  expect(t.sql.query("SELECT * FROM team_emails").all()).toHaveLength(0);
  expect((await t.auth("password-login", credentials)).status).toBe(401);
  const [tokenHash, passwordHash] = t.sql
    .query("SELECT token_hash,password_hash FROM team_email_links")
    .values()[0];
  expect(tokenHash).not.toBe(proof.token);
  expect(passwordHash).toBeString();
  expect(passwordHash).not.toContain(password);
  await t.confirm(proof);
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(0);
  expect((await t.auth("confirm-email", proof)).ok).toBeFalse();
  const cookie = await t.login();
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
  expect(t.sql.query("SELECT workspace,email FROM team_emails WHERE verified_at>0").get()).toEqual({
    workspace: id,
    email: address,
  });
  await t.auth("logout", {}, cookie);
  const noMailer = await authenticate(request("password-login", credentials), t.db);
  expect(noMailer.ok).toBeTrue();
  expect(await account(request("session", {}, noMailer.headers.get("set-cookie")!), t.db)).toBe(id);
  expect(t.mail).toHaveLength(1);
});

test("successful password logins neither consume the failure allowance nor send mail", async () => {
  using t = fixture();
  await t.confirm(await t.signup());
  const cookie = await t.login();
  const next = await t.auth("password-login", credentials, cookie);
  expect(next.ok).toBeTrue();
  expect(await account(request("session", {}, cookie), t.db)).toBeNull();
  expect(await account(request("session", {}, next.headers.get("set-cookie")!), t.db)).toBeTruthy();
  expect(t.sql.query("SELECT * FROM team_login_attempts").all()).toHaveLength(0);
  expect(t.mail).toHaveLength(1);
});

test("old emailed-code actions are retired and cannot send mail or start a session", async () => {
  using t = fixture();
  expect((await t.auth("email-start", { email: address })).ok).toBeFalse();
  expect((await t.auth("email-verify", { id: "a".repeat(64), code: "123456" })).ok).toBeFalse();
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(0);
  expect(t.mail).toHaveLength(0);
});

test("invalid addresses, passwords, untrusted sites and failed sends never create accounts", async () => {
  using t = fixture();
  for (const email of ["", "invalid", "a@b@c.example", "a@example.com\r\nBcc: other@example.com"])
    expect((await t.auth("password-signup", { email, password })).status).toBe(400);
  for (const password of [undefined, 123, "x".repeat(11), "x".repeat(129)])
    expect((await t.auth("password-signup", { email: address, password })).status).toBe(400);
  const start = (origin = site) => request("password-signup", credentials, "", origin);
  expect((await authenticate(start("https://example.com"), t.db, t.sender)).status).toBe(403);
  expect((await authenticate(start(legacySite), t.db, t.sender)).status).toBe(403);
  expect(t.mail).toHaveLength(0);
  expect((await authenticate(start(), t.db)).status).toBe(503);
  const broken = {
    async send() {
      throw new Error("Delivery failed");
    },
  };
  const other = request("password-signup", { email: "other@example.com", password });
  expect((await authenticate(other, t.db, broken)).status).toBe(503);
  expect(t.sql.query("SELECT * FROM team_email_links").all()).toHaveLength(0);
  expect(t.sql.query("SELECT * FROM team_emails").all()).toHaveLength(0);
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(0);
});

test("links are bound to their purpose, site and expiration time", async () => {
  using t = fixture();
  const expired = await t.signup("expired@example.com");
  t.sql.run("UPDATE team_email_links SET expires=0");
  expect((await t.auth("confirm-email", expired)).ok).toBeFalse();
  const proof = await t.signup();
  expect((await t.auth("reset-password", { ...proof, password: changed })).ok).toBeFalse();
  const otherSite = request("confirm-email", proof, "", legacySite, "api.ringops.link");
  expect((await authenticate(otherSite, t.db, t.sender)).ok).toBeFalse();
  expect(t.sql.query("SELECT * FROM team_emails").all()).toHaveLength(0);
  await t.confirm(proof);
  const other = request(
    "password-signup",
    { email: "legacy@example.com", password },
    "",
    legacySite,
    "api.ringops.link",
  );
  expect((await authenticate(other, t.db, t.sender)).ok).toBeTrue();
  const { link } = t.mail.at(-1)!;
  expect(link.origin + link.pathname + link.search).toBe(legacySite + "/team?legacy=1");
  expect(link.hash.startsWith("#verify=")).toBeTrue();
});

test("a resend observes the cooldown and replaces the previous verification link", async () => {
  using t = fixture();
  const first = await t.signup();
  expect((await t.auth("password-signup", { email: address.toUpperCase(), password })).status).toBe(429);
  expect(t.mail).toHaveLength(1);
  t.cooldown();
  const second = await t.signup();
  expect((await t.auth("confirm-email", first)).ok).toBeFalse();
  await t.confirm(second);
});

test("concurrent signups send one link, and concurrent confirmations create only one account", async () => {
  using t = fixture();
  const send = () => t.auth("password-signup", credentials);
  const starts = await Promise.all([send(), send()]);
  expect(starts.map((r) => r.status).sort()).toEqual([200, 429]);
  expect(t.mail).toHaveLength(1);
  const token = t.linkToken("verify");
  const verify = () => t.auth("confirm-email", { token });
  const results = await Promise.all([verify(), verify()]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(t.sql.query("SELECT * FROM team_emails").all()).toHaveLength(1);
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(0);
});

test("duplicate registration cannot change an existing password or its workspace", async () => {
  using t = fixture();
  await t.confirm(await t.signup());
  const original = t.sql.query("SELECT * FROM team_emails").get();
  t.cooldown();
  const res = await t.auth("password-signup", { email: address.toUpperCase(), password: changed });
  expect(res.headers.has("set-cookie")).toBeFalse();
  expect(res.status).toBe(409);
  expect((await t.auth("forgot-password", { email: address })).ok).toBeTrue();
  expect(t.mail).toHaveLength(2);
  expect(t.sql.query("SELECT * FROM team_emails").all()).toEqual([original]);
  expect((await t.auth("password-login", { email: address, password: changed })).status).toBe(401);
  await t.login();
});

test("invalid credentials get a generic response and failed sign-ins are limited per address", async () => {
  using t = fixture();
  await t.confirm(await t.signup());
  const unknown = await t.auth("password-login", { email: "other@example.com", password });
  const wrong = await t.auth("password-login", { email: address, password: changed });
  expect(wrong.status).toBe(401);
  expect(unknown.status).toBe(wrong.status);
  expect(await unknown.json()).toEqual(await wrong.json());
  const invalid = { email: address.toUpperCase(), password: changed };
  for (let i = 1; i < 10; i++) expect((await t.auth("password-login", invalid)).status).toBe(401);
  expect((await t.auth("password-login", credentials)).status).toBe(429);
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(0);
  t.sql.run("UPDATE team_login_attempts SET attempted=attempted-901000");
  await t.login();
  expect(t.mail).toHaveLength(1);
});

test("the login source limit applies across different email addresses", async () => {
  using t = fixture();
  const login = (i: number) => t.auth("password-login", { email: "user" + i + "@example.com", password });
  expect((await login(0)).status).toBe(401);
  // Fill the rest of the window without doing dozens of password derivations.
  for (let i = 1; i < 60; i++) {
    t.sql.run(
      "INSERT INTO team_login_attempts(destination,source,attempted) SELECT ?,source,attempted FROM team_login_attempts LIMIT 1",
      [await digest("user" + i + "@example.com")],
    );
  }
  expect((await login(60)).status).toBe(429);
  expect(t.mail).toHaveLength(0);
});

test("recovery resets the password once, revokes existing sessions and never signs the user in", async () => {
  using t = fixture();
  await t.confirm(await t.signup());
  const a = await t.login();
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
  const send = (email: string) => t.auth("password-signup", { email, password });
  for (let i = 0; i < 6; i++) {
    expect((await send(address)).ok).toBeTrue();
    t.cooldown();
  }
  expect((await send(address)).status).toBe(429);
  for (let i = 0; i < 24; i++) expect((await send("user" + i + "@example.com")).ok).toBeTrue();
  expect((await send("next@example.com")).status).toBe(429);
  expect(t.mail).toHaveLength(30);
  t.sql.run("UPDATE team_email_sends SET sent=sent-3600000");
  expect((await send(address)).ok).toBeTrue();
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
  const proof = await t.signup(address, cookie);
  const other = await t.session("c".repeat(64));
  expect((await t.auth("confirm-email", proof, other)).ok).toBeFalse();
  expect(t.sql.query("SELECT * FROM team_emails").all()).toHaveLength(0);
  t.cooldown();
  await t.confirm(await t.signup(address, cookie), cookie);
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
  const proof = await t.signup(address, "", legacy);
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
  const proof = await t.signup(address, "", legacy);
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
