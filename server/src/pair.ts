export interface Pair {
  secret: string;
  expires: number;
  key?: string;
}

export const lifetime = 180_000;
const token = /^[a-f0-9]{64}$/;
export function pairAction(pair: Pair | undefined, input: Record<string, unknown>, now: number) {
  if (!pair || pair.expires <= now) return { status: 410 };
  if (input.action === "approve") {
    if (pair.key) return { status: 409 };
    const key = input.key;
    if (typeof key !== "string" || !/^[\w-]{6,128}$/.test(key) || /^(team|view|admin)_/.test(key))
      return { status: 400 };
    return { status: 200, next: { ...pair, key } };
  }
  if (input.secret !== pair.secret) return { status: 403 };
  if (input.action === "cancel") return { status: 200, remove: true };
  if (input.action !== "read") return { status: 400 };
  return pair.key ? { status: 200, key: pair.key, remove: true } : { status: 202 };
}

export interface PairStore {
  start(id: string, value: Pair): Promise<void>;
  change(id: string, input: Record<string, unknown>): Promise<{ status: number; key?: string }>;
}

const random = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");

export async function pairRequest(request: Request, store: PairStore) {
  const origin = request.headers.get("origin");
  const headers = {
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": origin === "https://ringops.link" ? origin : "https://captern.app",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
  };
  const reply = (status: number, body: object = {}) => Response.json(body, { status, headers });
  if (origin && origin !== headers["Access-Control-Allow-Origin"]) return reply(403);
  if (request.method === "OPTIONS") return reply(200);
  if (request.method !== "POST") return reply(405);
  if (
    request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
    Number(request.headers.get("content-length")) > 1024
  )
    return reply(400);
  const input = await request.json<Record<string, unknown>>().catch(() => null);
  if (!input || typeof input !== "object") return reply(400);
  if (input.action === "start") {
    const id = random();
    const secret = random();
    await store.start(id, { secret, expires: Date.now() + lifetime });
    return reply(200, { id, secret, lifetime });
  }
  if (typeof input.id !== "string" || !token.test(input.id)) return reply(400);
  const { status, key } = await store.change(input.id, input);
  return reply(status, key ? { key } : {});
}
