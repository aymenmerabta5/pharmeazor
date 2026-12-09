/**
 * The client IP a trusted reverse proxy reports.
 *
 * `X-Forwarded-For` is attacker-controlled unless a proxy overwrote it, so it
 * is only read when `TRUSTED_PROXY=true` (the deployment contract: the proxy
 * overwrites the header with exactly the client address). A chain with several
 * values is rejected rather than guessing which entry is the client.
 */
function isValidIpv4Address(value: string): boolean {
  const parts = value.split(".");
  return (
    parts.length === 4 &&
    parts.every(
      (part) =>
        /^\d{1,3}$/.test(part) &&
        (part === "0" || !part.startsWith("0")) &&
        Number(part) >= 0 &&
        Number(part) <= 255,
    )
  );
}

function isValidIpLiteral(value: string): boolean {
  if (!value || value !== value.trim() || value.includes(",")) return false;
  if (isValidIpv4Address(value)) return true;
  if (!value.includes(":") || /[^0-9a-fA-F:.]/.test(value)) return false;
  try {
    return new URL(`http://[${value}]/`).hostname.length > 2;
  } catch {
    return false;
  }
}

export function trustedClientIp(request: Request): string | null {
  if (process.env.TRUSTED_PROXY !== "true") return null;
  const forwarded = request.headers.get("x-forwarded-for");
  if (!forwarded) return null;
  const value = forwarded.trim();
  return isValidIpLiteral(value) ? value : null;
}

/** Stable rate-limit identity for a request, falling back to one shared bucket. */
export function clientRateLimitKey(request: Request, scope: string): string {
  return scope + ":" + (trustedClientIp(request) ?? "unidentified");
}
