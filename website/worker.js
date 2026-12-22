// Serves the static site and sends old hostnames to the canonical domain.
import { authView, viewForPath } from "./src/routes.ts";

const CANONICAL = "captern.app";
const LEGACY = new Set(["www.captern.app", "ringops.link", "www.ringops.link"]);

export default {
  /** @param {Request} request @param {{ ASSETS: { fetch: typeof fetch } }} env */
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname === CANONICAL && ["/login/legacy", "/team/legacy"].includes(url.pathname)) {
      return Response.redirect("https://ringops.link/login?legacy=1", 302);
    }
    // Existing passkeys and session cookies are bound to the legacy domain.
    const legacyLogin =
      url.searchParams.get("legacy") === "1" &&
      (url.pathname === "/team" || authView(url.pathname) || viewForPath(url.pathname));
    if (url.hostname === "ringops.link" && (legacyLogin || url.pathname.startsWith("/_astro/"))) {
      return env.ASSETS.fetch(request);
    }
    if (LEGACY.has(url.hostname)) {
      url.protocol = "https:";
      url.hostname = CANONICAL;
      url.port = "";
      return Response.redirect(url.toString(), 308);
    }
    return env.ASSETS.fetch(request);
  },
};
