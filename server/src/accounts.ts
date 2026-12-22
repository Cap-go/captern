import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
} from "@simplewebauthn/server";
import { digest } from "./billing";
import { beginEmail, consumeEmail, normalizeEmail } from "./email";

export const site = "https://captern.app";
export const legacySite = "https://ringops.link";

// Passkeys and cookies are scoped to their original site. Keep each origin on its own relay.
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
export function customerEmail(db: D1Database, workspace: string) {
  return db.prepare("SELECT email FROM team_emails WHERE workspace=?").bind(workspace).first<string>("email");
}
export async function enrolled(db: D1Database, workspace: string) {
  return !!(await db
    .prepare(
      "SELECT 1 FROM team_passkeys WHERE workspace=? UNION ALL SELECT 1 FROM team_emails WHERE workspace=?",
    )
    .bind(workspace, workspace)
    .first());
}
async function startSession(req: Request, db: D1Database, workspace: string, email: string | null) {
  const token = random();
  const old = await sessionHash(req);
  await db.batch([
    db.prepare("DELETE FROM team_sessions WHERE hash=?").bind(old),
    db
      .prepare("INSERT INTO team_sessions VALUES(?,?,?)")
      .bind(await digest(token), workspace, Date.now() + lifetime * 1000),
  ]);
  return Response.json(
    { signedIn: true, email, linkWorkspace: email ? undefined : workspace },
    { headers: { "Set-Cookie": cookie(token) } },
  );
}

export async function authenticate(req: Request, db: D1Database, mailer?: SendEmail) {
  const rpID = relyingParty(req);
  if (!rpID || !req.headers.get("content-type")?.startsWith("application/json"))
    return fail("Use the Captern sign-in page.", 403);
  const input = await req.json<Record<string, unknown>>().catch(() => null);
  if (!input) return fail("Missing sign-in data");
  const { action } = input;
  if (action === "session") {
    const workspace = await account(req, db);
    const email = workspace ? await customerEmail(db, workspace) : null;
    return Response.json({
      signedIn: !!workspace,
      email,
      linkWorkspace: workspace && !email ? workspace : undefined,
    });
  }
  if (action === "logout") {
    const hash = await sessionHash(req);
    if (hash) await db.prepare("DELETE FROM team_sessions WHERE hash=?").bind(hash).run();
    return Response.json({}, { headers: { "Set-Cookie": cookie("") } });
  }
  if (action === "email-start") {
    const email = normalizeEmail(input.email);
    if (!email) return fail("Enter a valid email address.");
    let workspace = await account(req, db);
    // The form must still refer to the same signed-in workspace, even if a
    // different tab signed out or switched accounts before a send or resend.
    if (input.linkWorkspace !== undefined && (!workspace || input.linkWorkspace !== workspace))
      return fail("Your original session changed. Reload and sign in to that workspace again.", 401);
    const session = workspace ? await sessionHash(req) : null;
    if (
      workspace &&
      (input.linkWorkspace !== workspace ||
        input.legacy !== undefined ||
        (await customerEmail(db, workspace)))
    )
      return fail("Sign out before using another account.", 409);
    if (input.legacy !== undefined) {
      if (typeof input.legacy !== "string" || !/^admin_[a-f0-9]{64}$/.test(input.legacy))
        return fail("Enter the original admin key.");
      workspace = await digest(input.legacy);
      if (
        !(await db.prepare("SELECT 1 FROM team_subscriptions WHERE workspace=?").bind(workspace).first()) ||
        (await enrolled(db, workspace))
      )
        return fail("No unlinked subscription for this key.");
    }
    return beginEmail(
      db,
      mailer,
      email,
      rpID,
      req.headers.get("CF-Connecting-IP") || "unknown",
      workspace,
      session,
    );
  }
  if (action === "email-verify") {
    const pending = await consumeEmail(db, rpID, input.id, input.code);
    if (pending instanceof Response) return pending;
    const { email, workspace, session_hash } = pending;
    if (session_hash && (session_hash !== (await sessionHash(req)) || workspace !== (await account(req, db))))
      return fail("Sign in to your original account again before linking this email.", 401);
    if (workspace && !session_hash && (await enrolled(db, workspace)))
      return fail("This admin key is already linked. Sign in with email.", 409);
    // Unique constraints on both columns prevent a recovery flow from changing
    // an existing identity or silently merging two independent workspaces.
    await db
      .prepare("INSERT OR IGNORE INTO team_emails (workspace,email,verified_at) VALUES(?,?,?)")
      .bind(workspace ?? random(), email, Date.now())
      .run();
    const owner = await db
      .prepare("SELECT workspace FROM team_emails WHERE email=?")
      .bind(email)
      .first<string>("workspace");
    if (!owner || (workspace && owner !== workspace))
      return fail(
        "That email or workspace is already linked. Use the original email or contact support.",
        409,
      );
    return startSession(req, db, owner, email);
  }

  // Existing credentials can recover a workspace. Never create a new account via WebAuthn.
  if (action === "login") {
    const id = random();
    const options = await generateAuthenticationOptions({ rpID, userVerification: "required" });
    await db.batch([
      db.prepare("DELETE FROM team_challenges WHERE expires<=?").bind(Date.now()),
      db
        .prepare("INSERT INTO team_challenges VALUES(?,?,?,?,?)")
        .bind(id, options.challenge, action, null, Date.now() + 180000),
    ]);
    return Response.json({ id, options });
  }
  if (action === "register" || action === "backup") return fail("Reload this page to sign in with email.");
  if (action !== "verify" || typeof input.id !== "string" || !input.response) return fail("Invalid request");
  const pending = await db
    .prepare("DELETE FROM team_challenges WHERE id=? AND expires>? AND action='login' RETURNING challenge")
    .bind(input.id, Date.now())
    .first<{ challenge: string }>();
  if (!pending) return fail("Sign-in expired. Try again.", 401);
  const response = input.response as AuthenticationResponseJSON;
  if (typeof response.id !== "string") return fail("Invalid passkey", 401);
  const saved = await db
    .prepare("SELECT * FROM team_passkeys WHERE credential=?")
    .bind(response.id)
    .first<{ workspace: string; public_key: number[]; counter: number }>();
  if (!saved) return fail("Passkey unavailable.", 401);
  const check = await verifyAuthenticationResponse({
    expectedChallenge: pending.challenge,
    expectedOrigin: "https://" + rpID,
    expectedRPID: rpID,
    requireUserVerification: true,
    response,
    credential: {
      id: response.id,
      publicKey: new Uint8Array(saved.public_key),
      counter: saved.counter,
    },
  }).catch(() => null);
  if (!check?.verified) return fail("Unable to verify passkey.", 401);
  await db
    .prepare("UPDATE team_passkeys SET counter=max(counter,?) WHERE credential=?")
    .bind(check.authenticationInfo.newCounter, response.id)
    .run();
  return startSession(req, db, saved.workspace, await customerEmail(db, saved.workspace));
}
