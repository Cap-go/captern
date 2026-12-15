import type { DeliveryReceiptRecord, DeviceRecord, IncidentRecord, StoreAdapter } from "../types";
import { MemoryStore, mergeReceipts } from "./memory";

/**
 * Cloudflare Worker storage adapter preferring D1 when bound, falling back to KV,
 * and finally an ephemeral in-memory store for local/unconfigured dry runs.
 */
export class CloudflareStore implements StoreAdapter {
  private fallback = new MemoryStore();

  constructor(
    private readonly db?: D1Database,
    private readonly kv?: KVNamespace,
  ) {}

  async upsertDevice(device: DeviceRecord): Promise<DeviceRecord> {
    if (this.db) {
      const existing = await this.getDevice(device.device_key);
      const createdAt = existing?.created_at ?? device.created_at;
      await this.db
        .prepare(
          `INSERT INTO devices (device_key, device_token, device_type, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5)
           ON CONFLICT(device_key) DO UPDATE SET
             device_token = excluded.device_token,
             device_type = excluded.device_type,
             updated_at = excluded.updated_at`,
        )
        .bind(
          device.device_key,
          device.device_token,
          device.device_type,
          createdAt,
          device.updated_at,
        )
        .run();
      return { ...device, created_at: createdAt };
    }
    if (this.kv) {
      const existing = await this.getDevice(device.device_key);
      const saved = { ...device, created_at: existing?.created_at ?? device.created_at };
      await this.kv.put(`device:${device.device_key}`, JSON.stringify(saved));
      return saved;
    }
    return this.fallback.upsertDevice(device);
  }

  async getDevice(deviceKey: string): Promise<DeviceRecord | null> {
    if (this.db) {
      const res = await this.db
        .prepare(
          `SELECT device_key, device_token, device_type, created_at, updated_at
           FROM devices WHERE device_key = ?1`,
        )
        .bind(deviceKey)
        .first<DeviceRecord>();
      return res ?? null;
    }
    if (this.kv) {
      const raw = await this.kv.get(`device:${deviceKey}`);
      return raw ? (JSON.parse(raw) as DeviceRecord) : null;
    }
    return this.fallback.getDevice(deviceKey);
  }

  async countDevices(): Promise<number> {
    if (this.db) {
      const res = await this.db
        .prepare(`SELECT COUNT(*) as cnt FROM devices`)
        .first<{ cnt: number }>();
      return res?.cnt ?? 0;
    }
    if (this.kv) {
      const listed = await this.kv.list({ prefix: "device:" });
      return listed.keys.length;
    }
    return this.fallback.countDevices();
  }

  async recordIncident(incident: IncidentRecord): Promise<void> {
    if (this.db) {
      await this.db
        .prepare(
          `INSERT OR IGNORE INTO incidents
           (incident_id, device_key, status, acked_by, ack_url, note, created_at, acked_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
        )
        .bind(
          incident.incident_id,
          incident.device_key,
          incident.status,
          incident.acked_by,
          incident.ack_url,
          incident.note,
          incident.created_at,
          incident.acked_at,
        )
        .run();
      return;
    }
    if (this.kv) {
      const key = `incident:${incident.incident_id}`;
      const existing = await this.kv.get(key);
      if (!existing) {
        await this.kv.put(key, JSON.stringify(incident), { expirationTtl: 60 * 60 * 24 * 30 });
      }
      return;
    }
    return this.fallback.recordIncident(incident);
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

    if (this.db) {
      await this.db
        .prepare(
          `INSERT INTO incidents
           (incident_id, device_key, status, acked_by, ack_url, note, created_at, acked_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
           ON CONFLICT(incident_id) DO UPDATE SET
             status = 'acknowledged',
             acked_by = COALESCE(excluded.acked_by, incidents.acked_by),
             note = COALESCE(excluded.note, incidents.note),
             acked_at = excluded.acked_at`,
        )
        .bind(
          updated.incident_id,
          updated.device_key,
          updated.status,
          updated.acked_by,
          updated.ack_url,
          updated.note,
          updated.created_at,
          updated.acked_at,
        )
        .run();
      return updated;
    }
    if (this.kv) {
      await this.kv.put(`incident:${incidentId}`, JSON.stringify(updated), {
        expirationTtl: 60 * 60 * 24 * 30,
      });
      return updated;
    }
    return this.fallback.ackIncident(incidentId, details);
  }

  async getIncident(incidentId: string): Promise<IncidentRecord | null> {
    if (this.db) {
      const res = await this.db
        .prepare(
          `SELECT incident_id, device_key, status, acked_by, ack_url, note, created_at, acked_at
           FROM incidents WHERE incident_id = ?1`,
        )
        .bind(incidentId)
        .first<IncidentRecord>();
      return res ?? null;
    }
    if (this.kv) {
      const raw = await this.kv.get(`incident:${incidentId}`);
      return raw ? (JSON.parse(raw) as IncidentRecord) : null;
    }
    return this.fallback.getIncident(incidentId);
  }

  // Receipts are short-lived diagnostics, so they live in KV with a TTL rather than D1.
  async saveReceipt(receipt: DeliveryReceiptRecord): Promise<void> {
    if (this.kv) {
      const merged = mergeReceipts(await this.getReceipts(receipt.incident_id), receipt);
      await this.kv.put(`receipt:${receipt.incident_id}`, JSON.stringify(merged), {
        expirationTtl: 60 * 60 * 24 * 7,
      });
      return;
    }
    return this.fallback.saveReceipt(receipt);
  }

  async getReceipts(incidentId: string): Promise<DeliveryReceiptRecord[]> {
    if (this.kv) {
      const raw = await this.kv.get(`receipt:${incidentId}`);
      return raw ? (JSON.parse(raw) as DeliveryReceiptRecord[]) : [];
    }
    return this.fallback.getReceipts(incidentId);
  }
}
