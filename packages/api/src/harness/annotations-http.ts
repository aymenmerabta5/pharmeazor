import "server-only";
import { and, eq } from "drizzle-orm";

import { db } from "@repo/database";
import { retrievalAnnotationLayers } from "@repo/database/retrieval";
import { resolveDocumentIdentity } from "../adapters/retrieval/source-documents";
import { readBoundedBody } from "../internal/signed-envelope";
import { resolveAuthenticatedEveActor } from "./actor";
import { configuredBrowserOrigin, hasTrustedBrowserOrigin } from "./policy";
import { privateResponse } from "./upstream";

/**
 * Read and write the annotation layer of one source document.
 *
 * Annotations made in the viewer are the reader's own notes, highlights and
 * drawings. They are stored per user and artifact, keyed by the document
 * version they were made on, and never shared between users. The route
 * resolves the document from the chunk id exactly like the document route:
 * a client cannot name a path, a URL or another user's artifact.
 */

const MAX_BODY_BYTES = 1024 * 1024;
const MAX_BUNDLE_CHARS = 768 * 1024;
const MAX_ITEMS = 500;
const MAX_PAGES = 500;
const MAX_RESOURCES = 32;
const MAX_RESOURCE_CHARS = 200 * 1024;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export interface SavedAnnotationBundle {
  readonly format: "embedpdf/annotations";
  readonly version: 1;
  readonly pages: readonly unknown[];
  readonly items: readonly unknown[];
  /** Binary resources, base64-encoded for JSON transport. */
  readonly resources: Readonly<Record<string, string>>;
}

export type AnnotationBundleValidation =
  | { readonly ok: true; readonly bundle: SavedAnnotationBundle }
  | { readonly ok: false; readonly reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validate a saved annotation envelope.
 *
 * The shape is our own: the viewer's bundle holds `Uint8Array` resources, so
 * they are base64 strings on the wire and rebuilt on load. Every field is
 * bounded; an oversized or malformed layer is rejected, never truncated.
 */
export function validateAnnotationEnvelope(value: unknown): AnnotationBundleValidation {
  if (!isRecord(value)) return { ok: false, reason: "not_an_object" };
  if (value.format !== "embedpdf/annotations") return { ok: false, reason: "unknown_format" };
  if (value.version !== 1) return { ok: false, reason: "unknown_version" };
  if (!Array.isArray(value.pages) || value.pages.length > MAX_PAGES) {
    return { ok: false, reason: "invalid_pages" };
  }
  if (!Array.isArray(value.items) || value.items.length > MAX_ITEMS) {
    return { ok: false, reason: "invalid_items" };
  }
  if (!isRecord(value.resources)) return { ok: false, reason: "invalid_resources" };
  const resources: Record<string, string> = {};
  const entries = Object.entries(value.resources);
  if (entries.length > MAX_RESOURCES) return { ok: false, reason: "too_many_resources" };
  for (const [key, resource] of entries) {
    if (typeof resource !== "string" || resource.length > MAX_RESOURCE_CHARS) {
      return { ok: false, reason: "invalid_resource" };
    }
    if (!BASE64.test(resource)) return { ok: false, reason: "invalid_resource_encoding" };
    resources[key] = resource;
  }
  const bundle: SavedAnnotationBundle = {
    format: "embedpdf/annotations",
    version: 1,
    pages: value.pages,
    items: value.items,
    resources,
  };
  let serialized: string;
  try {
    serialized = JSON.stringify(bundle);
  } catch {
    // A cyclic or absurdly deep value is not storable JSON.
    return { ok: false, reason: "bundle_not_serializable" };
  }
  if (serialized.length > MAX_BUNDLE_CHARS) {
    return { ok: false, reason: "bundle_too_large" };
  }
  return { ok: true, bundle };
}

async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "application/json") return null;
  const bytes = await readBoundedBody(request, MAX_BODY_BYTES);
  if (!bytes) return null;
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

export async function handleAgentAnnotationsRequest(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") {
    return privateResponse(405, "method_not_allowed", "Use GET or POST.");
  }
  const browserOrigin = configuredBrowserOrigin();
  if (!browserOrigin) {
    return privateResponse(503, "auth_not_configured", "Authentication is not configured.");
  }
  if (!hasTrustedBrowserOrigin(request, browserOrigin)) {
    return privateResponse(403, "invalid_origin", "The request origin is not trusted.");
  }
  let actor;
  try {
    actor = await resolveAuthenticatedEveActor(new Headers(request.headers));
  } catch {
    return privateResponse(503, "identity_unavailable", "Identity verification is unavailable.");
  }
  if (!actor) return privateResponse(401, "authentication_required", "Sign in to continue.");
  if (!actor.emailVerified) {
    return privateResponse(403, "email_verification_required", "Verify your email address.");
  }

  if (request.method === "GET") {
    const chunkId = new URL(request.url).searchParams.get("chunk") ?? "";
    const identity = await resolveDocumentIdentity(chunkId).catch(() => null);
    if (!identity) {
      return privateResponse(404, "document_not_found", "No source document for this passage.");
    }
    const [layer] = await db
      .select({
        bundle: retrievalAnnotationLayers.bundle,
        baseSha256: retrievalAnnotationLayers.baseSha256,
        updatedAt: retrievalAnnotationLayers.updatedAt,
      })
      .from(retrievalAnnotationLayers)
      .where(
        and(
          eq(retrievalAnnotationLayers.userId, actor.userId),
          eq(retrievalAnnotationLayers.artifactId, identity.artifactId),
        ),
      )
      .limit(1);
    return Response.json(
      {
        layer: layer
          ? {
              ...layer,
              // A layer made on another version of the document is not
              // restored: its geometry may no longer point at the same text.
              stale: layer.baseSha256 !== null && layer.baseSha256 !== identity.contentSha256,
            }
          : null,
      },
      { headers: { "Cache-Control": "private, no-store", Vary: "Cookie, Origin" } },
    );
  }

  const body = await readJsonBody(request);
  if (!body) return privateResponse(400, "invalid_json", "Expected a JSON object.");
  const chunkId = typeof body.chunkId === "string" ? body.chunkId : "";
  const identity = await resolveDocumentIdentity(chunkId).catch(() => null);
  if (!identity) {
    return privateResponse(404, "document_not_found", "No source document for this passage.");
  }
  const validation = validateAnnotationEnvelope(body.bundle);
  if (!validation.ok) {
    return privateResponse(
      422,
      "invalid_annotations",
      `The annotations are invalid (${validation.reason}).`,
    );
  }
  // The base version is the server's current document hash, never a client
  // claim: a layer can then be recognized as stale on the next read.
  const baseSha256 = identity.contentSha256;
  const now = new Date();
  await db
    .insert(retrievalAnnotationLayers)
    .values({
      userId: actor.userId,
      artifactId: identity.artifactId,
      chunkId: identity.chunkId,
      documentId: identity.documentId,
      baseSha256,
      bundle: validation.bundle,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [retrievalAnnotationLayers.userId, retrievalAnnotationLayers.artifactId],
      set: {
        chunkId: identity.chunkId,
        documentId: identity.documentId,
        baseSha256,
        bundle: validation.bundle,
        updatedAt: now,
      },
    });
  return Response.json(
    { saved: true, items: validation.bundle.items.length },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
