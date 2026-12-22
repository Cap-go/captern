import { expect, test } from "bun:test";
import { monitors } from "./src/docs";
import { phoneKey, endpoint, integrations, prepareDevice } from "./src/setup";
import { existsSync } from "node:fs";

test("accepts the native Copy action, legacy URLs and bare keys", () => {
  for (const input of [
    "  Phone-123_abc ",
    "https://api.captern.app/Phone-123_abc",
    "https://api.ringops.link/Phone-123_abc/",
    "https://ringops-relay.capgo.app/Phone-123_abc",
  ])
    expect(phoneKey(input)).toBe("Phone-123_abc");
});
test("rejects foreign URLs, webhook paths, team credentials and message URLs", () => {
  for (const input of [
    "",
    "abc",
    "https://api.captern.app.example.com/abcdef",
    "https://api.captern.app/hook/abcdef/grafana",
    "https://api.captern.app/abcdef/hello",
    "admin_abcdef",
    "team_abcdef",
    "view_abcdef",
    "../abcdef",
    "https://api.captern.app/abcde1?mode=alarm",
  ])
    expect(() => phoneKey(input)).toThrow();
});
test("only previously saved devices can retain a masked device ID", () => {
  const masked = { name: " Alex ", key: " " };
  expect(prepareDevice(masked, true)).toEqual({ name: "Alex", key: "" });
  expect(() => prepareDevice(masked, false)).toThrow("device ID");
  expect(() => prepareDevice({ name: " ", key: "Phone-123" }, true)).toThrow("responder name");
  expect(() => prepareDevice({ name: "Sam", key: "team_key" }, true)).toThrow();
  for (const saved of [false, true]) {
    expect(prepareDevice({ name: " Sam ", key: "https://api.captern.app/Phone-123" }, saved)).toEqual({
      name: "Sam",
      key: "Phone-123",
    });
  }
});

test("the homepage lists every setup monitor and has a logo and guide for each entry", () => {
  const slugs = monitors.map(({ slug }) => slug);
  for (const [, slug] of integrations) {
    if (slug !== "curl") expect(slugs).toContain(slug);
  }
  for (const slug of slugs) {
    expect(existsSync(new URL(`./public/images/integrations/${slug}.svg`, import.meta.url))).toBe(true);
    expect(existsSync(new URL(`./src/pages/docs/integrations/${slug}.astro`, import.meta.url))).toBe(true);
  }
});

test("every monitor uses the selected route", () => {
  for (const [, slug] of integrations) {
    for (const key of ["phone123", "team_example_policy"]) {
      const result = endpoint("https://api.captern.app", key, slug);
      if (slug === "curl") {
        expect(result).toContain('"device_key":"' + key + '"');
        expect(result).toStartWith("curl https://api.captern.app/push ");
      } else {
        expect(result).toBe("https://api.captern.app/hook/" + key + "/" + slug);
      }
    }
  }
});
