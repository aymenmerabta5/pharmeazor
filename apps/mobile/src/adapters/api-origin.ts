/**
 * The one origin policy shared by the API, auth and Eve transports.
 *
 * A shipped mobile build carries its API origin in the bundle, so a plain-HTTP
 * origin is only allowed for a loopback development server. Every other host
 * must be HTTPS, and credentials in the URL are always rejected: a URL like
 * `https://user:secret@host` would send both to whoever controls the host.
 *
 * `EXPO_PUBLIC_API_URL` (or `EXPO_PUBLIC_APP_URL`) is the operator-provided
 * value; `resolveTrustedApiUrl` fails loudly at first use when neither is a
 * trusted origin.
 */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** A normalized URL when `value` is trusted, otherwise null. */
export function trustedApiUrl(value: string | undefined | null): string | null {
  if (!value) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  const loopback = LOOPBACK_HOSTS.has(parsed.hostname);
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) return null;
  return parsed.toString().replace(/\/$/, "");
}

/** The first trusted candidate, or a loud failure naming the required value. */
export function resolveTrustedApiUrl(values: readonly (string | undefined)[]): string {
  for (const value of values) {
    const trusted = trustedApiUrl(value);
    if (trusted) return trusted;
  }
  throw new Error(
    "EXPO_PUBLIC_API_URL must be an HTTPS URL (HTTP is allowed only for localhost, 127.0.0.1 or ::1)",
  );
}

/**
 * Replace a loopback host with the development host Expo reports.
 *
 * A native development build reaches the machine through Expo's host URI
 * (`<lan-ip>:8081`), so `http://localhost:3000` would otherwise point at the
 * phone itself. Only loopback URLs are rewritten; a configured remote origin is
 * kept as is, and without a host URI (a shipped build) the URL is unchanged.
 */
export function withDevelopmentHost(url: string, devHostUri: string | null | undefined): string {
  if (!devHostUri) return url;
  let host: string;
  try {
    host = new URL(`http://${devHostUri}`).hostname;
  } catch {
    return url;
  }
  if (!host) return url;
  const parsed = new URL(url);
  if (!LOOPBACK_HOSTS.has(parsed.hostname)) return url;
  parsed.hostname = host;
  return parsed.toString().replace(/\/$/, "");
}
