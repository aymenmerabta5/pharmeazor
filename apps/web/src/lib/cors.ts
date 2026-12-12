/**
 * Cross-origin access for the API.
 *
 * The web application and the API share one origin, but the Expo web target
 * runs on its own development origin (Metro) and calls the API from the
 * browser, so the API has to answer CORS for it. Only the configured
 * application origin is admitted in production; outside production, loopback
 * development origins are admitted too, mirroring the auth server's trusted
 * origins. Native builds send no Origin and are not affected.
 */

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

function normalizeOrigin(value: string): string {
  return value.trim().replace(/\/+$/, "");
}

function isLoopbackHttpOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return (
      url.protocol === "http:" && LOOPBACK_HOSTNAMES.has(url.hostname) && url.origin === origin
    );
  } catch {
    return false;
  }
}

/** The origin to allow for this request, or null when it is not trusted. */
export function allowedCorsOrigin(
  origin: string | null,
  options: { appOrigin: string | null; production: boolean },
): string | null {
  if (!origin) return null;
  const normalized = normalizeOrigin(origin);
  if (options.appOrigin && normalized === normalizeOrigin(options.appOrigin)) return normalized;
  if (!options.production && isLoopbackHttpOrigin(normalized)) return normalized;
  return null;
}

/** The headers a cross-origin API response carries for one trusted origin. */
export function corsHeaders(origin: string, requestHeaders?: Headers): Record<string, string> {
  const requestedHeaders = requestHeaders?.get("access-control-request-headers");
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers":
      requestedHeaders ?? "Accept, Authorization, Content-Type, X-Requested-With",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}
