import { digest } from "./billing";
import { hashPassword } from "./passwords";

const minute = 60_000;
const hour = 60 * minute;

export function normalizeEmail(input: unknown) {
  if (typeof input !== "string" || input.length > 320) return null;
  const email = input.trim().toLowerCase();
  const [user, domain, ...extra] = email.split("@");
  if (!user || !domain || extra.length || user.length > 64 || email.length > 254) return null;
  if (
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(user) ||
    user.startsWith(".") ||
    user.endsWith(".") ||
    user.includes("..")
  )
    return null;
  const labels = domain.split(".");
  if (labels.length < 2 || !labels.every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)))
    return null;
  return email;
}

type LinkRequest =
  | { purpose: "link"; password: string; workspace: string; session: string | null }
  | { purpose: "verify"; workspace: string }
  | { purpose: "reset" };

async function sendLink(
  mailer: SendEmail,
  email: string,
  site: string,
  purpose: "verify" | "reset",
  token: string,
) {
  // Put the secret in the fragment so it stays out of HTTP request URLs.
  const link = `https://${site}/login${site === "ringops.link" ? "?legacy=1" : ""}#${purpose}=${token}`;
  const verify = purpose === "verify";
  const label = verify ? "Confirm email" : "Reset password";
  const intro = verify
    ? "Confirm the email address on your Captern account. Only confirm if you chose the password for this account."
    : "Use this link to choose a new password for your Captern account.";
  const note = "This link expires in one hour. If you didn’t request it, ignore this email.";
  await mailer.send({
    from: { name: "Captern", email: "captern@capgo.app" },
    replyTo: "support@capgo.app",
    to: email,
    subject: verify ? "Confirm your Captern email address" : "Reset your Captern password",
    text: `${intro}\n\n${link}\n\n${note}`,
    html: `<div style="font:16px/1.5 system-ui,sans-serif;color:#14203c;max-width:460px;margin:32px auto">
      <strong style="font-size:20px">Captern</strong>
      <p>${intro}</p>
      <a style="display:inline-block;background:#14203c;padding:12px 20px;border-radius:8px;color:white;text-decoration:none" href="${link}">${label}</a>
      <p style="font-size:14px;color:#526078">${note}</p>
    </div>`,
  });
}

export async function requestLink(
  db: D1Database,
  mailer: SendEmail | undefined,
  email: string,
  site: string,
  ip: string,
  request: LinkRequest,
) {
  const unavailable = () =>
    Response.json(
      { message: "We couldn’t send the email. Try again in a minute or contact support." },
      { status: 503 },
    );
  if (!mailer) return unavailable();
  const owner = await db
    .prepare("SELECT workspace FROM team_emails WHERE email=?")
    .bind(email)
    .first<string>("workspace");
  const sent = () => Response.json({ sent: true });
  if (request.purpose === "verify" && owner !== request.workspace) return invalidLink();
  if (request.purpose === "link" && owner)
    return Response.json(
      { message: "This email already has an account. Sign in or reset your password." },
      { status: 409 },
    );
  const now = Date.now();
  const destination = await digest(email);
  const source = await digest(ip);
  const token = (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", "");
  const hash = await digest(token);
  const reservation = await db
    .prepare(
      `
    INSERT INTO team_email_sends (destination,source,sent,pending_id)
    SELECT ?1,?2,?3,?6
    WHERE NOT EXISTS (SELECT 1 FROM team_email_sends WHERE destination=?1 AND sent>?4 AND pending_id IS NOT NULL)
      AND (SELECT COUNT(*) FROM team_email_sends WHERE destination=?1 AND sent>?5)<6
      AND (SELECT COUNT(*) FROM team_email_sends WHERE source=?2 AND sent>?5)<30
  `,
    )
    .bind(destination, source, now, now - minute, now - hour, hash)
    .run();
  if (!reservation.meta.changes)
    return Response.json({ message: "Please wait before requesting another email." }, { status: 429 });

  await db.batch([
    db.prepare("DELETE FROM team_email_sends WHERE sent<=?").bind(now - hour),
    db.prepare("DELETE FROM team_email_links WHERE expires<=?").bind(now),
    db.prepare("DELETE FROM team_email_challenges WHERE expires<=?").bind(now),
  ]);
  if (request.purpose === "reset" && !owner) return sent();
  const linking = request.purpose === "link" ? request : null;
  const purpose = request.purpose === "reset" ? "reset" : "verify";
  await db
    .prepare(
      `INSERT OR REPLACE INTO team_email_links
      (token_hash,purpose,email,site,workspace,session_hash,password_hash,expires)
      VALUES (?,?,?,?,?,?,?,?)`,
    )
    .bind(
      hash,
      purpose,
      email,
      site,
      request.purpose === "reset" ? owner : request.workspace,
      linking?.session ?? null,
      linking ? await hashPassword(linking.password) : null,
      now + hour,
    )
    .run();
  try {
    await sendLink(mailer, email, site, purpose, token);
  } catch {
    await db.prepare("DELETE FROM team_email_links WHERE token_hash=?").bind(hash).run();
    return unavailable();
  }
  return sent();
}

const invalidLink = () =>
  Response.json({ message: "This link is invalid or expired. Request a new one." }, { status: 400 });

// Confirmation changes only the address status on a normal account. Older
// workspace transfers also require their original proof of ownership.
export async function confirmEmail(db: D1Database, site: string, token: unknown, session: string | null) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return invalidLink();
  const hash = await digest(token);
  const now = Date.now();
  const [verified, linked, , consumed, , current] = await db.batch<{ email: string }>([
    db
      .prepare(
        `UPDATE team_emails AS e SET verified_at=?1
      WHERE verified_at=0 AND (workspace,email) IN (
        SELECT workspace,email FROM team_email_links WHERE token_hash=?2 AND site=?3
          AND purpose='verify' AND expires>?1 AND password_hash IS NULL AND session_hash IS NULL
      )`,
      )
      .bind(now, hash, site),
    db
      .prepare(
        `INSERT OR IGNORE INTO team_emails(workspace,email,verified_at,password_hash)
      SELECT l.workspace,l.email,?1,l.password_hash FROM team_email_links l
      WHERE token_hash=?2 AND site=?3 AND purpose='verify' AND expires>?1 AND password_hash IS NOT NULL
        AND ((l.session_hash=?4 AND EXISTS (SELECT 1 FROM team_sessions s
              WHERE s.hash=?4 AND s.workspace=l.workspace AND s.expires>?1))
          OR (l.session_hash IS NULL AND EXISTS (SELECT 1 FROM team_subscriptions WHERE workspace=l.workspace)
              AND NOT EXISTS (SELECT 1 FROM team_passkeys WHERE workspace=l.workspace)))`,
      )
      .bind(now, hash, site, session),
    // End the pre-link passkey session. The user signs in again with their password.
    db
      .prepare(
        `DELETE FROM team_sessions WHERE hash=?1 AND EXISTS (
      SELECT 1 FROM team_email_links l JOIN team_emails e ON e.workspace=l.workspace AND e.email=l.email
      WHERE l.session_hash=?1 AND l.token_hash=?2 AND l.site=?3 AND l.purpose='verify' AND l.expires>?4)`,
      )
      .bind(session, hash, site, now),
    db
      .prepare(
        `DELETE FROM team_email_links WHERE token_hash=? AND site=? AND purpose='verify'
      AND expires>? AND (session_hash IS NULL OR session_hash=?) RETURNING email`,
      )
      .bind(hash, site, now, session),
    db
      .prepare(
        "UPDATE team_email_sends SET pending_id=NULL WHERE pending_id=? AND NOT EXISTS (SELECT 1 FROM team_email_links WHERE token_hash=?)",
      )
      .bind(hash, hash),
    db
      .prepare(
        `SELECT e.email FROM team_sessions s JOIN team_emails e ON e.workspace=s.workspace
      WHERE s.hash=? AND s.expires>?`,
      )
      .bind(session, now),
  ]);
  if (!consumed.results.length) return invalidLink();
  if (!verified.meta.changes && !linked.meta.changes)
    return Response.json(
      {
        message: "That email or workspace is already linked, or the original session expired. Sign in again.",
      },
      { status: 409 },
    );
  const { email } = consumed.results[0];
  return Response.json({ email, signedIn: current.results[0]?.email === email });
}

export async function resetPassword(db: D1Database, site: string, token: unknown, password: string) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return invalidLink();
  const hash = await digest(token);
  const link = await db
    .prepare(
      `SELECT workspace,email FROM team_email_links
    WHERE token_hash=? AND site=? AND purpose='reset' AND expires>?`,
    )
    .bind(hash, site, Date.now())
    .first<{ workspace: string; email: string }>();
  if (!link) return invalidLink();
  const passwordHash = await hashPassword(password);
  const now = Date.now();
  const [updated] = await db.batch([
    db
      .prepare(
        `UPDATE team_emails SET password_hash=? WHERE workspace=? AND email=?
      AND EXISTS(SELECT 1 FROM team_email_links WHERE token_hash=? AND purpose='reset' AND site=? AND expires>?)`,
      )
      .bind(passwordHash, link.workspace, link.email, hash, site, now),
    db
      .prepare(
        `DELETE FROM team_sessions WHERE workspace=? AND EXISTS (
       SELECT 1 FROM team_email_links WHERE token_hash=? AND purpose='reset' AND site=? AND expires>?)`,
      )
      .bind(link.workspace, hash, site, now),
    db
      .prepare(
        "DELETE FROM team_login_attempts WHERE destination=? AND EXISTS (SELECT 1 FROM team_email_links WHERE token_hash=?)",
      )
      .bind(await digest(link.email), hash),
    db.prepare("DELETE FROM team_email_links WHERE token_hash=?").bind(hash),
    db.prepare("UPDATE team_email_sends SET pending_id=NULL WHERE pending_id=?").bind(hash),
  ]);
  return updated.meta.changes ? Response.json({ email: link.email }) : invalidLink();
}
