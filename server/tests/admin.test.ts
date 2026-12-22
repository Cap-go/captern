import { expect, test } from "bun:test";
import { manageAccounts } from "../src/admin";
import { applyBilling, teamAccess } from "../src/billing";
import { asD1, testDatabase } from "./d1";

const admin = "a".repeat(64);
const target = "b".repeat(64);
const other = "c".repeat(64);
const day = 86_400_000;

function fixture() {
  const sql = testDatabase();
  const db = asD1(sql);
  sql.run(
    `INSERT INTO team_emails(workspace,email,verified_at,password_hash)
     VALUES (?,'admin@example.com',1,'private-hash'), (?,'member@example.com',0,'private-hash')`,
    [admin, target],
  );
  sql.run("INSERT INTO team_admins(workspace) VALUES(?)", [admin]);

  const request = (action: string, data = {}) => manageAccounts(db, admin, { action, ...data });
  const list = async (filters = {}) => {
    const response = await request("admin-list", filters);
    expect(response.status).toBe(200);
    return (await response.json()) as { total: number; accounts: { workspace: string }[] };
  };
  const update = async (operation: string, trialUntil?: number) => {
    const response = await request("admin-update", { operation, target, trialUntil });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });
  };
  return { db, sql, request, list, update, [Symbol.dispose]: () => sql.close() };
}

test("admin access follows the authenticated workspace and is rechecked on every request", async () => {
  using t = fixture();
  await t.update("team");
  expect((await teamAccess(t.db, admin)).admin).toBeTrue();
  expect((await teamAccess(t.db, target)).admin).toBeFalse();
  t.sql.run("DELETE FROM team_admins WHERE workspace=?", [admin]);
  for (const actor of [target, admin]) {
    for (const action of ["admin-list", "admin-update", "admin-history"]) {
      const response = await manageAccounts(t.db, actor, {
        action,
        target,
        operation: "revoke",
        admin: true,
        workspace: admin,
      });
      expect(response.status).toBe(403);
      expect(await response.text()).not.toContain("member@example.com");
    }
  }
  expect((await teamAccess(t.db, target)).grant).toBe("team");
});

test("a Stripe cancellation leaves a provisioned administrator's permanent Team access intact", async () => {
  using t = fixture();
  t.sql.run("INSERT INTO team_access_grants(workspace,kind) VALUES(?,'team')", [admin]);
  t.sql.run("INSERT INTO team_subscriptions(subscription,workspace,paid_through) VALUES('sub',?,?)", [
    admin,
    Date.now() + day,
  ]);
  await applyBilling(t.db, {
    type: "customer.subscription.deleted",
    livemode: true,
    data: { object: { id: "sub" } },
  });
  expect(await teamAccess(t.db, admin)).toEqual({
    admin: true,
    grant: "team",
    trialUntil: null,
    paidUntil: 0,
    until: Number.MAX_SAFE_INTEGER,
  });
});

test("the directory combines current and legacy accounts without exposing credentials", async () => {
  using t = fixture();
  const paid = Date.now() + day;
  const legacy = "d".repeat(64);
  t.sql.run("INSERT INTO team_passkeys VALUES ('private-key',?,X'00',0),('private-key2',?,X'01',0)", [
    target,
    other,
  ]);
  t.sql.run("INSERT INTO team_sessions VALUES ('private-session',?,?),('expired',?,0)", [
    target,
    paid,
    target,
  ]);
  t.sql.run(
    `INSERT INTO team_subscriptions(subscription,workspace,paid_through,ended)
     VALUES ('private-sub',?,?,0),('ended',?,?,1),('legacy',?,?,0),('unlinked',NULL,?,0)`,
    [target, paid, target, paid + day, legacy, paid, paid],
  );
  const { accounts, total } = await t.list();
  expect(total).toBe(4);
  expect(JSON.stringify(accounts)).not.toContain("private-");
  expect(accounts.find((a) => a.workspace === admin)).toMatchObject({
    self: true,
    admin: true,
    verified: true,
    email: "admin@example.com",
  });
  expect(accounts.find((a) => a.workspace === target)).toMatchObject({
    email: "member@example.com",
    admin: false,
    verified: false,
    self: false,
    sessions: 1,
    paidUntil: paid,
    grant: null,
    trialUntil: null,
  });
  for (const id of [other, legacy])
    expect(accounts.find((a) => a.workspace === id)).toMatchObject({ email: null });
});

test("account search is case insensitive and paginates without duplicate or missing results", async () => {
  using t = fixture();
  for (let i = 1; i <= 28; i++)
    t.sql.run("INSERT INTO team_emails(workspace,email,verified_at) VALUES(?,?,0)", [
      i.toString(16).padStart(64, "0"),
      "batch" + i + "@example.com",
    ]);
  const first = await t.list({ search: "BATCH" });
  const second = await t.list({ search: "batch", offset: 25 });
  expect(first.total).toBe(28);
  expect(second.total).toBe(28);
  expect(first.accounts).toHaveLength(25);
  expect(second.accounts).toHaveLength(3);
  expect(new Set([...first.accounts, ...second.accounts].map((a) => a.workspace)).size).toBe(28);
  expect(await t.list({ search: "absent" })).toEqual({ accounts: [], total: 0 });
});

test("changing a trial, granting permanent Team and revoking access preserve paid periods", async () => {
  using t = fixture();
  const paid = Date.now() + 10 * day;
  t.sql.run("INSERT INTO team_subscriptions(subscription,workspace,paid_through) VALUES('sub',?,?)", [
    target,
    paid,
  ]);
  await t.update("trial", paid - day);
  expect((await teamAccess(t.db, target)).until).toBe(paid);
  await t.update("trial", paid + day);
  expect(await teamAccess(t.db, target)).toMatchObject({
    grant: "trial",
    until: paid + day,
    trialUntil: paid + day,
    paidUntil: paid,
  });
  await t.update("team");
  expect(await teamAccess(t.db, target)).toMatchObject({
    grant: "team",
    until: Number.MAX_SAFE_INTEGER,
    trialUntil: null,
    paidUntil: paid,
  });
  await t.update("revoke");
  expect(await teamAccess(t.db, target)).toMatchObject({ grant: null, until: paid, paidUntil: paid });
  const history = await t.request("admin-history", { target });
  expect(await history.json()).toMatchObject({
    events: [
      { action: "revoke", actor: "admin@example.com", at: expect.any(Number) },
      { action: "team", trialUntil: null },
      { action: "trial", trialUntil: paid + day },
      { action: "trial", trialUntil: paid - day },
    ],
  });
});

test("a trial can be set more than a year ahead and still has a finite deadline", async () => {
  using t = fixture();
  const trialUntil = Date.now() + 730 * day;
  await t.update("trial", trialUntil);
  expect(await teamAccess(t.db, target)).toMatchObject({ grant: "trial", trialUntil, until: trialUntil });
  await t.update("revoke");
  expect(await teamAccess(t.db, target)).toMatchObject({ grant: null, trialUntil: null, until: 0 });
});

test("an expired trial stops granting access without a cleanup job", async () => {
  using t = fixture();
  await t.update("trial", Date.now() + day);
  const expired = Date.now() - day;
  t.sql.run("UPDATE team_access_grants SET trial_until=? WHERE workspace=?", [expired, target]);
  expect((await teamAccess(t.db, target)).until).toBeLessThanOrEqual(Date.now());
  expect((await t.list({ search: "member" })).accounts[0]).toMatchObject({
    grant: "trial",
    trialUntil: expired,
    paidUntil: 0,
  });
});

test("signing an account out ends only its sessions and leaves its Team grant intact", async () => {
  using t = fixture();
  for (const [hash, workspace] of [
    ["one", target],
    ["two", target],
    ["three", admin],
  ])
    t.sql.run("INSERT INTO team_sessions VALUES(?,?,?)", [hash, workspace, Date.now() + day]);
  await t.update("team");
  await t.update("signout");
  expect(t.sql.query("SELECT workspace FROM team_sessions").all()).toEqual([{ workspace: admin }]);
  expect((await teamAccess(t.db, target)).grant).toBe("team");
  const ownLog = await t.request("admin-history", { target: admin });
  expect(await ownLog.json()).toEqual({ events: [] });
  const log = await t.request("admin-history", { target });
  expect(await log.json()).toMatchObject({ events: [{ action: "signout" }, { action: "team" }] });
});

test("protected targets, unknown operations and invalid trial dates cause no account changes", async () => {
  using t = fixture();
  t.sql.run("INSERT INTO team_emails(workspace,email,verified_at) VALUES(?,'other@example.com',1)", [other]);
  t.sql.run("INSERT INTO team_admins(workspace) VALUES(?)", [other]);
  const rejected = async (data: object) => {
    const response = await t.request("admin-update", data);
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
  };
  for (const id of [admin, other, "e".repeat(64), "bad-id"])
    for (const operation of ["team", "signout"]) await rejected({ target: id, operation });
  await rejected({ target, operation: "admin" });
  for (const trialUntil of [null, undefined, "tomorrow", Date.now() - day, Number.MAX_SAFE_INTEGER])
    await rejected({ target, operation: "trial", trialUntil });
  expect(t.sql.query("SELECT * FROM team_access_grants").all()).toHaveLength(0);
  expect(t.sql.query("SELECT * FROM team_admin_events").all()).toHaveLength(0);
});
