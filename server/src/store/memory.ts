import type { DeliveryReceiptRecord, DeviceRecord, IncidentRecord, StoreAdapter } from "../types";

export class MemoryStore implements StoreAdapter {
  private devices = new Map<string, DeviceRecord>();
  private incidents = new Map<string, IncidentRecord>();
  private receipts = new Map<string, DeliveryReceiptRecord[]>();

  async upsertDevice(device: DeviceRecord): Promise<DeviceRecord> {
    const existing = this.devices.get(device.device_key);
    const saved: DeviceRecord = {
      ...device,
      created_at: existing?.created_at ?? device.created_at,
    };
    this.devices.set(device.device_key, saved);
    return saved;
  }

  async getDevice(deviceKey: string): Promise<DeviceRecord | null> {
    return this.devices.get(deviceKey) ?? null;
  }

  async countDevices(): Promise<number> {
    return this.devices.size;
  }

  async recordIncident(incident: IncidentRecord): Promise<void> {
    if (!this.incidents.has(incident.incident_id)) {
      this.incidents.set(incident.incident_id, incident);
    }
  }

  async ackIncident(
    incidentId: string,
    details: { acked_by?: string | null; note?: string | null; acked_at: number },
  ): Promise<IncidentRecord> {
    const existing = this.incidents.get(incidentId);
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
    this.incidents.set(incidentId, updated);
    return updated;
  }

  async getIncident(incidentId: string): Promise<IncidentRecord | null> {
    return this.incidents.get(incidentId) ?? null;
  }

  async saveReceipt(receipt: DeliveryReceiptRecord): Promise<void> {
    this.receipts.set(receipt.incident_id, mergeReceipts(this.receipts.get(receipt.incident_id) ?? [], receipt));
  }

  async getReceipts(incidentId: string): Promise<DeliveryReceiptRecord[]> {
    return this.receipts.get(incidentId) ?? [];
  }
}

/** Keeps one receipt per source (extension, app), newest wins. */
export function mergeReceipts(
  existing: DeliveryReceiptRecord[],
  receipt: DeliveryReceiptRecord,
): DeliveryReceiptRecord[] {
  return [...existing.filter((r) => r.source !== receipt.source), receipt]
    .sort((a, b) => a.received_at - b.received_at)
    .slice(-4);
}
