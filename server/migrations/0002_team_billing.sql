-- Checkout and invoice webhooks can arrive in either order. Only paid periods grant access.
CREATE TABLE team_subscriptions (
  subscription TEXT PRIMARY KEY,
  workspace TEXT,
  paid_through INTEGER NOT NULL DEFAULT 0,
  ended INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX team_access ON team_subscriptions(workspace, ended, paid_through);
