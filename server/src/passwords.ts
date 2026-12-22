import { digest } from "./billing";

const iterations = 100_000;
const encoder = new TextEncoder();
const format = /^pbkdf2:100000:([a-f0-9]{32}):([a-f0-9]{64})$/;
const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

export function validPassword(value: unknown): value is string {
  return typeof value === "string" && value.length >= 12 && value.length <= 128 && !!value.trim();
}

// Match the salted PBKDF2-SHA256 format used by CapRun and CapSim.
async function derive(password: string, salt: Uint8Array) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    256,
  );
  return hex(new Uint8Array(bits));
}

export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2:${iterations}:${hex(salt)}:${await derive(password, salt)}`;
}

async function verify(password: string, stored?: string | null) {
  // Perform the same derivation for unknown accounts and pre-password accounts.
  const parts = stored?.match(format);
  const salt = parts
    ? Uint8Array.from(parts[1].match(/../g)!, (byte) => parseInt(byte, 16))
    : new Uint8Array(16);
  const actual = encoder.encode(await derive(password, salt));
  const expected = encoder.encode(parts?.[2] ?? "0".repeat(64));
  const equal = crypto.subtle.timingSafeEqual(actual, expected);
  return !!parts && equal;
}

export const invalidLogin = () => Response.json({ message: "Incorrect email or password." }, { status: 401 });

export async function passwordAccount(db: D1Database, email: string, password: string, ip: string) {
  const now = Date.now();
  const cutoff = now - 15 * 60_000;
  const destination = await digest(email);
  const source = await digest(ip);
  // Reserve the attempt before doing the expensive work, including simultaneous requests.
  const [, reservation] = await db.batch([
    db.prepare("DELETE FROM team_login_attempts WHERE attempted<=?").bind(cutoff),
    db
      .prepare(
        `INSERT INTO team_login_attempts(destination,source,attempted)
      SELECT ?1,?2,?3 WHERE (SELECT COUNT(*) FROM team_login_attempts WHERE destination=?1)<10
        AND (SELECT COUNT(*) FROM team_login_attempts WHERE source=?2)<60`,
      )
      .bind(destination, source, now),
  ]);
  if (!reservation.meta.changes)
    return Response.json({ message: "Too many sign-in attempts. Try again in 15 minutes." }, { status: 429 });
  const owner = await db
    .prepare("SELECT workspace,password_hash FROM team_emails WHERE email=?")
    .bind(email)
    .first<{ workspace: string; password_hash: string | null }>();
  if (!(await verify(password, owner?.password_hash)) || !owner?.password_hash) return invalidLogin();
  await db
    .prepare("DELETE FROM team_login_attempts WHERE destination=? AND source=?")
    .bind(destination, source)
    .run();
  return { workspace: owner.workspace, passwordHash: owner.password_hash };
}
