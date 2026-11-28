import "server-only";
import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Shared authentication for every application-internal route the harness calls.
 *
 * The harness signs the exact request bytes with `EVE_INTERNAL_AUTH_SECRET`.
 * One implementation serves the lifecycle callback and the usage callback, so a
 * new internal route cannot ship with weaker authentication than the one beside
 * it. Keep the envelope and header names in sync with
 * `apps/harness/agent/lib/internal-request.ts`.
 */

export const MAX_SIGNATURE_AGE_MS = 5 * 60_000;
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type JsonObject = Record<string, unknown>;

export function privateResponse(status: number, code: string, message: string): Response {
  return Response.json(
    { ok: false, code, error: message },
    { status, headers: { "Cache-Control": "private, no-store", Pragma: "no-cache" } },
  );
}

export function privateNoContent(): Response {
  return new Response(null, {
    status: 204,
    headers: { "Cache-Control": "private, no-store", Pragma: "no-cache" },
  });
}

/** A 200 with `{ ok: true }`; `signedInternalPost` parses a JSON body. */
export function privateOk(): Response {
  return Response.json(
    { ok: true },
    { headers: { "Cache-Control": "private, no-store", Pragma: "no-cache" } },
  );
}

export function configuredInternalSecret(): string | null {
  const value = process.env.EVE_INTERNAL_AUTH_SECRET?.trim();
  return value && value.length >= 32 && !value.startsWith("REPLACE_WITH") ? value : null;
}

export function hasJsonContentType(request: Request): boolean {
  return (
    request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ===
    "application/json"
  );
}

export async function readBoundedBody(
  request: Request,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const length = Number(declared);
    if (!Number.isSafeInteger(length) || length < 0 || length > maxBytes) return null;
  }
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export function authenticatedEnvelope(request: Request, body: Uint8Array, secret: string): boolean {
  const timestamp = request.headers.get("x-ghostinit-eve-timestamp") ?? "";
  const signature = request.headers.get("x-ghostinit-eve-signature") ?? "";
  if (!/^\d{13}$/.test(timestamp) || !SIGNATURE_PATTERN.test(signature)) return false;
  const timestampMs = Number(timestamp);
  if (
    !Number.isSafeInteger(timestampMs) ||
    Math.abs(Date.now() - timestampMs) > MAX_SIGNATURE_AGE_MS
  ) {
    return false;
  }
  const expected = createHmac("sha256", secret)
    .update(timestamp)
    .update(".")
    .update(body)
    .digest("base64url");
  const expectedBytes = Buffer.from(expected, "ascii");
  const receivedBytes = Buffer.from(signature, "ascii");
  return (
    expectedBytes.length === receivedBytes.length && timingSafeEqual(expectedBytes, receivedBytes)
  );
}

export function asJsonObject(bytes: Uint8Array): JsonObject | null {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : null;
}

/**
 * Read and authenticate one signed internal POST.
 *
 * Returns the decoded envelope `{ principal, request }` or a response the route
 * should return verbatim.
 */
export async function readSignedEnvelope(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; value: JsonObject } | { ok: false; response: Response }> {
  if (request.method !== "POST") {
    return {
      ok: false,
      response: privateResponse(405, "method_not_allowed", "Method not allowed."),
    };
  }
  if (!hasJsonContentType(request)) {
    return {
      ok: false,
      response: privateResponse(415, "unsupported_media_type", "Expected application/json."),
    };
  }
  const secret = configuredInternalSecret();
  if (!secret) {
    return {
      ok: false,
      response: privateResponse(503, "eve_not_configured", "Eve authentication is not configured."),
    };
  }
  const bytes = await readBoundedBody(request, maxBytes);
  if (!bytes) {
    return {
      ok: false,
      response: privateResponse(413, "payload_too_large", "Request body is too large."),
    };
  }
  if (!authenticatedEnvelope(request, bytes, secret)) {
    return {
      ok: false,
      response: privateResponse(401, "invalid_eve_signature", "Invalid Eve signature."),
    };
  }
  const value = asJsonObject(bytes);
  if (!value) {
    return { ok: false, response: privateResponse(400, "invalid_event", "Invalid event payload.") };
  }
  return { ok: true, value };
}
