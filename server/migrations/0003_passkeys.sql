CREATE TABLE team_passkeys (
  credential TEXT PRIMARY KEY,
  workspace TEXT NOT NULL,
  public_key BLOB NOT NULL,
  counter INTEGER NOT NULL
);
CREATE INDEX passkeys_workspace ON team_passkeys(workspace);
CREATE TABLE team_challenges (
  id TEXT PRIMARY KEY, challenge TEXT NOT NULL,
  action TEXT NOT NULL, workspace TEXT, expires INTEGER NOT NULL
);
CREATE INDEX challenge_expiry ON team_challenges(expires);
CREATE TABLE team_sessions (
  hash TEXT PRIMARY KEY, workspace TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX session_expiry ON team_sessions(expires);
