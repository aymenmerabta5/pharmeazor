import "server-only";
import { count, desc, eq } from "drizzle-orm";

import { db } from "@repo/database";
import { retrievalDocumentVersions, retrievalDocuments } from "@repo/database/retrieval";
import {
  resolveDocumentIdentity,
  type SourceDocumentDescriptor,
} from "../adapters/retrieval/source-documents";
import { resolveAuthenticatedEveActor, type AuthenticatedEveActor } from "../harness/actor";
import { configuredBrowserOrigin, hasTrustedBrowserOrigin } from "../harness/policy";
import { privateResponse } from "../harness/upstream";

/**
 * Read the superseded versions of one source document.
 *
 * `retrieval_documents` keeps one live row per artifact; every re-import whose
 * content changed archives the outgoing row in `retrieval_document_versions`.
 * This route makes that history readable by the reader who is already allowed
 * to open the document: the caller names a chunk id, and the artifact is
 * resolved server-side through the same chain as the document route. No path,
 * URL or owner ever crosses the wire, and the response is private.
 *
 * Read-only by construction: only GET is accepted, and the handler never
 * writes.
 */

/** Longest markdown returned per document/version; the flag says when cut. */
const MAX_CONTENT_CHARS = 200_000;
/** Newest versions returned in one response. */
const MAX_VERSIONS = 20;

/** The archived columns the panel renders; the snapshot stays bounded by the route. */
export interface VersionRow {
  readonly versionId: string;
  readonly artifactId: string;
  readonly documentId: string;
  readonly contentSha256: string;
  readonly supersededBySha256: string | null;
  readonly publicationDate: Date | null;
  readonly collectedAt: Date | null;
  readonly revisionDate: Date | null;
  readonly supersededAt: Date;
  readonly snapshot: unknown;
}

/** One page of history plus the full count, so `truncated` is a real comparison. */
export interface VersionPage {
  readonly rows: readonly VersionRow[];
  readonly total: number;
}

/** The live document's dates, which the identity lookup does not carry. */
export interface LiveDocumentMetadata {
  readonly publicationDate: Date | null;
  readonly collectedAt: Date | null;
  readonly revisionDate: Date | null;
  readonly updatedAt: Date | null;
}

export interface DocumentVersionsDependencies {
  readonly resolveActor?: (headers: Headers) => Promise<AuthenticatedEveActor | null>;
  readonly browserOrigin?: () => string | null;
  readonly trustsOrigin?: (request: Request, origin: string) => boolean;
  readonly resolveIdentity?: (chunkId: string) => Promise<SourceDocumentDescriptor | null>;
  readonly readLiveDocument?: (artifactId: string) => Promise<LiveDocumentMetadata | null>;
  readonly readVersions?: (artifactId: string) => Promise<VersionPage>;
}

/**
 * The versions response.
 *
 * Regulator dates (`publicationDate`, `collectedAt`, `revisionDate`) are
 * `YYYY-MM-DD`, the same shape the retrieval wire uses; event timestamps
 * (`supersededAt`, `updatedAt`) are full ISO. `truncated` is set per document
 * and for the page, so the panel never presents a partial history as complete.
 */
export interface DocumentVersionsResponse {
  readonly ok: true;
  readonly artifactId: string;
  readonly documentId: string;
  readonly current: {
    readonly contentSha256: string;
    readonly title: string;
    readonly publicationDate: string | null;
    readonly collectedAt: string | null;
    readonly revisionDate: string | null;
    readonly updatedAt: string | null;
    readonly contentMarkdown: string;
    readonly truncated: boolean;
  };
  readonly versions: readonly {
    readonly versionId: string;
    readonly artifactId: string;
    readonly documentId: string;
    readonly contentSha256: string;
    readonly supersededBySha256: string | null;
    readonly publicationDate: string | null;
    readonly collectedAt: string | null;
    readonly revisionDate: string | null;
    readonly supersededAt: string | null;
    readonly title: string;
    readonly contentMarkdown: string;
    readonly truncated: boolean;
  }[];
  readonly total: number;
  readonly truncated: boolean;
}

function boundedContent(markdown: string): { content: string; truncated: boolean } {
  if (markdown.length <= MAX_CONTENT_CHARS) return { content: markdown, truncated: false };
  return { content: markdown.slice(0, MAX_CONTENT_CHARS), truncated: true };
}

function snapshotField(snapshot: unknown, key: string): unknown {
  if (typeof snapshot !== "object" || snapshot === null || Array.isArray(snapshot))
    return undefined;
  return (snapshot as Record<string, unknown>)[key];
}

function snapshotString(snapshot: unknown, key: string): string {
  const value = snapshotField(snapshot, key);
  return typeof value === "string" ? value : "";
}

/** A regulator date: the calendar day, never a time the source did not state. */
function dateOnly(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

/** An event time: the full instant, because "when" is the whole point. */
function isoTimestamp(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

async function readLiveDocumentFromStore(artifactId: string): Promise<LiveDocumentMetadata | null> {
  const [document] = await db
    .select({
      publicationDate: retrievalDocuments.publicationDate,
      collectedAt: retrievalDocuments.collectedAt,
      revisionDate: retrievalDocuments.revisionDate,
      updatedAt: retrievalDocuments.updatedAt,
    })
    .from(retrievalDocuments)
    .where(eq(retrievalDocuments.artifactId, artifactId))
    .limit(1);
  return document ?? null;
}

async function readVersionsFromStore(artifactId: string): Promise<VersionPage> {
  const where = eq(retrievalDocumentVersions.artifactId, artifactId);
  const [rows, totals] = await Promise.all([
    db
      .select({
        versionId: retrievalDocumentVersions.versionId,
        artifactId: retrievalDocumentVersions.artifactId,
        documentId: retrievalDocumentVersions.documentId,
        contentSha256: retrievalDocumentVersions.contentSha256,
        supersededBySha256: retrievalDocumentVersions.supersededBySha256,
        publicationDate: retrievalDocumentVersions.publicationDate,
        collectedAt: retrievalDocumentVersions.collectedAt,
        revisionDate: retrievalDocumentVersions.revisionDate,
        supersededAt: retrievalDocumentVersions.supersededAt,
        snapshot: retrievalDocumentVersions.snapshot,
      })
      .from(retrievalDocumentVersions)
      .where(where)
      .orderBy(desc(retrievalDocumentVersions.supersededAt))
      .limit(MAX_VERSIONS),
    db.select({ total: count() }).from(retrievalDocumentVersions).where(where),
  ]);
  return { rows, total: totals[0]?.total ?? rows.length };
}

export async function handleDocumentVersionsRequest(
  request: Request,
  dependencies: DocumentVersionsDependencies = {},
): Promise<Response> {
  const resolveActor = dependencies.resolveActor ?? resolveAuthenticatedEveActor;
  const browserOrigin = dependencies.browserOrigin ?? configuredBrowserOrigin;
  const trustsOrigin = dependencies.trustsOrigin ?? hasTrustedBrowserOrigin;
  const resolveIdentity = dependencies.resolveIdentity ?? resolveDocumentIdentity;
  const readLiveDocument = dependencies.readLiveDocument ?? readLiveDocumentFromStore;
  const readVersions = dependencies.readVersions ?? readVersionsFromStore;

  if (request.method !== "GET") {
    return privateResponse(405, "method_not_allowed", "Use GET.");
  }
  const origin = browserOrigin();
  if (!origin) {
    return privateResponse(503, "auth_not_configured", "Authentication is not configured.");
  }
  if (!trustsOrigin(request, origin)) {
    return privateResponse(403, "invalid_origin", "The request origin is not trusted.");
  }
  let actor: AuthenticatedEveActor | null;
  try {
    actor = await resolveActor(new Headers(request.headers));
  } catch {
    return privateResponse(503, "identity_unavailable", "Identity verification is unavailable.");
  }
  if (!actor) return privateResponse(401, "authentication_required", "Sign in to continue.");
  if (!actor.emailVerified) {
    return privateResponse(403, "email_verification_required", "Verify your email address.");
  }

  const chunkId = new URL(request.url).searchParams.get("chunk") ?? "";
  const identity = await resolveIdentity(chunkId).catch(() => null);
  if (!identity) {
    return privateResponse(404, "document_not_found", "No source document for this passage.");
  }

  let page: VersionPage;
  let live: LiveDocumentMetadata | null;
  try {
    [page, live] = await Promise.all([
      readVersions(identity.artifactId),
      readLiveDocument(identity.artifactId),
    ]);
  } catch {
    return privateResponse(503, "versions_unavailable", "The version history is unavailable.");
  }

  const currentContent = boundedContent(identity.contentMarkdown);
  const body: DocumentVersionsResponse = {
    ok: true,
    artifactId: identity.artifactId,
    documentId: identity.documentId ?? identity.artifactId,
    current: {
      contentSha256: identity.contentSha256,
      title: identity.title,
      publicationDate: dateOnly(live?.publicationDate ?? null),
      collectedAt: dateOnly(live?.collectedAt ?? null),
      revisionDate: dateOnly(live?.revisionDate ?? null),
      updatedAt: isoTimestamp(live?.updatedAt ?? null),
      contentMarkdown: currentContent.content,
      truncated: currentContent.truncated,
    },
    versions: page.rows.map((row) => {
      const snapshot = row.snapshot;
      const content = boundedContent(snapshotString(snapshot, "contentMarkdown"));
      return {
        versionId: row.versionId,
        artifactId: row.artifactId,
        documentId: row.documentId,
        contentSha256: row.contentSha256,
        supersededBySha256: row.supersededBySha256,
        publicationDate: dateOnly(row.publicationDate),
        collectedAt: dateOnly(row.collectedAt),
        revisionDate: dateOnly(row.revisionDate),
        supersededAt: isoTimestamp(row.supersededAt),
        title: snapshotString(snapshot, "title"),
        contentMarkdown: content.content,
        truncated: content.truncated,
      };
    }),
    total: page.total,
    truncated: page.total > page.rows.length,
  };
  return Response.json(body, {
    headers: { "Cache-Control": "private, no-store", Vary: "Cookie, Origin" },
  });
}
