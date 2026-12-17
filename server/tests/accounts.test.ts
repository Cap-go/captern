import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { account, authenticate, site } from "../src/accounts";
import { digest } from "../src/billing";

function fixture() {
  const sql = new Database(":memory:");
  for (const migration of ["0002_team_billing", "0003_passkeys"])
    sql.exec(
      require("node:fs").readFileSync(import.meta.dir + "/../migrations/" + migration + ".sql", "utf8"),
    );
  const db = {
    prepare: (query: string) => ({
      bind: (...args: string[]) => ({
        first: (field?: string) => {
          const row = sql.query(query).get(...args) as Record<string, unknown> | null;
          return field ? (row?.[field] ?? null) : row;
        },
        run: () => sql.query(query).run(...args),
        all: () => ({ results: sql.query(query).all(...args) }),
      }),
    }),
    batch: (items: { run(): unknown }[]) => items.map((item) => item.run()),
  } as unknown as D1Database;
  return { sql, db };
}
function request(action: string, extra = {}, cookie = "", origin = site) {
  return new Request("https://api.captern.app/team/auth", {
    method: "POST",
    headers: { origin, cookie, "content-type": "application/json" },
    body: JSON.stringify({ action, ...extra }),
  });
}
test("challenge is single use and registration needs a verified credential", async () => {
  const { db, sql } = fixture();
  expect((await authenticate(request("register", {}, "", "https://example.com"), db)).status).toBe(403);
  const { id, options } = (await (await authenticate(request("register"), db)).json()) as any;
  expect(options.authenticatorSelection.userVerification).toBe("required");
  const attempt = () => authenticate(request("verify", { id, response: {} }), db);
  expect((await attempt()).status).toBe(401);
  expect(((await (await attempt()).json()) as any).message).toContain("expired");
  expect(sql.query("SELECT * FROM team_sessions").all()).toHaveLength(0);
  sql.close();
});
test("migration requires an existing subscription and cannot be repeated after linking", async () => {
  const { db, sql } = fixture();
  const legacy = "admin_" + "a".repeat(64);
  const workspace = await digest(legacy);
  const start = () => authenticate(request("register", { legacy }), db);
  expect((await start()).status).toBe(400);
  sql.run("INSERT INTO team_subscriptions(subscription,workspace) VALUES('sub_test',?)", [workspace]);
  expect((await start()).status).toBe(200);
  expect(sql.query("SELECT workspace FROM team_challenges").get()).toEqual({ workspace });
  sql.run("INSERT INTO team_passkeys VALUES('sample',?,X'01',0)", [workspace]);
  expect((await start()).status).toBe(400);
  sql.close();
});
test("sessions require the right origin, expire and are revoked on logout", async () => {
  const { db, sql } = fixture();
  const token = "b".repeat(64);
  const cookie = "__Host-ringops=" + token;
  sql.run("INSERT INTO team_sessions VALUES(?,?,?)", [await digest(token), "team", Date.now() + 60000]);
  expect(await account(request("session", {}, cookie, "https://other.example"), db)).toBeNull();
  expect(await account(request("session", {}, cookie), db)).toBe("team");
  sql.run("UPDATE team_sessions SET expires=0");
  expect(await account(request("session", {}, cookie), db)).toBeNull();
  sql.run("UPDATE team_sessions SET expires=?", [Date.now() + 60000]);
  const res = await authenticate(request("logout", {}, cookie), db);
  expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
  expect(await account(request("session", {}, cookie), db)).toBeNull();
  expect((await authenticate(request("backup", {}, cookie), db)).status).toBe(401);
  sql.close();
});

test("passkey challenges use the matching site and relay", async () => {
  const { db, sql } = fixture();
  for (const host of ["ringops.link", "captern.app"]) {
    const req = new Request("https://api." + host + "/team/auth", {
      method: "POST",
      headers: { origin: "https://" + host, "content-type": "application/json" },
      body: JSON.stringify({ action: "login" }),
    });
    const { options } = await (await authenticate(req, db)).json() as any;
    expect(options.rpId).toBe(host);
  }
  expect((await authenticate(request("login", {}, "", "https://ringops.link"), db)).status).toBe(403);
  sql.close();
});
