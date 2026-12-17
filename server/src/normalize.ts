import type { AlertLevel, AlertMode, NormalizedPush, PushPayloadInput } from "./types";

const VALID_MODES = new Set<AlertMode>(["notification", "alarm", "call"]);
const VALID_LEVELS = new Set<AlertLevel>(["critical", "timeSensitive", "active", "passive"]);

export function safeDecodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw.replace(/\+/g, " "));
  } catch {
    return raw;
  }
}

export function isTruthyFlag(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value === 1;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    return normalized === "1" || normalized === "true" || normalized === "yes";
  }
  return false;
}

export function inferMode(
  rawMode?: string,
  rawCall?: unknown,
  rawLevel?: string,
): AlertMode {
  if (rawMode) {
    const lower = rawMode.trim().toLowerCase();
    if (VALID_MODES.has(lower as AlertMode)) {
      return lower as AlertMode;
    }
  }
  if (isTruthyFlag(rawCall)) {
    return "call";
  }
  if (rawLevel && rawLevel.trim().toLowerCase() === "critical") {
    return "alarm";
  }
  return "notification";
}

export function normalizeLevel(rawLevel: string | undefined, mode: AlertMode): AlertLevel {
  if (rawLevel) {
    const trimmed = rawLevel.trim();
    if (trimmed === "timesensitive" || trimmed === "time-sensitive") {
      return "timeSensitive";
    }
    if (VALID_LEVELS.has(trimmed as AlertLevel)) {
      return trimmed as AlertLevel;
    }
  }
  if (mode === "alarm" || mode === "call") {
    return "critical";
  }
  return "active";
}

/**
 * Bark encodes volume as "0".."10". Normalize to [0.0, 1.0].
 * Fractional values strictly between 0 and 1 (e.g. 0.75) are preserved directly.
 */
export function normalizeVolume(raw: string | number | undefined): number {
  if (raw === undefined || raw === null || raw === "") return 1.0;
  const parsed = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(parsed)) return 1.0;
  if (parsed <= 0) return 0.0;
  if (parsed > 0 && parsed < 1) return Number(parsed.toFixed(3));
  if (parsed >= 10) return 1.0;
  return Number((parsed / 10).toFixed(3));
}

export function normalizeSound(rawSound: string | undefined, mode: AlertMode): string {
  if (rawSound && rawSound.trim().length > 0) {
    return rawSound.trim().replace(/\.(caf|wav|mp3)$/i, "");
  }
  switch (mode) {
    case "call":
      return "ringtone_classic";
    case "alarm":
      return "siren";
    default:
      return "chime";
  }
}

export function parseDeviceKeys(
  deviceKey?: string,
  deviceKeys?: string[] | string,
): string[] {
  const result = new Set<string>();
  const addToken = (token: string) => {
    for (const part of token.split(",")) {
      const clean = part.trim();
      if (clean.length > 0) {
        result.add(clean);
      }
    }
  };
  if (typeof deviceKey === "string") {
    addToken(deviceKey);
  }
  if (Array.isArray(deviceKeys)) {
    for (const item of deviceKeys) {
      if (typeof item === "string") addToken(item);
    }
  } else if (typeof deviceKeys === "string") {
    addToken(deviceKeys);
  }
  return Array.from(result);
}

/**
 * Parse Bark v1 path forms:
 *  - /:device_key
 *  - /:device_key/:body
 *  - /:device_key/:title/:body
 *  - /:device_key/:title/:subtitle/:body
 */
export function parseV1Path(pathname: string): Partial<PushPayloadInput> | null {
  const segments = pathname
    .split("/")
    .filter((s) => s.length > 0)
    .map(safeDecodeSegment);

  if (segments.length === 0 || segments.length > 4) {
    return null;
  }

  const device_key = segments[0];
  if (!device_key) return null;

  if (segments.length === 1) {
    return { device_key };
  }
  if (segments.length === 2) {
    return { device_key, body: segments[1] };
  }
  if (segments.length === 3) {
    return { device_key, title: segments[1], body: segments[2] };
  }
  return {
    device_key,
    title: segments[1],
    subtitle: segments[2],
    body: segments[3],
  };
}

export function parsePositiveInt(value: unknown, fallback: number): number {
  if (value === undefined || value === null || value === "") return fallback;
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.floor(n);
}

export function normalizePushPayload(input: PushPayloadInput): NormalizedPush {
  const device_keys = parseDeviceKeys(input.device_key, input.device_keys);
  const mode = inferMode(input.mode, input.call, input.level);
  const level = normalizeLevel(input.level, mode);
  const call = mode === "call" || isTruthyFlag(input.call);
  const title =
    input.title && input.title.trim().length > 0
      ? input.title.trim()
      : mode === "call"
        ? "Incoming On-Call Page"
        : mode === "alarm"
          ? "Captern Alarm"
          : "Captern";

  const body =
    input.body !== undefined && input.body !== null && String(input.body).length > 0
      ? String(input.body)
      : input.ciphertext
        ? "Encrypted Alert"
        : "";

  const generatedId = crypto.randomUUID();
  const id = input.id && input.id.trim().length > 0 ? input.id.trim() : generatedId;
  const incident_id =
    input.incident_id && input.incident_id.trim().length > 0
      ? input.incident_id.trim()
      : id;

  const badgeNum =
    input.badge !== undefined && input.badge !== null && input.badge !== ""
      ? Number(input.badge)
      : undefined;

  const ttlNum =
    input.ttl !== undefined && input.ttl !== null && input.ttl !== ""
      ? Number(input.ttl)
      : undefined;

  let tts: string | undefined;
  if (typeof input.tts === "string" && input.tts.trim().length > 0) {
    tts = input.tts.trim();
  } else if (isTruthyFlag(input.tts)) {
    tts = "1";
  }

  const caller =
    input.caller && input.caller.trim().length > 0
      ? input.caller.trim()
      : mode === "call"
        ? title || "On-Call Alert"
        : undefined;

  return {
    id,
    incident_id,
    device_keys,
    title,
    subtitle: input.subtitle?.trim() || undefined,
    body,
    mode,
    level,
    volume: normalizeVolume(input.volume),
    badge: badgeNum !== undefined && Number.isFinite(badgeNum) ? Math.max(0, Math.floor(badgeNum)) : undefined,
    call,
    sound: normalizeSound(input.sound, mode),
    icon: input.icon?.trim() || undefined,
    image: input.image?.trim() || undefined,
    group: input.group?.trim() || undefined,
    url: input.url?.trim() || undefined,
    copy: input.copy,
    autoCopy: isTruthyFlag(input.autoCopy),
    action: input.action?.trim() || undefined,
    isArchive: input.isArchive === undefined ? true : isTruthyFlag(input.isArchive),
    ttl: ttlNum !== undefined && Number.isFinite(ttlNum) && ttlNum > 0 ? Math.floor(ttlNum) : undefined,
    ciphertext: input.ciphertext?.trim() || undefined,
    iv: input.iv?.trim() || undefined,
    delete: isTruthyFlag(input.delete),
    caller,
    repeat: parsePositiveInt(input.repeat, mode === "call" || mode === "alarm" ? 60 : 0),
    snooze: parsePositiveInt(input.snooze, 300),
    ack_url: input.ack_url?.trim() || undefined,
    tts,
    timestamp: Date.now(),
  };
}
