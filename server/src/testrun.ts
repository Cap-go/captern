import type { AlertMode, PushEnv, PushPayloadInput } from "./types";

/**
 * A "ring test" is a push the relay sends to one device after a short delay,
 * so the person can lock the phone or close the app before it fires. It proves
 * the full path: relay -> APNs/FCM -> notification service -> sound/alarm.
 */
export interface TestRun {
  id: string;
  device_key: string;
  mode: AlertMode;
  status: "scheduled" | "sent" | "failed";
  created_at: number;
  fire_at: number;
  sent_at: number | null;
  error: string | null;
}

export interface TestScheduler {
  schedule(run: TestRun): Promise<void>;
  get(runId: string): Promise<TestRun | null>;
}

/** Dispatches a push through the relay's own `/push` route and reports the outcome. */
export type PushExecutor = (input: PushPayloadInput) => Promise<{ ok: boolean; error: string | null }>;

export const TEST_DELAY_DEFAULT = 20;
export const TEST_DELAY_MIN = 5;
export const TEST_DELAY_MAX = 300;

export function clampTestDelay(raw: string | null | undefined): number {
  const parsed = Number.parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(parsed)) return TEST_DELAY_DEFAULT;
  return Math.min(TEST_DELAY_MAX, Math.max(TEST_DELAY_MIN, parsed));
}

export function parseTestMode(raw: string | null | undefined): AlertMode {
  const value = String(raw ?? "").trim().toLowerCase();
  if (value === "call") return "call";
  if (value === "notification" || value === "notify") return "notification";
  return "alarm";
}

export function newTestRunId(): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `test-${hex}`;
}

export function buildTestPush(run: TestRun): PushPayloadInput {
  const base: PushPayloadInput = {
    device_key: run.device_key,
    incident_id: run.id,
    id: run.id,
    group: "ringops-test",
  };
  if (run.mode === "call") {
    return {
      ...base,
      mode: "call",
      level: "critical",
      title: "Captern test call",
      body: "Test page from your Captern setup. Answer to confirm on-call alerts reach you.",
      caller: "Captern test",
      sound: "ringtone_classic",
      tts: "This is a Captern test call. Your on-call alerts are working.",
    };
  }
  if (run.mode === "notification") {
    return {
      ...base,
      mode: "notification",
      auto_upgrade: false,
      level: "timeSensitive",
      title: "Captern test notification",
      body: "Test page from your Captern setup. Tap to open the incident.",
      sound: "chime",
    };
  }
  return {
    ...base,
    mode: "alarm",
    level: "critical",
    title: "Captern test alarm",
    subtitle: "Ring test",
    body: "Test page from your Captern setup. Acknowledge it to finish the test.",
    sound: "siren",
    tts: "This is a Captern test alarm. Your on-call alerts are working.",
  };
}

export async function executeTestRun(run: TestRun, push: PushExecutor): Promise<TestRun> {
  try {
    const result = await push(buildTestPush(run));
    return {
      ...run,
      status: result.ok ? "sent" : "failed",
      sent_at: Date.now(),
      error: result.ok ? null : result.error ?? "delivery failed",
    };
  } catch (err) {
    return {
      ...run,
      status: "failed",
      sent_at: Date.now(),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Builds a PushExecutor around the relay's request handler. */
export function pushViaHandler(
  handler: (request: Request) => Promise<Response>,
  env: PushEnv,
): PushExecutor {
  return async (input) => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (env.AUTH_TOKEN) headers.authorization = `Bearer ${env.AUTH_TOKEN}`;
    const resp = await handler(
      new Request("http://captern.internal/push", {
        method: "POST",
        headers,
        body: JSON.stringify(input),
      }),
    );
    const data = (await resp.json().catch(() => ({}))) as { message?: string };
    return { ok: resp.ok, error: resp.ok ? null : data.message ?? `HTTP ${resp.status}` };
  };
}

/**
 * In-process scheduler for the Bun/Docker server and tests. Runs are kept in memory
 * for 15 minutes, which is far longer than a ring test needs.
 */
export class TimerTestScheduler implements TestScheduler {
  private runs = new Map<string, TestRun>();
  private executor: PushExecutor | null = null;

  bind(executor: PushExecutor): void {
    this.executor = executor;
  }

  async schedule(run: TestRun): Promise<void> {
    this.runs.set(run.id, run);
    const wait = Math.max(0, run.fire_at - Date.now());
    const timer = setTimeout(async () => {
      if (!this.executor) return;
      const done = await executeTestRun(run, this.executor);
      this.runs.set(run.id, done);
      const cleanup = setTimeout(() => this.runs.delete(run.id), 15 * 60 * 1000);
      (cleanup as { unref?: () => void }).unref?.();
    }, wait);
    (timer as { unref?: () => void }).unref?.();
  }

  async get(runId: string): Promise<TestRun | null> {
    return this.runs.get(runId) ?? null;
  }
}
