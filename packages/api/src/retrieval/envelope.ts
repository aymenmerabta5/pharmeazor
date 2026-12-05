import "server-only";

import {
  asObject,
  privateResponse,
  verifySignedRequest,
  type JsonObject,
} from "../internal/signed-envelope";

/**
 * Retrieval-family view of the shared signed envelope.
 *
 * Authentication, body bounds and JSON parsing live in
 * `../internal/signed-envelope.ts`; this module adds the retrieval-specific
 * field validation and maps a verification failure to the response codes the
 * retrieval, registry and reasoning routes have always returned.
 */

export { asObject, privateResponse, type JsonObject };

const MAX_REQUEST_BYTES = 8 * 1024;
const MAX_FILTER_VALUES = 20;
const MAX_FILTER_VALUE_CHARS = 64;
const MAX_PRINCIPAL_CHARS = 200;

export function boundedString(value: unknown, field: string, maximum: number): string {
  if (typeof value !== "string") throw new Error(`${field} must be a string`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maximum) throw new Error(`${field} is out of bounds`);
  return trimmed;
}

export function optionalStringArray(value: unknown, field: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > MAX_FILTER_VALUES) {
    throw new Error(`${field} must be an array of at most ${MAX_FILTER_VALUES} values`);
  }
  return value.map((entry, index) =>
    boundedString(entry, `${field}[${index}]`, MAX_FILTER_VALUE_CHARS),
  );
}

export function requirePrincipalId(value: JsonObject): string {
  const principal = asObject(value.principal);
  if (!principal) throw new Error("principal is required");
  return boundedString(principal.id, "principal.id", MAX_PRINCIPAL_CHARS);
}

export type SignedEnvelopeResult =
  | { readonly ok: true; readonly envelope: JsonObject }
  | { readonly ok: false; readonly response: Response };

/**
 * Verify method, content type, shared secret, freshness, signature and JSON
 * shape in that order. Every failure is a private, no-store response with the
 * same code the retrieval routes have always returned.
 */
export async function readSignedEnvelope(request: Request): Promise<SignedEnvelopeResult> {
  const result = await verifySignedRequest(request, MAX_REQUEST_BYTES);
  if (result.ok) return { ok: true, envelope: result.value };
  switch (result.failure) {
    case "method":
      return fail(405, "method_not_allowed", "Method not allowed.", { Allow: "POST" });
    case "content-type":
      return fail(415, "unsupported_media_type", "Expected application/json.");
    case "not-configured":
      return fail(
        503,
        "retrieval_auth_not_configured",
        "Eve internal authentication is not configured.",
      );
    case "too-large":
      return fail(413, "payload_too_large", "Request body is too large.");
    case "signature":
      return fail(401, "invalid_retrieval_signature", "Invalid retrieval signature.");
    case "json":
      return fail(400, "invalid_retrieval_request", "Invalid JSON body.");
    case "shape":
      return fail(400, "invalid_retrieval_request", "Invalid retrieval envelope.");
  }
}

function fail(
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
): SignedEnvelopeResult {
  return { ok: false, response: privateResponse(status, code, message, headers) };
}
