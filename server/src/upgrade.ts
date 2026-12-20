import type { NormalizedPush, PushPayloadInput, StoreAdapter } from "./types";
import type { PushExecutor } from "./testrun";

export interface Upgrade {
  due: number;
  expires: number;
  page: PushPayloadInput;
}

export interface Upgrades {
  configure(key: string, enabled: boolean): Promise<void>;
  update(key: string, incident: string, job: Upgrade | null): Promise<boolean>;
}

export function upgradeFlag(value: unknown): boolean | undefined {
  if (value === true || value === 1 || value === "1" || value === "true") return true;
  if (value === false || value === 0 || value === "0" || value === "false") return false;
}

export function planUpgrade(input: PushPayloadInput, push: NormalizedPush): Upgrade | null | string {
  const enabled = input.auto_upgrade === undefined ? true : upgradeFlag(input.auto_upgrade);
  if (enabled === undefined) return "auto_upgrade must be true or false";
  const mode = input.upgrade_to ?? "alarm";
  if (mode !== "alarm" && mode !== "call") return "upgrade_to must be alarm or call";
  const delay = input.upgrade_after ?? 60;
  if (!["string", "number"].includes(typeof delay) || !/^\d+$/.test(String(delay)) || +delay < 1 || +delay > 86400)
    return "upgrade_after must be 1 to 86400 seconds";
  if (!enabled || push.delete || push.mode !== "notification" || push.level === "passive") return null;
  const due = push.timestamp + Number(delay) * 1000;
  // Never replay stale alarms after an outage or extend the original TTL.
  const expires = Math.min(due + 60_000, push.timestamp + (push.ttl ?? Infinity) * 1000);
  if (expires <= due) return null;
  return { due, expires, page: {
    id: push.id, incident_id: push.incident_id, mode, level: "critical",
    title: push.title, subtitle: push.subtitle, body: push.body, group: push.group,
    caller: push.caller, url: push.url, volume: input.volume, repeat: input.repeat,
    snooze: push.snooze, tts: push.tts, ciphertext: push.ciphertext, iv: push.iv,
    isArchive: push.isArchive, auto_upgrade: false,
  } };
}

// The same persistent queue runs in a per-device Durable Object and in Bun SQLite.
type Sql = (query: string, ...args: (string | number)[]) => Record<string, unknown>[];
export class UpgradeQueue {
  constructor(private sql: Sql) {
    sql("CREATE TABLE IF NOT EXISTS upgrade_off (device TEXT PRIMARY KEY)");
    sql("CREATE TABLE IF NOT EXISTS upgrades (device TEXT, incident TEXT, due INTEGER, job TEXT, PRIMARY KEY(device, incident))");
    sql("CREATE INDEX IF NOT EXISTS upgrades_due ON upgrades(due)");
  }

  configure(key: string, enabled: boolean) {
    if (enabled) this.sql("DELETE FROM upgrade_off WHERE device=?", key);
    else {
      this.sql("INSERT OR IGNORE INTO upgrade_off VALUES (?)", key);
      this.sql("DELETE FROM upgrades WHERE device=?", key);
    }
  }

  update(key: string, incident: string, job: Upgrade | null) {
    if (!job) {
      this.sql("DELETE FROM upgrades WHERE device=? AND incident=?", key, incident);
      return false;
    }
    if (this.sql("SELECT 1 FROM upgrade_off WHERE device=?", key).length) return false;
    // Repeated notifications must not keep pushing the deadline back.
    this.sql("INSERT OR IGNORE INTO upgrades VALUES (?,?,?,?)", key, incident, job.due, JSON.stringify(job));
    return true;
  }

  next() {
    return this.sql("SELECT due FROM upgrades ORDER BY due LIMIT 1")[0]?.due as number | undefined;
  }

  async drain(store: StoreAdapter, send: PushExecutor, now = Date.now()) {
    for (const row of this.sql("SELECT * FROM upgrades WHERE due<=? ORDER BY due LIMIT 20", now)) {
      const key = String(row.device), incident = String(row.incident);
      const job: Upgrade = JSON.parse(String(row.job));
      const state = await store.getIncident(incident);
      // Claim after the lookup so cancellation or another worker wins during the await.
      const claimed = this.sql("DELETE FROM upgrades WHERE device=? AND incident=? AND due=? RETURNING due", key, incident, job.due);
      const remaining = job.expires - Math.max(now, Date.now());
      if (!claimed.length || state?.status !== "open" || remaining <= 0) continue;
      const result = await send({ ...job.page, device_key: key, ttl: Math.ceil(remaining / 1000) });
      if (!result.ok) console.error("Automatic upgrade delivery failed");
    }
  }
}
