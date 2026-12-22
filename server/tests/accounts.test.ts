import { Database, type SQLQueryBindings } from "bun:sqlite";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { account, authenticate, enrolled, site, legacySite } from "../src/accounts";
import { digest } from "../src/billing";

const address = "customer@example.com";
const workspace = "a".repeat(64);

function request(action: string, extra = {}, cookie = "", origin = site, relay = "api.captern.app") {
  return new Request("https://" + relay + "/team/auth", {
    method: "POST",
    headers: { origin, cookie, "content-type": "application/json", "cf-connecting-ip": "192.0.2.1" },
    body: JSON.stringify({ action, ...extra }),
  });
}

function fixture() {
  const sql = new Database(":memory:");
  for (const migration of ["0002_team_billing", "0003_passkeys", "0004_customer_email"])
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

  const mail: { to: string; code: string }[] = [];
  const sender: SendEmail = {
    async send(message) {
      if (!("text" in message) || typeof message.to !== "string") throw new Error("Missing message");
      const code = message.text?.match(/\b\d{6}\b/)?.[0];
      if (!code) throw new Error("Missing code");
      mail.push({ to: message.to, code });
      return { messageId: "test-message" };
    },
  };
  const auth = (action: string, extra = {}, cookie = "") =>
    authenticate(request(action, extra, cookie), db, sender);
  const start = async (email = address, cookie = "", legacy?: string) => {
    const before = mail.length;
    const res = await auth(
      "email-start",
      { email, legacy, linkWorkspace: cookie ? workspace : undefined },
      cookie,
    );
    expect(res.status).toBe(200);
    expect(mail).toHaveLength(before + 1);
    const { id } = (await res.json()) as { id: string };
    expect(id).toBeString();
    return { id, code: mail.at(-1)!.code };
  };
  const session = async (token: string) => {
    sql.run("INSERT INTO team_sessions VALUES(?,?,?)", [await digest(token), workspace, Date.now() + 60000]);
    return "__Host-ringops=" + token;
  };
  const cooldown = () => sql.run("UPDATE team_email_sends SET sent=sent-61000");
  return { db, sql, mail, auth, sender, start, session, cooldown, [Symbol.dispose]: () => sql.close() };
}

test("only verification creates an account, and signing in again reuses its workspace", async () => {
  using t = fixture();
  const proof = await t.start("  Customer@Example.COM  ");
  expect(t.mail[0].to).toBe(address);
  expect(t.sql.query("SELECT * FROM team_emails").all()).toHaveLength(0);
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(0);
  const stored = t.sql.query("SELECT id_hash,code_hash FROM team_email_challenges").values()[0];
  expect(stored[0]).not.toBe(proof.id);
  expect(stored[1]).not.toBe(proof.code);
  const result = await t.auth("email-verify", proof);
  expect(await result.json()).toMatchObject({ signedIn: true, email: address });
  const cookie = result.headers.get("set-cookie")!;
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
  expect((await t.auth("email-verify", proof)).ok).toBeFalse();
  const next = await t.auth("email-verify", await t.start());
  expect(await account(request("session", {}, next.headers.get("set-cookie")!), t.db)).toBe(id);
  expect(t.sql.query("SELECT * FROM team_emails").all()).toHaveLength(1);
});

test("invalid addresses, an untrusted site and a failed send never create accounts", async () => {
  using t = fixture();
  for (const email of ["", "invalid", "a@b@c.example", "a@example.com\r\nBcc: other@example.com"])
    expect((await t.auth("email-start", { email })).status).toBe(400);
  const start = (origin = site) => request("email-start", { email: address }, "", origin);
  expect((await authenticate(start("https://example.com"), t.db, t.sender)).status).toBe(403);
  expect((await authenticate(start(legacySite), t.db, t.sender)).status).toBe(403);
  expect(t.mail).toHaveLength(0);
  expect((await authenticate(start(), t.db)).status).toBe(503);
  const broken = {
    async send() {
      throw new Error("Delivery failed");
    },
  };
  const other = request("email-start", { email: "other@example.com" });
  expect((await authenticate(other, t.db, broken)).status).toBe(503);
  expect(t.sql.query("SELECT * FROM team_email_challenges").all()).toHaveLength(0);
  expect(t.sql.query("SELECT * FROM team_emails").all()).toHaveLength(0);
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(0);
});

test("codes expire, stop after five failures and cannot cross site origins", async () => {
  using t = fixture();
  const proof = await t.start();
  const wrong = { id: proof.id, code: proof.code === "000000" ? "111111" : "000000" };
  for (let i = 0; i < 5; i++) expect((await t.auth("email-verify", wrong)).ok).toBeFalse();
  expect((await t.auth("email-verify", proof)).ok).toBeFalse();
  const expired = await t.start("second@example.com");
  t.sql.run("UPDATE team_email_challenges SET expires=0");
  expect((await t.auth("email-verify", expired)).ok).toBeFalse();
  const valid = await t.start("third@example.com");
  const otherSite = request("email-verify", valid, "", legacySite, "api.ringops.link");
  expect((await authenticate(otherSite, t.db, t.sender)).ok).toBeFalse();
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(0);
  expect((await t.auth("email-verify", valid)).ok).toBeTrue();
});

test("a resend observes the cooldown, replaces the previous challenge and allows retry", async () => {
  using t = fixture();
  const first = await t.start();
  expect((await t.auth("email-start", { email: address.toUpperCase() })).status).toBe(429);
  expect(t.mail).toHaveLength(1);
  t.cooldown();
  const second = await t.start();
  expect((await t.auth("email-verify", first)).ok).toBeFalse();
  const wrong = { id: second.id, code: second.code === "111111" ? "222222" : "111111" };
  expect((await t.auth("email-verify", wrong)).ok).toBeFalse();
  expect((await t.auth("email-verify", second)).ok).toBeTrue();
});

test("concurrent sends reserve a single delivery, and concurrent verification creates one session", async () => {
  using t = fixture();
  const send = () => t.auth("email-start", { email: address });
  const starts = await Promise.all([send(), send()]);
  expect(starts.map((r) => r.status).sort()).toEqual([200, 429]);
  expect(t.mail).toHaveLength(1);
  const { id } = (await starts.find((r) => r.ok)!.json()) as { id: string };
  const verify = () => t.auth("email-verify", { id, code: t.mail[0].code });
  const sessions = await Promise.all([verify(), verify()]);
  expect(sessions.filter((r) => r.ok)).toHaveLength(1);
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(1);
});

test("hourly delivery limits apply independently to the destination and request source", async () => {
  using t = fixture();
  const send = (email: string) => t.auth("email-start", { email });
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
  const start = (linkWorkspace: string) => t.auth("email-start", { email: address, linkWorkspace }, cookie);
  expect((await start("other-workspace")).status).toBe(401);
  expect((await t.auth("email-start", { email: address }, cookie)).ok).toBeFalse();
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
  const proof = await t.start(address, cookie);
  const other = await t.session("c".repeat(64));
  expect((await t.auth("email-verify", proof, other)).ok).toBeFalse();
  expect(t.sql.query("SELECT * FROM team_emails").all()).toHaveLength(0);
  t.cooldown();
  const linked = await t.auth("email-verify", await t.start(address, cookie), cookie);
  expect(await account(request("session", {}, linked.headers.get("set-cookie")!), t.db)).toBe(workspace);
  expect(t.sql.query("SELECT email FROM team_emails WHERE workspace=?").get(workspace)).toEqual({
    email: address,
  });
  expect(await account(request("session", {}, cookie), t.db)).toBeNull();
  expect((await t.auth("email-start", { email: "different@example.com" }, other)).ok).toBeFalse();
});

test("an email cannot overwrite another verified workspace during migration", async () => {
  using t = fixture();
  const legacy = "admin_" + "a".repeat(64);
  const id = await digest(legacy);
  t.sql.run("INSERT INTO team_subscriptions(subscription,workspace) VALUES('sub_test',?)", [id]);
  const proof = await t.start(address, "", legacy);
  t.sql.run("INSERT INTO team_emails VALUES(?,?,?)", [id, "existing@example.com", Date.now()]);
  expect((await t.auth("email-verify", proof)).ok).toBeFalse();
  expect(t.sql.query("SELECT email FROM team_emails").all()).toEqual([{ email: "existing@example.com" }]);
  expect(t.sql.query("SELECT * FROM team_sessions").all()).toHaveLength(0);
});

test("an old admin key links once and only with an existing subscription", async () => {
  using t = fixture();
  const legacy = "admin_" + "a".repeat(64);
  const id = await digest(legacy);
  expect((await t.auth("email-start", { email: address, legacy })).ok).toBeFalse();
  expect(t.mail).toHaveLength(0);
  t.sql.run("INSERT INTO team_subscriptions(subscription,workspace) VALUES('sub_test',?)", [id]);
  const proof = await t.start(address, "", legacy);
  expect(await enrolled(t.db, id)).toBeFalse();
  const linked = await t.auth("email-verify", proof);
  expect(await account(request("session", {}, linked.headers.get("set-cookie")!), t.db)).toBe(id);
  expect(await enrolled(t.db, id)).toBeTrue();
  expect((await t.auth("email-start", { email: "new@example.com", legacy })).ok).toBeFalse();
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
