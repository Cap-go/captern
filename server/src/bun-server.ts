import { createAppHandler } from "./router";
import { SqliteStore } from "./store/sqlite";
import { StreamHub } from "./stream";
import type { PushEnv } from "./types";

const port = Number(process.env.PORT || 8080);
const hostname = process.env.HOST || "0.0.0.0";
const dbPath = process.env.RINGOPS_DB_PATH || "./data/ringops.sqlite";

const store = new SqliteStore(dbPath);
const streamHub = new StreamHub();
const env: PushEnv = process.env as unknown as PushEnv;

const handler = createAppHandler({ store, env, streamHub });

const server = Bun.serve({
  port,
  hostname,
  idleTimeout: 120,
  fetch: handler,
});

console.log(`Captern push relay listening on http://${server.hostname}:${server.port} (db: ${dbPath})`);
