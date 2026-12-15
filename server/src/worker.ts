import { createAppHandler } from "./router";
import { CloudflareStore } from "./store/cloudflare";
import { StreamHub } from "./stream";
import type { PushEnv } from "./types";

const sharedStreamHub = new StreamHub();

export default {
  async fetch(request: Request, env: PushEnv): Promise<Response> {
    const store = new CloudflareStore(env.RINGOPS_DB, env.RINGOPS_KV);
    const handler = createAppHandler({
      store,
      env,
      streamHub: sharedStreamHub,
    });
    return handler(request);
  },
};
