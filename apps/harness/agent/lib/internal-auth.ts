import { createHmac } from "node:crypto";

import { EVE_INTERNAL_SIGNATURE_HEADER, EVE_INTERNAL_TIMESTAMP_HEADER } from "@repo/contracts";

/**
 * Client half of the signed application-internal envelope.
 *
 * `internal-request.ts` (request routes) and `hooks/admission-lifecycle.ts`
 * (lifecycle callbacks) sign the same timestamp-and-body construction. One
 * implementation keeps them from drifting, and the header names come from
 * `@repo/contracts` so the server reads exactly what the harness sends.
 */

export const INTERNAL_SIGNATURE_HEADER = EVE_INTERNAL_SIGNATURE_HEADER;
export const INTERNAL_TIMESTAMP_HEADER = EVE_INTERNAL_TIMESTAMP_HEADER;

export function configuredInternalSecret(): string | null {
  const value = process.env.EVE_INTERNAL_AUTH_SECRET?.trim();
  return value && value.length >= 32 && !value.startsWith("REPLACE_WITH") ? value : null;
}

/**
 * Absolute application origin, or null when `BETTER_AUTH_URL` is missing or
 * unsafe. Plain http is accepted only for a loopback host, so a production
 * deployment cannot silently downgrade the signed callback to cleartext.
 */
export function applicationOrigin(): string | null {
  const configured = process.env.BETTER_AUTH_URL?.trim();
  if (!configured) return null;
  try {
    const value = new URL(configured);
    const loopback =
      value.hostname === "localhost" ||
      value.hostname === "127.0.0.1" ||
      value.hostname === "[::1]";
    if (
      value.username ||
      value.password ||
      value.search ||
      value.hash ||
      (value.protocol !== "https:" && !(value.protocol === "http:" && loopback))
    ) {
      return null;
    }
    return value.origin;
  } catch {
    return null;
  }
}

export function signInternalRequest(secret: string, timestamp: string, body: string): string {
  return createHmac("sha256", secret)
    .update(timestamp)
    .update(".")
    .update(body)
    .digest("base64url");
}
