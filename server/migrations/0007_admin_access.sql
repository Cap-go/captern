-- A site administrator is an explicitly provisioned account. Registering an
-- address, purchasing Team or linking an old workspace never grants this role.
CREATE TABLE team_admins (
  workspace TEXT PRIMARY KEY NOT NULL REFERENCES team_emails(workspace) ON DELETE CASCADE
);

-- Manual access is independent of Stripe and can include legacy workspaces.
CREATE TABLE team_access_grants (
  workspace TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('team', 'trial')),
  trial_until INTEGER,
  CHECK ((kind = 'team' AND trial_until IS NULL) OR
         (kind = 'trial' AND trial_until IS NOT NULL AND trial_until > 0))
);

CREATE TABLE team_admin_events (
  id TEXT PRIMARY KEY NOT NULL,
  actor TEXT NOT NULL,
  target TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('team', 'trial', 'revoke', 'signout')),
  at INTEGER NOT NULL,
  trial_until INTEGER
);
CREATE INDEX team_admin_history ON team_admin_events(target, at);
