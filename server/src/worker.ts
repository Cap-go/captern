import { DurableObject } from "cloudflare:workers";
import { createAppHandler } from "./router";
import { CloudflareStore } from "./store/cloudflare";
import { deviceStreams } from "./device-stream";
export { DeviceStream } from "./device-stream";
import { executeTestRun, pushViaHandler, type TestRun, type TestScheduler } from "./testrun";
import { teamRequest, type TeamEnv } from "./team-worker";
export { RingOpsTeam } from "./team-worker";

interface WorkerEnv extends TeamEnv {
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

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const handled = await teamRequest(request, env);
    if (handled) return handled;
    const store = new CloudflareStore(env.RINGOPS_DB, env.RINGOPS_KV);
    const handler = createAppHandler({
      store,
      env,
      streamHub: deviceStreams(env.STREAMS),
      testScheduler: env.TEST_RUNS ? durableTestScheduler(env) : undefined,
    });
    return handler(request);
  },
};
