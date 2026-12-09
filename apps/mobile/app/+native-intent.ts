import { env } from "@repo/config/expo";
import { trustedApiUrl } from "@/adapters/api-origin";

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

function trustedLinkHosts(): ReadonlySet<string> {
  const hosts = new Set<string>();
  for (const candidate of [env.EXPO_PUBLIC_APP_URL, env.EXPO_PUBLIC_API_URL]) {
    const trusted = trustedApiUrl(candidate);
    if (trusted) hosts.add(new URL(trusted).hostname);
  }
  return hosts;
}

export function redirectSystemPath({ path }: { path: string | null; initial: boolean }): string {
  if (!path) return "/";
  try {
    const parsed = new URL(path);
    if (parsed.protocol === `${APP_SCHEME}:`) return path;
    if (process.env.NODE_ENV !== "production" && DEV_SCHEMES.has(parsed.protocol)) return path;
    if (parsed.protocol === "https:" && trustedLinkHosts().has(parsed.hostname)) return path;
    return "/";
  } catch {
    // The router also passes bare paths that did not come from a link; those
    // cannot be forged by another application.
    return path.startsWith("/") ? path : "/";
  }
}
