import { pairRequest, pairAction, type Pair } from "./pair";
import { UpgradeQueue, type Upgrade } from "./upgrade";
import { DurableObject } from "cloudflare:workers";
import { createAppHandler } from "./router";
import { CloudflareStore } from "./store/cloudflare";
import { deviceStreams } from "./device-stream";
export { DeviceStream } from "./device-stream";
import { executeTestRun, pushViaHandler, type TestRun, type TestScheduler } from "./testrun";
import { teamRequest, type TeamEnv } from "./team-worker";
export { RingOpsTeam } from "./team-worker";

interface WorkerEnv extends TeamEnv {
  UPGRADES: DurableObjectNamespace<PhoneUpgrades>;
  PAIRS: DurableObjectNamespace<PhonePair>;
  TEST_RUNS: DurableObjectNamespace<RingOpsTestRun>;
}

/**
 * One Durable Object per ring test. It stores the run, fires a storage alarm at
 * `fire_at`, sends the push, and keeps the outcome so the test page can poll it
 * with strong consistency (KV would lag between locations).
 */
export class RingOpsTestRun extends DurableObject<WorkerEnv> {
  async schedule(run: TestRun): Promise<void> {
    await this.ctx.storage.put("run", run);
    await this.ctx.storage.setAlarm(run.fire_at);
  }

  async read(): Promise<TestRun | null> {
    return (await this.ctx.storage.get<TestRun>("run")) ?? null;
  }

  async alarm(): Promise<void> {
    const run = await this.read();
    if (!run) return;
    if (run.status !== "scheduled") {
      await this.ctx.storage.deleteAll();
      return;
    }
    const handler = createAppHandler({
      store: new CloudflareStore(this.env.RINGOPS_DB, this.env.RINGOPS_KV),
      env: this.env,
      streamHub: deviceStreams(this.env.STREAMS),
    });
    const done = await executeTestRun(run, pushViaHandler(handler, this.env));
    await this.ctx.storage.put("run", done);
    // Forget the run an hour later.
    await this.ctx.storage.setAlarm(Date.now() + 60 * 60 * 1000);
  }
}

function durableTestScheduler(env: WorkerEnv): TestScheduler {
  const stub = (runId: string) => env.TEST_RUNS.get(env.TEST_RUNS.idFromName(runId));
  return {
    async schedule(run) {
      await stub(run.id).schedule(run);
    },
    async get(runId) {
      if (!/^test-[0-9a-f]{18}$/.test(runId)) return null;
      return stub(runId).read();
    },
  };
}

// One short-lived object per QR. Only the browser holds the separate read secret.
export class PhonePair extends DurableObject<WorkerEnv> {
  async start(pair: Pair) {
    await this.ctx.storage.setAlarm(pair.expires);
    await this.ctx.storage.put("pair", pair);
  }

  async change(input: Record<string, unknown>) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const current = await this.ctx.storage.get<Pair>("pair");
      const result = pairAction(current, input, Date.now());
      if (result.next) {
        const device = await new CloudflareStore(this.env.RINGOPS_DB).getDevice(result.next.key);
        if (!device) return { status: 404 };
        if (Date.now() >= result.next.expires) return { status: 410 };
        await this.ctx.storage.put("pair", result.next);
      }
      if (result.remove) await this.ctx.storage.deleteAll();
      return { status: result.status, key: result.key };
    });
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}

export class PhoneUpgrades extends DurableObject<WorkerEnv> {
  private queue = new UpgradeQueue((query, ...args) => this.ctx.storage.sql.exec(query, ...args).toArray());

  async configure(key: string, enabled: boolean) {
    this.queue.configure(key, enabled);
    if (!enabled) await this.ctx.storage.deleteAlarm();
  }

  async update(key: string, incident: string, job: Upgrade | null) {
    const scheduled = this.queue.update(key, incident, job);
    await this.arm();
    return scheduled;
  }

  private async arm() {
    const next = this.queue.next();
    if (next === undefined) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(next);
  }

  async alarm() {
    const store = new CloudflareStore(this.env.RINGOPS_DB, this.env.RINGOPS_KV);
    const handler = createAppHandler({ store, env: this.env, streamHub: deviceStreams(this.env.STREAMS) });
    await this.queue.drain(store, pushViaHandler(handler, this.env));
    await this.arm();
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    if (new URL(request.url).pathname === "/pair") {
      const session = (id: string) => env.PAIRS.get(env.PAIRS.idFromName(id));
      return pairRequest(request, {
        start: (id, value) => session(id).start(value),
        change: (id, input) => session(id).change(input),
      });
    }
    const handled = await teamRequest(request, env);
    if (handled) return handled;
    const store = new CloudflareStore(env.RINGOPS_DB, env.RINGOPS_KV);
    const phone = (key: string) => env.UPGRADES.get(env.UPGRADES.idFromName(key));
    const handler = createAppHandler({
      upgrades: {
        configure: (key, enabled) => phone(key).configure(key, enabled),
        update: (key, incident, job) => phone(key).update(key, incident, job),
      },
      store,
      env,
      streamHub: deviceStreams(env.STREAMS),
      testScheduler: env.TEST_RUNS ? durableTestScheduler(env) : undefined,
    });
    return handler(request);
  },
};
