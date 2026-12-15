-- RingOps D1 / SQLite Schema

CREATE TABLE IF NOT EXISTS devices (
  device_key TEXT PRIMARY KEY,
  device_token TEXT NOT NULL,
  device_type TEXT NOT NULL CHECK (device_type IN ('ios', 'android')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS incidents (
  incident_id TEXT PRIMARY KEY,
  device_key TEXT,
  status TEXT NOT NULL,
  acked_by TEXT,
  ack_url TEXT,
  note TEXT,
  created_at INTEGER NOT NULL,
  acked_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status);
