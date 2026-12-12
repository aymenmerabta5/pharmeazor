import { env } from "@repo/config/expo";
import { trustedApiUrl } from "@/adapters/api-origin";
import { launchPathname } from "@/lib/launch-path";

/**
 * Validates incoming links before expo-router routes them.
 *
 * The app owns the `pharmeazor` custom scheme, which is what auth redirects
 * use. Universal/app links must belong to the deployed application origin:
 * set `EXPO_PUBLIC_APP_URL` (and `EXPO_PUBLIC_API_URL` when the API is on
 * another host) to the real HTTPS origin, and add the matching
 * `associatedDomains`/`intentFilters` entries in `app.json` at build time.
 * `app.json` intentionally ships no placeholder universal-link host, so an
 * unconfigured build cannot claim a domain it does not own.
 *
 * Anything else is sent to the landing route instead of a token-bearing route.
 */
const APP_SCHEME = "pharmeazor";
/** Expo Go and the dev client use their own wrapper schemes while developing. */
const DEV_SCHEMES = new Set(["exp:", "exp+pharmeazor:"]);

/**
 * Web-shaped paths with no mobile route of their own, collapsed onto the
 * route that already renders the same state: provider returns land on the
 * checkout route's `?checkout=` outcome (the web `/billing/success|cancel`
 * legacy pair included), and the web admin user list/create pages land on
 * the mobile admin screen, which carries the create form inline.
 */
const LEGACY_LINK_REDIRECTS: Readonly<Record<string, string>> = {
  "/checkout/success": "/checkout?checkout=success",
  "/checkout/cancel": "/checkout?checkout=cancel",
  "/billing/success": "/checkout?checkout=success",
  "/billing/cancel": "/checkout?checkout=cancel",
  "/admin/users": "/admin",
  "/admin/users/create": "/admin",
};

function trustedLinkHosts(): ReadonlySet<string> {
  const hosts = new Set<string>();
  for (const candidate of [env.EXPO_PUBLIC_APP_URL, env.EXPO_PUBLIC_API_URL]) {
    const trusted = trustedApiUrl(candidate);
    if (trusted) hosts.add(new URL(trusted).hostname);
  }
  return hosts;
}

/** The legacy destination for a trusted link, preserving its query string. */
function legacyLinkRedirect(path: string): string | null {
  let pathname: string | null;
  let search = "";
  if (path.startsWith("/")) {
    const queryStart = path.indexOf("?");
    pathname = (queryStart === -1 ? path : path.slice(0, queryStart)).replace(/\/+$/, "") || "/";
    search = queryStart === -1 ? "" : path.slice(queryStart);
  } else {
    pathname = launchPathname(path);
    try {
      search = new URL(path).search;
    } catch {
      search = "";
    }
  }
  if (!pathname) return null;
  const destination = LEGACY_LINK_REDIRECTS[pathname];
  if (!destination) return null;
  if (!search) return destination;
  return `${destination}${destination.includes("?") ? "&" : "?"}${search.slice(1)}`;
}

export function redirectSystemPath({ path }: { path: string | null; initial: boolean }): string {
  if (!path) return "/";
  try {
    const parsed = new URL(path);
    const trusted =
      parsed.protocol === `${APP_SCHEME}:` ||
      (process.env.NODE_ENV !== "production" && DEV_SCHEMES.has(parsed.protocol)) ||
      (parsed.protocol === "https:" && trustedLinkHosts().has(parsed.hostname));
    if (!trusted) return "/";
    return legacyLinkRedirect(path) ?? path;
  } catch {
    // The router also passes bare paths that did not come from a link; those
    // cannot be forged by another application.
    if (!path.startsWith("/")) return "/";
    return legacyLinkRedirect(path) ?? path;
  }
}
