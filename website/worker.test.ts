import { expect, test } from "bun:test";
import worker from "./worker.js";

const env = { ASSETS: { fetch: () => new Response("asset") } };
test("old web links preserve paths and queries, including Stripe return links", async () => {
  for (const host of ["ringops.link", "www.ringops.link", "www.captern.app"]) {
    for (const path of ["/", "/docs/api?mode=alarm", "/team?checkout=complete"]) {
      const response = await worker.fetch(new Request("https://" + host + path), env);
      expect(response.status).toBe(308);
      expect(response.headers.get("location")).toBe("https://captern.app" + path);
    }
  }
});
test("existing passkey users can still load the legacy login and scripts", async () => {
  for (const path of ["/team?legacy=1", "/_astro/team.js"]) {
    const response = await worker.fetch(new Request("https://ringops.link" + path), env);
    expect(response.status).toBe(200);
  }
});

test("the Captern sign-in link forwards only to the original passkey origin", async () => {
  const response = await worker.fetch(new Request("https://captern.app/team/legacy?next=ignored"), env);
  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toBe("https://ringops.link/team?legacy=1");
});
