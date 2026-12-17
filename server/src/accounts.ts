import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { digest } from "./billing";

export const site = "https://captern.app";
export const legacySite = "https://ringops.link";

// Passkeys are scoped to their original site. Keep each origin on its own relay.
function relyingParty(req: Request) {
  const origin = req.headers.get("origin");
  if (origin !== site && origin !== legacySite) return null;
  const rpID = new URL(origin).hostname;
  return new URL(req.url).origin === "https://api." + rpID ? rpID : null;
}
const lifetime = 14 * 86400;
const random = () => (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", "");
const cookie = (value: string) =>
  `__Host-ringops=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${value ? lifetime : 0}`;
const fail = (message: string, status = 400) => Response.json({ message }, { status });
const sessionHash = (req: Request) => {
  const match = req.headers.get("cookie")?.match(/(?:^|; *)__Host-ringops=([a-f0-9]{64})(?:;|$)/);
  return match ? digest(match[1]) : null;
};
export async function account(req: Request, db: D1Database) {
  if (!relyingParty(req)) return null;
  const hash = await sessionHash(req);
  if (!hash) return null;
  return db
    .prepare("SELECT workspace FROM team_sessions WHERE hash=? AND expires>?")
    .bind(hash, Date.now())
    .first<string>("workspace");
}
export async function enrolled(db: D1Database, workspace: string) {
  return !!(await db.prepare("SELECT 1 FROM team_passkeys WHERE workspace=?").bind(workspace).first());
}

export async function authenticate(req: Request, db: D1Database) {
  const rpID = relyingParty(req);
  if (!rpID || !req.headers.get("content-type")?.startsWith("application/json"))
    return fail("Use the Captern sign-in page.", 403);
  const input = await req.json<Record<string, unknown>>().catch(() => null);
  if (!input) return fail("Missing sign-in data");
  const { action } = input;
  if (action === "session") return Response.json({ signedIn: !!(await account(req, db)) });
  if (action === "logout") {
    const hash = await sessionHash(req);
    if (hash) await db.prepare("DELETE FROM team_sessions WHERE hash=?").bind(hash).run();
    return Response.json({}, { headers: { "Set-Cookie": cookie("") } });
  }
  if (action === "login" || action === "register" || action === "backup") {
    const id = random();
    let workspace: string | null = null;
    if (action === "backup") {
      workspace = await account(req, db);
      if (!workspace) return fail("Sign in again.", 401);
    } else if (action === "register") {
      workspace = random();
      if (input.legacy) {
        if (typeof input.legacy !== "string" || !/^admin_[a-f0-9]{64}$/.test(input.legacy))
          return fail("Enter the original admin key.");
        workspace = await digest(input.legacy);
        if (
          !(await db.prepare("SELECT 1 FROM team_subscriptions WHERE workspace=?").bind(workspace).first()) ||
          (await enrolled(db, workspace))
        )
          return fail("No unlinked subscription for this key.");
      }
    }
    const options = workspace
      ? await generateRegistrationOptions({
          rpID,
          rpName: "Captern",
          userName: "Captern Team " + workspace.slice(0, 8),
          userID: new Uint8Array(new TextEncoder().encode(workspace)),
          attestationType: "none",
          authenticatorSelection: { residentKey: "required", userVerification: "required" },
          excludeCredentials: (
            await db
              .prepare("SELECT credential FROM team_passkeys WHERE workspace=?")
              .bind(workspace)
              .all<{ credential: string }>()
          ).results.map((r) => ({ id: r.credential })),
        })
      : await generateAuthenticationOptions({ rpID, userVerification: "required" });
    await db.batch([
      db.prepare("DELETE FROM team_challenges WHERE expires<=?").bind(Date.now()),
      db.prepare("DELETE FROM team_sessions WHERE expires<=?").bind(Date.now()),
      db
        .prepare("INSERT INTO team_challenges VALUES(?,?,?,?,?)")
        .bind(id, options.challenge, action, workspace, Date.now() + 180000),
    ]);
    return Response.json({ id, options });
  }
  if (action !== "verify" || typeof input.id !== "string" || !input.response) return fail("Invalid request");
  const pending = await db
    .prepare("DELETE FROM team_challenges WHERE id=? AND expires>? RETURNING *")
    .bind(input.id, Date.now())
    .first<{ workspace: string | null; action: string; challenge: string }>();
  if (!pending) return fail("Sign-in expired. Try again.", 401);
  const expected = {
    expectedChallenge: pending.challenge,
    expectedOrigin: "https://" + rpID,
    expectedRPID: rpID,
    requireUserVerification: true,
  };
  let workspace = pending.workspace;
  if (pending.action === "login") {
    const response = input.response as AuthenticationResponseJSON;
    if (typeof response.id !== "string") return fail("Invalid passkey");
    const saved = await db
      .prepare("SELECT * FROM team_passkeys WHERE credential=?")
      .bind(response.id)
      .first<{ workspace: string; public_key: number[]; counter: number }>();
    if (!saved) return fail("Passkey unavailable.", 401);
    const check = await verifyAuthenticationResponse({
      ...expected,
      response,
      credential: {
        id: response.id,
        publicKey: new Uint8Array(saved.public_key),
        counter: saved.counter,
      },
    }).catch(() => null);
    if (!check?.verified) return fail("Unable to verify passkey.", 401);
    workspace = saved.workspace;
    await db
      .prepare("UPDATE team_passkeys SET counter=max(counter,?) WHERE credential=?")
      .bind(check.authenticationInfo.newCounter, response.id)
      .run();
  } else {
    if (!workspace || (pending.action === "backup" && workspace !== (await account(req, db))))
      return fail("Sign in again.", 401);
    const check = await verifyRegistrationResponse({
      ...expected,
      response: input.response as RegistrationResponseJSON,
    }).catch(() => null);
    if (!check?.verified) return fail("Unable to register passkey.", 401);
    const { id, publicKey, counter } = check.registrationInfo.credential;
    const insert = await db
      .prepare(
        `INSERT OR IGNORE INTO team_passkeys
      SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM team_passkeys WHERE workspace=?) < ?`,
      )
      .bind(id, workspace, publicKey, counter, workspace, pending.action === "backup" ? 5 : 1)
      .run();
    if (!insert.meta.changes) return fail("Passkey already linked or account limit reached.", 409);
  }
  const token = random();
  await db
    .prepare("INSERT INTO team_sessions VALUES(?,?,?)")
    .bind(await digest(token), workspace, Date.now() + lifetime * 1000)
    .run();
  return Response.json({ signedIn: true }, { headers: { "Set-Cookie": cookie(token) } });
}
