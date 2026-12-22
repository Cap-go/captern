const error = (message: string, status = 400) => Response.json({ message }, { status });

// An early workspace may have a passkey or a subscription but no email yet.
// A checkout that hasn't been matched to a workspace isn't an account.
const workspaces = `
  SELECT workspace FROM team_emails
  UNION SELECT workspace FROM team_passkeys
  UNION SELECT workspace FROM team_subscriptions WHERE workspace IS NOT NULL`;

async function listAccounts(db: D1Database, actor: string, input: Record<string, unknown>) {
  const { search = "", offset = 0 } = input;
  if (
    typeof search !== "string" ||
    search.length > 254 ||
    typeof offset !== "number" ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  )
    return error("Invalid search or page.");

  const query = search.trim().toLowerCase();
  const matches = `FROM (${workspaces}) w LEFT JOIN team_emails e USING(workspace)
    WHERE instr(lower(e.email),?1)>0 OR instr(w.workspace,?1)>0`;
  const [count, page] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT count(*) AS total ${matches}`).bind(query),
    db
      .prepare(
        `WITH page AS (
      SELECT w.workspace,e.email,e.verified_at ${matches}
      ORDER BY e.email IS NULL,e.email,w.workspace LIMIT 25 OFFSET ?2
    )
    SELECT p.workspace,p.email,p.verified_at>0 AS verified, a.workspace IS NOT NULL AS admin,
      g.kind AS grantKind,g.trial_until AS trialUntil,
      coalesce((SELECT max(paid_through) FROM team_subscriptions WHERE workspace=p.workspace AND ended=0),0) AS paidUntil,
      (SELECT count(*) FROM team_sessions WHERE workspace=p.workspace AND expires>?3) AS sessions
    FROM page p LEFT JOIN team_admins a USING(workspace) LEFT JOIN team_access_grants g USING(workspace)
    ORDER BY p.email IS NULL,p.email,p.workspace`,
      )
      .bind(query, offset, Date.now()),
  ]);
  const accounts = page.results.map(
    ({ workspace, email, verified, admin, paidUntil, grantKind, trialUntil, sessions }) => ({
      workspace,
      email,
      verified: !!verified,
      admin: !!admin,
      self: workspace === actor,
      paidUntil,
      grant: grantKind,
      trialUntil,
      sessions,
    }),
  );
  return Response.json({ accounts, total: count.results[0].total });
}

async function changeAccess(db: D1Database, actor: string, target: string, input: Record<string, unknown>) {
  const { operation, trialUntil } = input;
  if (operation !== "trial" && operation !== "team" && operation !== "revoke" && operation !== "signout")
    return error("Unknown admin operation.");
  const now = Date.now();
  if (
    operation === "trial" &&
    (typeof trialUntil !== "number" ||
      !Number.isSafeInteger(trialUntil) ||
      trialUntil <= now ||
      trialUntil > Date.UTC(9999, 11, 31, 23, 59, 59, 999))
  )
    return error("Choose a valid date and time in the future.");

  // Only an authorized event in this transaction can change a grant or end
  // sessions. Check both roles again at the time of the write.
  const id = crypto.randomUUID();
  const event = db
    .prepare(
      `INSERT INTO team_admin_events(id,actor,target,action,at,trial_until)
      SELECT ?1,?2,?3,?4,?5,?6
      WHERE EXISTS (SELECT 1 FROM team_admins WHERE workspace=?2)
        AND NOT EXISTS (SELECT 1 FROM team_admins WHERE workspace=?3)
        AND EXISTS (SELECT 1 FROM (${workspaces}) WHERE workspace=?3)`,
    )
    .bind(id, actor, target, operation, now, operation === "trial" ? trialUntil : null);
  const targetOfEvent = "(SELECT target FROM team_admin_events WHERE id=?)";
  let change: D1PreparedStatement;
  if (operation === "signout") {
    change = db.prepare(`DELETE FROM team_sessions WHERE workspace=${targetOfEvent}`);
  } else if (operation === "revoke") {
    change = db.prepare(`DELETE FROM team_access_grants WHERE workspace=${targetOfEvent}`);
  } else {
    change = db.prepare(`INSERT INTO team_access_grants(workspace,kind,trial_until)
      SELECT target,action,trial_until FROM team_admin_events WHERE id=?
      ON CONFLICT(workspace) DO UPDATE SET kind=excluded.kind,trial_until=excluded.trial_until`);
  }
  const [logged] = await db.batch([event, change.bind(id)]);
  if (!logged.meta.changes) return error("This account is protected or no longer available.", 409);
  return Response.json({ ok: true });
}

// The caller supplies the workspace from the authenticated session only.
export async function manageAccounts(db: D1Database, workspace: string, input: Record<string, unknown>) {
  if (!(await db.prepare("SELECT 1 FROM team_admins WHERE workspace=?").bind(workspace).first()))
    return error("Administrator access required.", 403);
  const { action, target } = input;
  if (action === "admin-list") return listAccounts(db, workspace, input);
  if (typeof target !== "string" || !/^[a-f0-9]{64}$/.test(target)) return error("Invalid account.");
  if (action === "admin-update") return changeAccess(db, workspace, target, input);
  if (action === "admin-history") {
    const { results } = await db
      .prepare(
        `SELECT ev.action,
        CASE WHEN ev.actor='system' THEN 'System' ELSE coalesce(e.email,'Former administrator') END AS actor,
        ev.at,ev.trial_until AS trialUntil
      FROM team_admin_events ev LEFT JOIN team_emails e ON e.workspace=ev.actor
      WHERE ev.target=? ORDER BY ev.at DESC,ev.rowid DESC LIMIT 20`,
      )
      .bind(target)
      .all();
    return Response.json({ events: results });
  }
  return error("Unknown admin action.");
}
