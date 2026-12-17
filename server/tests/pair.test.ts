import { expect, test } from "bun:test";
import { pairRequest, pairAction, type Pair, type PairStore } from "../src/pair";

test("pair approval is single use, expires and only returns the phone key to the initiating browser", async () => {
  const pairs = new Map<string, Pair>();
  const store: PairStore = {
    async start(id, pair) {
      pairs.set(id, pair);
    },
    async change(id, input) {
      const result = pairAction(pairs.get(id), input, Date.now());
      if (result.next) pairs.set(id, result.next);
      if (result.remove) pairs.delete(id);
      return result;
    },
  };
  const send = (body: object, origin = "https://captern.app") =>
    pairRequest(
      new Request("https://api.captern.app/pair", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      store,
    );
  expect((await send({ action: "start" }, "https://other.example")).status).toBe(403);
  const start = await send({ action: "start" });
  expect(start.headers.get("cache-control")).toBe("no-store");
  const { id, secret, lifetime } = (await start.json()) as { id: string; secret: string; lifetime: number };
  expect(id).toMatch(/^[a-f0-9]{64}$/);
  expect(secret).not.toBe(id);
  expect(lifetime).toBe(180000);
  const read = { action: "read", id, secret };
  expect((await send(read)).status).toBe(202);
  expect((await send({ action: "approve", id, key: "team_notaphone" })).status).toBe(400);
  const approval = { action: "approve", id, key: "phone123" };
  expect(await (await send(approval)).json()).toEqual({});
  expect((await send(approval)).status).toBe(409);
  expect((await send({ ...read, secret: id })).status).toBe(403);
  expect((await send({ action: "cancel", id })).status).toBe(403);
  expect(await (await send(read)).json()).toEqual({ key: "phone123" });
  expect((await send(read)).status).toBe(410);
  expect((await send(approval)).status).toBe(410);
});

test("cancel and expiry discard unclaimed keys", () => {
  const pair = { secret: "private", expires: 300, key: "phone123" };
  expect(pairAction(pair, { action: "cancel", secret: "private" }, 299)).toEqual({
    status: 200,
    remove: true,
  });
  expect(pairAction(pair, { action: "read", secret: "private" }, 300)).toEqual({ status: 410 });
  expect(pairAction(pair, { action: "approve", key: "phone234" }, 301)).toEqual({ status: 410 });
});
