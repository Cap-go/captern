import { UpgradeQueue } from "../upgrade";
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { DeliveryReceiptRecord, DeviceRecord, IncidentRecord, StoreAdapter } from "../types";
import { mergeReceipts } from "./memory";

export class SqliteStore implements StoreAdapter {
  private db: Database;

  upgradeQueue() {
    return new UpgradeQueue((query, ...args) =>
      this.db.query(query).all(...args) as Record<string, unknown>[]);
  }

  constructor(dbPath = "./data/ringops.sqlite") {
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath, { create: true });
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec(`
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
      CREATE TABLE IF NOT EXISTS delivery_receipts (
        incident_id TEXT PRIMARY KEY,
        receipts TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  async upsertDevice(device: DeviceRecord): Promise<DeviceRecord> {
    const existing = await this.getDevice(device.device_key);
    const createdAt = existing?.created_at ?? device.created_at;
    this.db
      .query(
        `INSERT INTO devices (device_key, device_token, device_type, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(device_key) DO UPDATE SET
           device_token = excluded.device_token,
           device_type = excluded.device_type,
           updated_at = excluded.updated_at`,
      )
      .run(
        device.device_key,
        device.device_token,
        device.device_type,
        createdAt,
        device.updated_at,
      );
    return { ...device, created_at: createdAt };
  }

  async getDevice(deviceKey: string): Promise<DeviceRecord | null> {
    const row = this.db
      .query(
        `SELECT device_key, device_token, device_type, created_at, updated_at
         FROM devices WHERE device_key = ?1`,
      )
      .get(deviceKey) as DeviceRecord | null;
    return row ?? null;
  }

  async countDevices(): Promise<number> {
    const row = this.db.query(`SELECT COUNT(*) as cnt FROM devices`).get() as { cnt: number } | null;
    return row?.cnt ?? 0;
  }

  async recordIncident(incident: IncidentRecord): Promise<void> {
    this.db
      .query(
        `INSERT OR IGNORE INTO incidents
         (incident_id, device_key, status, acked_by, ack_url, note, created_at, acked_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
      )
      .run(
        incident.incident_id,
        incident.device_key,
        incident.status,
        incident.acked_by,
        incident.ack_url,
        incident.note,
        incident.created_at,
        incident.acked_at,
      );
  }

  async ackIncident(
    incidentId: string,
    details: { acked_by?: string | null; note?: string | null; acked_at: number },
  ): Promise<IncidentRecord> {
    const existing = await this.getIncident(incidentId);
    const updated: IncidentRecord = {
      incident_id: incidentId,
      device_key: existing?.device_key ?? null,
      status: "acknowledged",
      acked_by: details.acked_by ?? existing?.acked_by ?? null,
      ack_url: existing?.ack_url ?? null,
      note: details.note ?? existing?.note ?? null,
      created_at: existing?.created_at ?? details.acked_at,
      acked_at: details.acked_at,
    };

    this.db
      .query(
        `INSERT INTO incidents
         (incident_id, device_key, status, acked_by, ack_url, note, created_at, acked_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(incident_id) DO UPDATE SET
           status = 'acknowledged',
           acked_by = COALESCE(excluded.acked_by, incidents.acked_by),
           note = COALESCE(excluded.note, incidents.note),
           acked_at = excluded.acked_at`,
      )
      .run(
        updated.incident_id,
        updated.device_key,
        updated.status,
        updated.acked_by,
        updated.ack_url,
        updated.note,
        updated.created_at,
        updated.acked_at,
      );
    return updated;
  }

  async getIncident(incidentId: string): Promise<IncidentRecord | null> {
    const row = this.db
      .query(
        `SELECT incident_id, device_key, status, acked_by, ack_url, note, created_at, acked_at
         FROM incidents WHERE incident_id = ?1`,
      )
      .get(incidentId) as IncidentRecord | null;
    return row ?? null;
  }

  async saveReceipt(receipt: DeliveryReceiptRecord): Promise<void> {
    const merged = mergeReceipts(await this.getReceipts(receipt.incident_id), receipt);
    this.db
      .query(
        `INSERT INTO delivery_receipts (incident_id, receipts, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(incident_id) DO UPDATE SET receipts = excluded.receipts, updated_at = excluded.updated_at`,
      )
      .run(receipt.incident_id, JSON.stringify(merged), receipt.received_at);
  }

  async getReceipts(incidentId: string): Promise<DeliveryReceiptRecord[]> {
    const row = this.db
      .query(`SELECT receipts FROM delivery_receipts WHERE incident_id = ?1`)
      .get(incidentId) as { receipts: string } | null;
    return row ? (JSON.parse(row.receipts) as DeliveryReceiptRecord[]) : [];
  }

  close(): void {
    this.db.close();
  }
}
