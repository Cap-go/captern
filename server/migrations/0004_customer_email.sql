-- Only a verified address gets a durable workspace mapping.
CREATE TABLE team_emails (
  workspace TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL UNIQUE,
  verified_at INTEGER NOT NULL
);

CREATE TABLE team_email_challenges (
  id_hash TEXT PRIMARY KEY NOT NULL,
  code_hash TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  site TEXT NOT NULL,
  workspace TEXT,
  session_hash TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires INTEGER NOT NULL
);
CREATE INDEX email_challenge_expiry ON team_email_challenges(expires);

-- Separate counters survive both verification and resends.
CREATE TABLE team_email_sends (
  destination TEXT NOT NULL,
  source TEXT NOT NULL,
  pending_id TEXT,
  sent INTEGER NOT NULL
);
CREATE INDEX email_send_destination ON team_email_sends(destination, sent);
CREATE INDEX email_send_source ON team_email_sends(source, sent);
CREATE INDEX email_send_expiry ON team_email_sends(sent);
