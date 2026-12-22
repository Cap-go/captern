import { digest } from "./billing";

const minute = 60_000;
const hour = 60 * minute;
const invalid = () =>
  Response.json(
    { message: "Invalid or expired code. Check the latest email or request a new code." },
    { status: 401 },
  );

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

function verificationCode() {
  const values = new Uint32Array(1);
  do crypto.getRandomValues(values);
  while (values[0] >= 4_294_000_000);
  return String(values[0] % 1_000_000).padStart(6, "0");
}

async function sendCode(mailer: SendEmail, email: string, code: string) {
  const note =
    "This code expires in 10 minutes. Never share it. If you didn’t request it, you can ignore this email.";
  await mailer.send({
    from: { name: "Captern", email: "captern@capgo.app" },
    replyTo: "support@capgo.app",
    to: email,
    subject: "Your Captern sign-in code",
    text: "Enter this code in Captern to verify your email and sign in.\n\n" + code + "\n\n" + note,
    html: `<div style="font:16px/1.5 system-ui,sans-serif;color:#14203c;max-width:460px;margin:32px auto">
      <strong style="font-size:20px">Captern</strong>
      <p>Enter this code in Captern to verify your email and sign in.</p>
      <div style="background:#eef3ff;padding:18px;border-radius:10px;font:700 32px monospace;letter-spacing:5px;text-align:center">${code}</div>
      <p style="font-size:14px;color:#526078">${note}</p>
    </div>`,
  });
}

// Never persist the browser's challenge ID or the six digits. The browser keeps
// the random ID, so a table of expired challenges cannot be used to recover codes.
export async function beginEmail(
  db: D1Database,
  mailer: SendEmail | undefined,
  email: string,
  site: string,
  ip: string,
  workspace: string | null,
  session: string | null,
) {
  const unavailable = () =>
    Response.json(
      { message: "We couldn’t send your code. Try again in a minute or contact support." },
      { status: 503 },
    );
  if (!mailer) return unavailable();
  const now = Date.now();
  const destination = await digest(email);
  const source = await digest(ip);
  const id = (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", "");
  const hash = await digest(id);
  const code = verificationCode();
  // Reserve delivery in one write so simultaneous requests share the same limits.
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
    return Response.json(
      { message: "Please wait before requesting another code. Check your inbox and spam folder." },
      { status: 429 },
    );

  await db.batch([
    db.prepare("DELETE FROM team_email_sends WHERE sent<=?").bind(now - hour),
    db.prepare("DELETE FROM team_email_challenges WHERE expires<=?").bind(now),
    db.prepare("DELETE FROM team_challenges WHERE expires<=?").bind(now),
    db.prepare("DELETE FROM team_sessions WHERE expires<=?").bind(now),
    db
      .prepare(
        `INSERT OR REPLACE INTO team_email_challenges
       (id_hash,code_hash,email,site,workspace,session_hash,expires) VALUES (?,?,?,?,?,?,?)`,
      )
      .bind(hash, await digest(id + ":" + code), email, site, workspace, session, now + 10 * minute),
  ]);
  try {
    await sendCode(mailer, email, code);
  } catch {
    await db.prepare("DELETE FROM team_email_challenges WHERE id_hash=?").bind(hash).run();
    return unavailable();
  }
  return Response.json({ id });
}

interface Challenge {
  email: string;
  workspace: string | null;
  session_hash: string | null;
}

export async function consumeEmail(db: D1Database, site: string, id: unknown, code: unknown) {
  if (
    typeof id !== "string" ||
    !/^[a-f0-9]{64}$/.test(id) ||
    typeof code !== "string" ||
    !/^\d{6}$/.test(code)
  )
    return invalid();
  const hash = await digest(id);
  // Cap attempts before comparing, then claim the row once even for concurrent submissions.
  const attempt = await db
    .prepare(
      `UPDATE team_email_challenges SET attempts=attempts+1
    WHERE id_hash=? AND site=? AND expires>? AND attempts<5 RETURNING code_hash=? AS valid`,
    )
    .bind(hash, site, Date.now(), await digest(id + ":" + code))
    .first<{ valid: number }>();
  if (!attempt?.valid) return invalid();
  const pending = await db
    .prepare(
      `DELETE FROM team_email_challenges WHERE id_hash=? AND expires>?
    RETURNING email,workspace,session_hash`,
    )
    .bind(hash, Date.now())
    .first<Challenge>();
  if (!pending) return invalid();
  // Allow another sign-in immediately after a successful one, while keeping the hourly totals.
  await db
    .prepare("UPDATE team_email_sends SET pending_id=NULL WHERE destination=? AND pending_id=?")
    .bind(await digest(pending.email), hash)
    .run();
  return pending;
}
