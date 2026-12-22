import { expect, test } from "bun:test";
import {
  authPaths,
  dashboardPaths,
  legacyDestination,
  loginPath,
  requestedView,
  viewForPath,
  viewPath,
} from "./src/routes";

const url = (path: string) => new URL(path, "https://captern.app");

test("every dashboard path round trips directly and through sign-in", () => {
  for (const [section, path] of Object.entries(dashboardPaths)) {
    const page = url(path);
    expect(page.hash).toBe("");
    expect(requestedView(page)).toBe(section);
    expect(viewPath(requestedView(page), page)).toBe(path);
    for (const mode of ["login", "signup", "forgot"] as const) {
      const account = url(loginPath(mode, page));
      expect(account.pathname).toBe(authPaths[mode]);
      expect(requestedView(account)).toBe(section);
      expect(requestedView(url(loginPath("login", account)))).toBe(section);
    }
    expect(legacyDestination(url("/team#" + section))).toBe(path);
  }
  expect(viewForPath("/dashboard/missing")).toBeUndefined();
  expect(viewForPath("/dashboard/admin")).toBeUndefined();
  expect(viewForPath("/admin")).toBe("admin");
  expect(requestedView(url("/login/?next=/admin"))).toBe("admin");
  expect(requestedView(url("/dashboard/incidents#admin"))).toBe("incidents");
});

test("sign-in only returns to known local views", () => {
  for (const next of [
    "https://example.com",
    "//example.com",
    "/login",
    "/team#admin",
    "/dashboard/unknown",
  ]) {
    const page = url("/login");
    page.searchParams.set("next", next);
    expect(requestedView(page)).toBe("overview");
    expect(loginPath("signup", page)).toBe("/signup");
  }
  expect(legacyDestination(url("/team#constructor"))).toBe("/login");
});

test("guest setup and legacy passkey sessions keep their routing context", () => {
  const guest = url(legacyDestination(url("/team?free=1")));
  expect(guest.pathname).toBe("/dashboard/devices");
  expect(viewPath("policies", guest)).toBe("/dashboard/policies?free=1");
  expect(legacyDestination(url("/team?free=1#overview"))).toBe("/dashboard?free=1");
  expect(loginPath("login", guest)).toBe("/login?next=/dashboard/devices");
  const legacy = new URL("https://ringops.link/team?legacy=1#incidents");
  expect(legacyDestination(legacy)).toBe("/dashboard/incidents?legacy=1");
  expect(loginPath("login", new URL("/admin?legacy=1", legacy))).toBe("/login?next=/admin&legacy=1");
  expect(viewPath("overview", url("/login?legacy=1"))).toBe("/dashboard");
});

test("a Stripe return stays on billing until checkout completes or the user navigates away", () => {
  const billing = url(legacyDestination(url("/team?checkout=complete#devices")));
  expect(billing.pathname + billing.search).toBe("/dashboard/billing?checkout=complete");
  const login = url(loginPath("login", billing));
  expect(viewPath(requestedView(login), login, true)).toBe("/dashboard/billing?checkout=complete");
  expect(viewPath("billing", billing)).toBe("/dashboard/billing");
  expect(viewPath("overview", billing)).toBe("/dashboard");
});

test("old confirmation and password links keep tokens exclusively in the fragment", () => {
  for (const kind of ["verify", "reset"]) {
    const hash = "#" + kind + "=" + "a".repeat(64);
    expect(legacyDestination(url("/team" + hash))).toBe("/login" + hash);
    expect(legacyDestination(new URL("https://ringops.link/team?legacy=1" + hash))).toBe(
      "/login?legacy=1" + hash,
    );
    expect(loginPath("login", url("/login" + hash))).toBe("/login");
  }
});
