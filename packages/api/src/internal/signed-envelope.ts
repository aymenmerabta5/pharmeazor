import "server-only";
import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";

import { EVE_INTERNAL_SIGNATURE_HEADER, EVE_INTERNAL_TIMESTAMP_HEADER } from "@repo/contracts";

/**
 * Signed server-to-server envelope shared by every application-internal route.
 *
 * The Eve harness runs outside the Next.js server (and is mounted inside it in
 * development), so it cannot import the `server-only` service graph. It signs
 * the principal it resolved from its own session with a key derived from the
 * shared `EVE_INTERNAL_AUTH_SECRET`; the route trusts only that signature. The
 * principal never comes from model output or a public request body.
 *
 * One implementation serves the harness callbacks, retrieval, the registry and
 * reasoning, so a new internal route cannot ship with weaker authentication
 * than the one beside it. The header names, the key derivation and the signing
 * material are mirrored in `apps/harness/agent/lib/internal-auth.ts`; change
 * both sides together, because the deployment runs them as one release.
 */

const MAX_SIGNATURE_AGE_MS = 5 * 60_000;
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * Purpose label for the envelope signing key.
 *
 * The configured secret is also the HTTP Basic password of the loopback proxy,
 * so the HMAC key is derived instead of using the secret directly. Must match
 * `INTERNAL_SIGNING_KEY_LABEL` in `apps/harness/agent/lib/internal-auth.ts`.
 */
const INTERNAL_SIGNING_KEY_LABEL = "pharmeazor.eve-internal-envelope.v1";

/** Derives the envelope signing key from the configured shared secret. */
function internalSigningKey(secret: string): Buffer {
  return createHmac("sha256", secret).update(INTERNAL_SIGNING_KEY_LABEL).digest();
}

/**
 * The prefix of the exact bytes the HMAC covers: timestamp, method and path,
 * separated by newlines so no field can be shifted into another, then the
 * body. The method and path binding stops a signature captured for one route
 * from being replayed on another; the timestamp keeps the five-minute
 * freshness window. Mirrored in `apps/harness/agent/lib/internal-auth.ts`.
 */
function signingPrefix(timestamp: string, method: string, path: string): string {
  return `${timestamp}\n${method.toUpperCase()}\n${path}\n`;
}

export type JsonObject = Record<string, unknown>;

export function privateResponse(
  status: number,
  code: string,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return Response.json(
    { ok: false, code, error: message },
    {
      status,
      headers: {
        "Cache-Control": "private, no-store",
        Pragma: "no-cache",
        ...headers,
      },
    },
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
  const timestamp = request.headers.get(EVE_INTERNAL_TIMESTAMP_HEADER) ?? "";
  const signature = request.headers.get(EVE_INTERNAL_SIGNATURE_HEADER) ?? "";
  if (!/^\d{13}$/.test(timestamp) || !SIGNATURE_PATTERN.test(signature)) return false;
  const timestampMs = Number(timestamp);
  if (
    !Number.isSafeInteger(timestampMs) ||
    Math.abs(Date.now() - timestampMs) > MAX_SIGNATURE_AGE_MS
  ) {
    return false;
  }
  const path = new URL(request.url).pathname;
  const expected = createHmac("sha256", internalSigningKey(secret))
    .update(signingPrefix(timestamp, request.method, path))
    .update(body)
    .digest("base64url");
  const expectedBytes = Buffer.from(expected, "ascii");
  const receivedBytes = Buffer.from(signature, "ascii");
  return (
    expectedBytes.length === receivedBytes.length && timingSafeEqual(expectedBytes, receivedBytes)
  );
}

export function asObject(value: unknown): JsonObject | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : null;
}

export function asJsonObject(bytes: Uint8Array): JsonObject | null {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  return asObject(value);
}

export type SignedRequestFailure =
  | "method"
  | "content-type"
  | "not-configured"
  | "too-large"
  | "signature"
  | "json"
  | "shape";

export type SignedRequestVerification =
  | { readonly ok: true; readonly value: JsonObject }
  | { readonly ok: false; readonly failure: SignedRequestFailure };

/**
 * Verify method, content type, shared secret, freshness, signature and JSON
 * shape in that order. Callers map a failure to their own private response so
 * each route family keeps the codes it has always returned.
 */
export async function verifySignedRequest(
  request: Request,
  maxBytes: number,
): Promise<SignedRequestVerification> {
  if (request.method !== "POST") return { ok: false, failure: "method" };
  if (!hasJsonContentType(request)) return { ok: false, failure: "content-type" };
  const secret = configuredInternalSecret();
  if (!secret) return { ok: false, failure: "not-configured" };
  const bytes = await readBoundedBody(request, maxBytes);
  if (!bytes) return { ok: false, failure: "too-large" };
  if (!authenticatedEnvelope(request, bytes, secret)) return { ok: false, failure: "signature" };

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    return { ok: false, failure: "json" };
  }
  const value = asObject(parsed);
  if (!value) return { ok: false, failure: "shape" };
  return { ok: true, value };
}
