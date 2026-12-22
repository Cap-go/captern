import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
} from "@simplewebauthn/server";
import { digest } from "./billing";
import { confirmEmail, normalizeEmail, requestLink, resetPassword } from "./email";
import { hashPassword, invalidLogin, passwordAccount, validPassword } from "./passwords";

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
export function customer(db: D1Database, workspace: string) {
  return db
    .prepare("SELECT email,verified_at FROM team_emails WHERE workspace=?")
    .bind(workspace)
    .first<{ email: string; verified_at: number }>();
}
async function customerEmail(db: D1Database, workspace: string) {
  return (await customer(db, workspace))?.email ?? null;
}
export async function enrolled(db: D1Database, workspace: string) {
  return !!(await db
    .prepare(
      "SELECT 1 FROM team_passkeys WHERE workspace=? UNION ALL SELECT 1 FROM team_emails WHERE workspace=?",
    )
    .bind(workspace, workspace)
    .first());
}
async function startSession(
  req: Request,
  db: D1Database,
  workspace: string,
  email: string | null,
  passwordHash: string | null = null,
) {
  const token = random();
  const old = await sessionHash(req);
  const now = Date.now();
  // Recheck the password hash inside the write so a concurrent password
  // reset cannot leave behind a new session authenticated by the old one.
  const [, , created] = await db.batch([
    db.prepare("DELETE FROM team_sessions WHERE expires<=?").bind(now),
    db.prepare("DELETE FROM team_sessions WHERE hash=?").bind(old),
    db
      .prepare(
        `INSERT INTO team_sessions(hash,workspace,expires) SELECT ?1,?2,?3
      WHERE ?4 IS NULL OR EXISTS (SELECT 1 FROM team_emails WHERE workspace=?2 AND password_hash=?4)`,
      )
      .bind(await digest(token), workspace, now + lifetime * 1000, passwordHash),
  ]);
  if (!created.meta.changes) return invalidLogin();
  return Response.json(
    { signedIn: true, email, linkWorkspace: email ? undefined : workspace },
    { headers: { "Set-Cookie": cookie(token) } },
  );
}

async function signup(req: Request, db: D1Database, email: string, password: string, ip: string) {
  // Signup has its own budget. No email delivery is involved in creating an account.
  const source = "signup:" + (await digest(ip));
  const now = Date.now();
  const [, reservation] = await db.batch([
    db.prepare("DELETE FROM team_login_attempts WHERE attempted<=?").bind(now - 15 * 60_000),
    db
      .prepare(
        `INSERT INTO team_login_attempts(destination,source,attempted)
      SELECT 'signup',?1,?2 WHERE (SELECT COUNT(*) FROM team_login_attempts WHERE source=?1)<30`,
      )
      .bind(source, now),
  ]);
  if (!reservation.meta.changes) return fail("Too many signup attempts. Try again in 15 minutes.", 429);
  const workspace = random();
  const passwordHash = await hashPassword(password);
  const created = await db
    .prepare(
      `INSERT INTO team_emails(workspace,email,verified_at,password_hash)
     VALUES (?,?,0,?) ON CONFLICT(email) DO NOTHING`,
    )
    .bind(workspace, email, passwordHash)
    .run();
  if (!created.meta.changes)
    return fail("This email already has an account. Sign in or reset your password.", 409);
  return startSession(req, db, workspace, email, passwordHash);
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
  if (action === "email-start" || action === "email-verify")
    return fail("Reload this page to sign in with your password.", 410);
  const ip = req.headers.get("CF-Connecting-IP") || "unknown";
  if (action === "password-login") {
    const email = normalizeEmail(input.email);
    if (!email || !validPassword(input.password)) return invalidLogin();
    const owner = await passwordAccount(db, email, input.password, ip);
    if (owner instanceof Response) return owner;
    return startSession(req, db, owner.workspace, email, owner.passwordHash);
  }
  if (action === "request-verification") {
    const workspace = await account(req, db);
    const owner = workspace && (await customer(db, workspace));
    if (!workspace || !owner) return fail("Sign in to verify your email.", 401);
    if (owner.verified_at > 0) return Response.json({ verified: true });
    return requestLink(db, mailer, owner.email, rpID, ip, { purpose: "verify", workspace });
  }
  if (action === "confirm-email") return confirmEmail(db, rpID, input.token, await sessionHash(req));
  if (action === "forgot-password") {
    const email = normalizeEmail(input.email);
    if (!email) return fail("Enter a valid email address.");
    return requestLink(db, mailer, email, rpID, ip, { purpose: "reset" });
  }
  if (action === "password-signup" || action === "reset-password") {
    if (!validPassword(input.password)) return fail("Use a password with 12 to 128 characters.");
    if (action === "reset-password") return resetPassword(db, rpID, input.token, input.password);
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
    if (!workspace) return signup(req, db, email, input.password, ip);
    // Linking a pre-existing workspace transfers access to a new address.
    return requestLink(db, mailer, email, rpID, ip, {
      purpose: "link",
      password: input.password,
      workspace,
      session,
    });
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
