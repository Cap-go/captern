export type AlertMode = "notification" | "alarm" | "call";

export type AlertLevel = "critical" | "timeSensitive" | "active" | "passive";

export type DeviceType = "ios" | "android";

export interface DeviceRecord {
  device_key: string;
  device_token: string;
  device_type: DeviceType;
  created_at: number;
  updated_at: number;
}

export interface IncidentRecord {
  incident_id: string;
  device_key: string | null;
  status: "open" | "acknowledged";
  acked_by: string | null;
  ack_url: string | null;
  note: string | null;
  created_at: number;
  acked_at: number | null;
}

export interface PushPayloadInput {
  device_key?: string;
  device_keys?: string[] | string;
  title?: string;
  subtitle?: string;
  body?: string;
  level?: string;
  volume?: string | number;
  badge?: string | number;
  call?: string | number | boolean;
  sound?: string;
  icon?: string;
  image?: string;
  group?: string;
  url?: string;
  copy?: string;
  autoCopy?: string | number | boolean;
  action?: string;
  isArchive?: string | number | boolean;
  ttl?: string | number;
  ciphertext?: string;
  iv?: string;
  id?: string;
  delete?: string | number | boolean;
  auto_upgrade?: boolean | string | number;
  upgrade_after?: number | string;
  upgrade_to?: string;
  // Captern on-call extensions
  mode?: string;
  caller?: string;
  repeat?: string | number;
  snooze?: string | number;
  ack_url?: string;
  incident_id?: string;
  tts?: string | number | boolean;
}

export interface NormalizedPush {
  id: string;
  incident_id: string;
  device_keys: string[];
  title: string;
  subtitle?: string;
  body: string;
  mode: AlertMode;
  level: AlertLevel;
  volume: number;
  badge?: number;
  call: boolean;
  sound: string;
  icon?: string;
  image?: string;
  group?: string;
  url?: string;
  copy?: string;
  autoCopy: boolean;
  action?: string;
  isArchive: boolean;
  ttl?: number;
  ciphertext?: string;
  iv?: string;
  delete: boolean;
  caller?: string;
  repeat: number;
  snooze: number;
  ack_url?: string;
  tts?: string;
  timestamp: number;
}

/** What the phone reports after handling an alarm or call page. */
export interface DeliveryReceiptRecord {
  incident_id: string;
  device_key: string;
  source: string;
  mode: string;
  alarm: string;
  alarm_auth_here: string;
  alarm_auth_app: string;
  sound: string;
  interruption: string;
  os: string;
  /** Phone clock, ms: when the handling process got the push. */
  phone_received_at: number | null;
  received_at: number;
}

export interface StoreAdapter {
  upsertDevice(device: DeviceRecord): Promise<DeviceRecord>;
  getDevice(deviceKey: string): Promise<DeviceRecord | null>;
  countDevices(): Promise<number>;
  recordIncident(incident: IncidentRecord): Promise<void>;
  ackIncident(
    incidentId: string,
    details: { acked_by?: string | null; note?: string | null; acked_at: number },
  ): Promise<IncidentRecord>;
  getIncident(incidentId: string): Promise<IncidentRecord | null>;
  saveReceipt(receipt: DeliveryReceiptRecord): Promise<void>;
  getReceipts(incidentId: string): Promise<DeliveryReceiptRecord[]>;
}

export interface PushEnv {
  SERVER_VERSION?: string;
  AUTH_TOKEN?: string;
  ALLOW_ANONYMOUS_REGISTER?: string;
  ACK_WEBHOOK_URL?: string;
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  APNS_BUNDLE_ID?: string;
  APNS_USE_SANDBOX?: string;
  APNS_P8_KEY?: string;
  FCM_SERVICE_ACCOUNT_JSON?: string;
  FCM_PROJECT_ID?: string;
  FCM_CLIENT_EMAIL?: string;
  FCM_PRIVATE_KEY?: string;
  RINGOPS_KV?: KVNamespace;
  RINGOPS_DB?: D1Database;
}

export interface DeliveryResult {
  upgrade_scheduled?: boolean;
  device_key: string;
  channel: "apns" | "fcm" | "sse" | "none";
  ok: boolean;
  status?: number;
  error?: string;
}
