import "server-only";

import {
  asJsonObject,
  authenticatedEnvelope,
  configuredInternalSecret,
  hasJsonContentType,
  privateNoContent,
  privateOk,
  privateResponse,
  readBoundedBody,
  verifySignedRequest,
  type JsonObject,
} from "../internal/signed-envelope";

/**
 * Harness-specific view of the shared signed envelope.
 *
 * The primitives live in `../internal/signed-envelope.ts`; this module only
 * maps a verification failure to the response codes the Eve callbacks have
 * always returned.
 */

export {
  asJsonObject,
  authenticatedEnvelope,
  configuredInternalSecret,
  hasJsonContentType,
  privateNoContent,
  privateOk,
  privateResponse,
  readBoundedBody,
  type JsonObject,
};

export type SignedEnvelopeResult =
  | { readonly ok: true; readonly value: JsonObject }
  | { readonly ok: false; readonly response: Response };

/**
 * Read and authenticate one signed internal POST.
 *
 * Returns the decoded envelope `{ principal, request }` or a response the route
 * should return verbatim.
 */
export async function readSignedEnvelope(
  request: Request,
  maxBytes: number,
): Promise<SignedEnvelopeResult> {
  const result = await verifySignedRequest(request, maxBytes);
  if (result.ok) return { ok: true, value: result.value };
  switch (result.failure) {
    case "method":
      return fail(405, "method_not_allowed", "Method not allowed.");
    case "content-type":
      return fail(415, "unsupported_media_type", "Expected application/json.");
    case "not-configured":
      return fail(503, "eve_not_configured", "Eve authentication is not configured.");
    case "too-large":
      return fail(413, "payload_too_large", "Request body is too large.");
    case "signature":
      return fail(401, "invalid_eve_signature", "Invalid Eve signature.");
    case "json":
    case "shape":
      return fail(400, "invalid_event", "Invalid event payload.");
  }
}

function fail(status: number, code: string, message: string): SignedEnvelopeResult {
  return { ok: false, response: privateResponse(status, code, message) };
}
