// Serves the static site and sends old hostnames to the canonical domain.
const CANONICAL = "captern.app";
const LEGACY = new Set(["www.captern.app", "ringops.link", "www.ringops.link"]);

export default {
  /** @param {Request} request @param {{ ASSETS: { fetch: typeof fetch } }} env */
  fetch(request, env) {
    const url = new URL(request.url);
    if (LEGACY.has(url.hostname)) {
      url.protocol = "https:";
      url.hostname = CANONICAL;
      url.port = "";
      return Response.redirect(url.toString(), 301);
    }
    return env.ASSETS.fetch(request);
  },
};
