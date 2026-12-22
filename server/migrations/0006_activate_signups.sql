-- Let customers who registered just before the rollout use their passwords
-- immediately. Never claim an existing workspace or mark an address verified.
INSERT OR IGNORE INTO team_emails (workspace, email, verified_at, password_hash)
SELECT lower(hex(randomblob(32))), email, 0, password_hash
FROM team_email_links
WHERE purpose = 'verify' AND workspace IS NULL AND session_hash IS NULL
  AND password_hash IS NOT NULL AND expires > unixepoch() * 1000;

-- Preserve the original confirmation link only for the matching new account.
UPDATE team_email_links AS pending
SET workspace = (SELECT workspace FROM team_emails WHERE email = pending.email),
    password_hash = NULL
WHERE purpose = 'verify' AND workspace IS NULL AND session_hash IS NULL
  AND expires > unixepoch() * 1000
  AND EXISTS (
    SELECT 1 FROM team_emails AS account
    WHERE account.email = pending.email AND account.verified_at = 0
      AND account.password_hash = pending.password_hash
  );
