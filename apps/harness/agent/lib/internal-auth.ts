import { createHmac } from "node:crypto";

import { EVE_INTERNAL_SIGNATURE_HEADER, EVE_INTERNAL_TIMESTAMP_HEADER } from "@repo/contracts";

/**
 * Client half of the signed application-internal envelope.
 *
 * `internal-request.ts` (request routes) and `hooks/admission-lifecycle.ts`
 * (lifecycle callbacks) sign the same timestamp, method, path and body
 * construction. One implementation keeps them from drifting, and the header
 * names come from `@repo/contracts` so the server reads exactly what the
 * harness sends.
 *
 * The receiver is `packages/api/src/internal/signed-envelope.ts`. The key
 * derivation, the signing material and the path normalization below are
 * mirrored there; change both sides together, because the harness and the web
 * application deploy as one release.
 */

export const INTERNAL_SIGNATURE_HEADER = EVE_INTERNAL_SIGNATURE_HEADER;
export const INTERNAL_TIMESTAMP_HEADER = EVE_INTERNAL_TIMESTAMP_HEADER;

/**
 * Purpose label for the envelope signing key.
 *
 * The configured secret is also the HTTP Basic password of the loopback proxy,
 * so the HMAC key is derived instead of using the secret directly. Must match
 * `INTERNAL_SIGNING_KEY_LABEL` in `packages/api/src/internal/signed-envelope.ts`.
 */
const INTERNAL_SIGNING_KEY_LABEL = "pharmeazor.eve-internal-envelope.v1";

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

/** Derives the envelope signing key from the configured shared secret. */
function internalSigningKey(secret: string): Buffer {
  return createHmac("sha256", secret).update(INTERNAL_SIGNING_KEY_LABEL).digest();
}

/**
 * The URL path a signature covers: the pathname only, with a leading slash.
 *
 * Query strings and fragments are excluded on both sides, so a signer that
 * receives a full path with a query cannot sign bytes the verifier never
 * reconstructs.
 */
export function internalSignaturePath(path: string): string {
  const pathname = path.split(/[?#]/, 1)[0] ?? "";
  const trimmed = pathname.trim();
  if (!trimmed) return "/";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

/**
 * Signs one internal request.
 *
 * The HMAC covers `timestamp`, HTTP method, URL path and body, separated by
 * newlines. Binding the method and path stops a signature captured for one
 * route from being replayed on another; the timestamp is what the receiver
 * checks against its five-minute freshness window.
 */
export function signInternalRequest(
  secret: string,
  timestamp: string,
  method: string,
  path: string,
  body: string,
): string {
  return createHmac("sha256", internalSigningKey(secret))
    .update(`${timestamp}\n${method.toUpperCase()}\n${internalSignaturePath(path)}\n`)
    .update(body)
    .digest("base64url");
}
