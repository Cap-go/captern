-- A verified account from before password support keeps its workspace. Its
-- owner can set the first password with the regular password reset flow.
ALTER TABLE team_emails ADD COLUMN password_hash TEXT;

CREATE TABLE team_email_links (
  token_hash TEXT PRIMARY KEY NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify', 'reset')),
  email TEXT NOT NULL,
  site TEXT NOT NULL,
  workspace TEXT,
  session_hash TEXT,
  password_hash TEXT,
  expires INTEGER NOT NULL,
  UNIQUE (email, purpose)
);
CREATE INDEX email_link_expiry ON team_email_links(expires);
CREATE INDEX email_pending_send ON team_email_sends(pending_id) WHERE pending_id IS NOT NULL;

CREATE TABLE team_login_attempts (
  destination TEXT NOT NULL,
  source TEXT NOT NULL,
  attempted INTEGER NOT NULL
);
CREATE INDEX login_destination ON team_login_attempts(destination, attempted);
CREATE INDEX login_source ON team_login_attempts(source, attempted);
CREATE INDEX login_expiry ON team_login_attempts(attempted);
CREATE INDEX session_workspace ON team_sessions(workspace);
