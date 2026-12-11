/**
 * Shared document-version bookkeeping for the retrieval writers.
 *
 * `retrieval_documents` keeps one live row per artifact, so every writer that
 * replaces that row must archive the outgoing snapshot first. Both
 * `retrieval:ingest` and `retrieval:import:documents` write through
 * `archiveAndUpsertDocument`, so a changed document cannot be overwritten
 * silently by one path while the other archives it.
 *
 * Versioning policy: a version is keyed by `(artifact_id, content_sha256)`, so
 * only a change of stored content is archived. A same-content metadata
 * correction (title, URL, dates, extraction provenance) updates the live row
 * in place and is not versioned; the metadata is derived from the source
 * registry and can be regenerated. Writers must hash the Markdown they
 * actually store, never trust a manifest hash blindly.
 */
import { eq, sql } from "drizzle-orm";

import { db } from "@repo/database";
import { retrievalDocuments, retrievalDocumentVersions } from "@repo/database/retrieval";
import { sha256 } from "@repo/modules/retrieval/hash";

/** The live-row fields a version snapshot needs; a full drizzle row satisfies it. */
export interface StoredDocument {
  readonly artifactId: string;
  readonly documentId: string;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly authorityLevel: number;
  readonly title: string;
  readonly sourceUrls: readonly string[];
  readonly publicationDate: Date | null;
  readonly collectedAt: Date | null;
  readonly revisionDate: Date | null;
  readonly contentSha256: string;
  readonly contentMarkdown: string;
  readonly metadata: unknown;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** The incoming live row, as far as versioning is concerned. */
export interface VersionedDocument {
  readonly artifactId: string;
  readonly documentId: string;
  readonly contentSha256: string;
  readonly publicationDate: Date | null;
  readonly collectedAt: Date | null;
  readonly revisionDate: Date | null;
  readonly updatedAt: Date;
}

/** The archived snapshot of a live document row that a new version replaces. */
export interface DocumentVersionRecord {
  readonly versionId: string;
  readonly artifactId: string;
  readonly documentId: string;
  readonly contentSha256: string;
  /** The hash that replaced this snapshot, or null when the document was pruned. */
  readonly supersededBySha256: string | null;
  readonly publicationDate: Date | null;
  readonly collectedAt: Date | null;
  readonly revisionDate: Date | null;
  readonly snapshot: Record<string, unknown>;
  readonly supersededAt: Date;
}

/** The database operations the archive-then-upsert sequence needs. */
export interface DocumentVersionStore {
  findCurrent(artifactId: string): Promise<StoredDocument | undefined>;
  saveVersion(version: DocumentVersionRecord): Promise<void>;
  saveDocument(): Promise<void>;
}

/**
 * The content hash that must be stored beside a document.
 *
 * A manifest hash is a claim about a file the writer has not read yet; trusting
 * it lets a stale manifest label different content and defeats versioning. The
 * Markdown that is actually stored is hashed, and a declared hash that
 * disagrees stops the write instead of being indexed.
 */
export function verifiedContentSha256(
  artifactId: string,
  declared: string | null,
  contentMarkdown: string,
): string {
  const actual = sha256(contentMarkdown);
  if (declared && declared !== actual) {
    throw new Error(
      `Manifest row ${artifactId} declares content_sha256 ${declared} but the stored Markdown hashes to ${actual}; refresh the corpus instead of indexing stale text`,
    );
  }
  return actual;
}

function snapshotRecord(
  previous: StoredDocument,
  supersededBySha256: string | null,
  supersededAt: Date,
): DocumentVersionRecord {
  return {
    versionId: `${previous.artifactId}:${previous.contentSha256}`,
    artifactId: previous.artifactId,
    documentId: previous.documentId,
    contentSha256: previous.contentSha256,
    supersededBySha256,
    publicationDate: previous.publicationDate,
    collectedAt: previous.collectedAt,
    revisionDate: previous.revisionDate,
    snapshot: {
      artifactId: previous.artifactId,
      documentId: previous.documentId,
      sourceId: previous.sourceId,
      sourceName: previous.sourceName,
      authorityLevel: previous.authorityLevel,
      title: previous.title,
      sourceUrls: [...previous.sourceUrls],
      publicationDate: previous.publicationDate?.toISOString() ?? null,
      collectedAt: previous.collectedAt?.toISOString() ?? null,
      revisionDate: previous.revisionDate?.toISOString() ?? null,
      contentSha256: previous.contentSha256,
      contentMarkdown: previous.contentMarkdown,
      metadata: previous.metadata,
      createdAt: previous.createdAt.toISOString(),
      updatedAt: previous.updatedAt.toISOString(),
    },
    supersededAt,
  };
}

/**
 * The archived snapshot of a live document row that a new version replaces.
 *
 * A rewrite with the same content hash is not a version: it returns null.
 */
export function documentVersionRecord(
  previous: StoredDocument,
  next: VersionedDocument,
): DocumentVersionRecord | null {
  if (previous.contentSha256 === next.contentSha256) return null;
  return snapshotRecord(previous, next.contentSha256, next.updatedAt);
}

/** The archived snapshot of a live document row that is being pruned. */
export function documentDeletionRecord(
  previous: StoredDocument,
  deletedAt: Date,
): DocumentVersionRecord {
  return snapshotRecord(previous, null, deletedAt);
}

/**
 * Archive the outgoing snapshot, when the content changed, before replacing
 * the live row. Both writes belong to the caller's transaction, so a crash can
 * never leave the previous version archived but the live row unchanged, or the
 * reverse.
 */
export async function archiveAndUpsertDocument(
  store: DocumentVersionStore,
  next: VersionedDocument,
): Promise<DocumentVersionRecord | null> {
  const previous = await store.findCurrent(next.artifactId);
  const version = previous ? documentVersionRecord(previous, next) : null;
  if (version) await store.saveVersion(version);
  await store.saveDocument();
  return version;
}

export type RetrievalTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Serialize writers of one artifact for the rest of the transaction.
 *
 * `SELECT ... FOR UPDATE` cannot lock a row that does not exist yet, so the
 * advisory lock covers the first insert as well as later replacements.
 */
export async function lockArtifact(
  transaction: RetrievalTransaction,
  artifactId: string,
): Promise<void> {
  await transaction.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${artifactId}))`);
}

/**
 * Insert one superseded snapshot.
 *
 * The unique (artifact, hash) index dedupes the archive; a later write updates
 * who superseded it, so a reverted content hash cannot keep a stale successor.
 */
export async function saveDocumentVersion(
  transaction: RetrievalTransaction,
  version: DocumentVersionRecord,
): Promise<void> {
  await transaction
    .insert(retrievalDocumentVersions)
    .values(version)
    .onConflictDoUpdate({
      target: [retrievalDocumentVersions.artifactId, retrievalDocumentVersions.contentSha256],
      set: {
        supersededBySha256: version.supersededBySha256,
        supersededAt: version.supersededAt,
      },
    });
}

/**
 * Bind the shared sequence to a retrieval transaction.
 *
 * The live-row upsert stays a caller callback because each writer sets its own
 * columns, but the previous-row read and the version insert are shared.
 */
export function documentWriteStore(
  transaction: RetrievalTransaction,
  upsertDocument: () => Promise<void>,
): DocumentVersionStore {
  return {
    findCurrent: async (artifactId) => {
      // Without the lock two writers read the same previous row and the second
      // overwrite is never archived.
      await lockArtifact(transaction, artifactId);
      const [previous] = await transaction
        .select()
        .from(retrievalDocuments)
        .where(eq(retrievalDocuments.artifactId, artifactId))
        .limit(1);
      return previous;
    },
    saveVersion: async (version) => {
      await saveDocumentVersion(transaction, version);
    },
    saveDocument: upsertDocument,
  };
}
