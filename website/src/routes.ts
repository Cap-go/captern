// These are also the paths Astro builds. Keep the public API on its own origin.
export const dashboardPaths = {
  overview: "/dashboard",
  incidents: "/dashboard/incidents",
  devices: "/dashboard/devices",
  policies: "/dashboard/policies",
  integrations: "/dashboard/integrations",
  billing: "/dashboard/billing",
  admin: "/admin",
} as const;
export type View = keyof typeof dashboardPaths;
export const authPaths = { login: "/login", signup: "/signup", forgot: "/forgot-password" } as const;
export type AuthView = keyof typeof authPaths;

const views = new Map<string, View>(Object.entries(dashboardPaths).map(([key, path]) => [path, key as View]));
export function viewForPath(path: string) {
  return views.get(path.replace(/\/$/, ""));
}

export function authView(path: string): AuthView | undefined {
  const normalized = path.replace(/\/$/, "");
  return (Object.keys(authPaths) as AuthView[]).find((key) => authPaths[key] === normalized);
}

let displayedPath = "";
export function setPagePath(path: string, push: boolean) {
  displayedPath = path;
  if (path === location.pathname + location.search + location.hash) return;
  if (push) window.history.pushState(null, "", path);
  else window.history.replaceState(null, "", path);
}

// In-page links such as "Skip to content" also fire popstate. They should
// leave the active editor, login form and any unsaved inputs alone.
export function pagePathChanged() {
  return displayedPath !== location.pathname + location.search;
}

export function requestedView(url: URL): View {
  // A return destination must be one of our dashboard pages.
  if (authView(url.pathname)) return viewForPath(url.searchParams.get("next") ?? "") ?? "overview";
  return viewForPath(url.pathname) ?? "overview";
}

function withFlags(path: string, url: URL, flags: string[]) {
  if (url.hostname === "ringops.link") flags.push("legacy=1");
  return flags.length ? path + "?" + flags.join("&") : path;
}

export function loginPath(mode: AuthView, url: URL) {
  const view = requestedView(url);
  const flags = view === "overview" ? [] : ["next=" + dashboardPaths[view]];
  if (url.searchParams.get("checkout") === "complete") flags.push("checkout=complete");
  return withFlags(authPaths[mode], url, flags);
}

export function viewPath(view: View, url: URL, checkout = false) {
  const flags = [];
  if (url.searchParams.get("free") === "1") flags.push("free=1");
  if (checkout && view === "billing" && url.searchParams.get("checkout") === "complete")
    flags.push("checkout=complete");
  return withFlags(dashboardPaths[view], url, flags);
}

// Only the browser receives fragments from saved /team URLs. Never put
// confirmation or password-reset tokens into a path or a query string.
export function legacyDestination(url: URL): string {
  if (/^#(verify|reset)=/.test(url.hash)) return withFlags("/login", url, []) + url.hash;
  if (url.searchParams.get("checkout") === "complete") return viewPath("billing", url, true);
  const section = url.hash.slice(1);
  if (Object.hasOwn(dashboardPaths, section)) return viewPath(section as View, url);
  if (url.searchParams.get("free") === "1") return viewPath("devices", url);
  return withFlags("/login", url, []);
}
