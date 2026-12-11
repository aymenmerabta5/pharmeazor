import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";

import { retrievalDocumentVersions } from "@repo/database/retrieval";

import {
  handleDocumentVersionsRequest,
  type DocumentVersionsDependencies,
  type DocumentVersionsResponse,
  type VersionPage,
  type VersionRow,
} from "../src/retrieval/document-versions-http";
import {
  archiveAndUpsertDocument,
  documentWriteStore,
  type DocumentVersionRecord,
  type StoredDocument,
  type VersionedDocument,
} from "../src/workers/retrieval/document-versions";

/**
 * The document-versions flow end to end, without a database.
 *
 * 1. The first import of a notice creates its live row and no history.
 * 2. A re-import with changed content archives the outgoing row first, under
 *    its own content hash, before the live row is replaced.
 * 3. The versions HTTP handler, with the store injected over the same
 *    in-memory archive, serves the live text plus the superseded snapshot and
 *    the hash that superseded it.
 * 4. The panel diffs each archived snapshot against the live text line by
 *    line; the changed line is the only line on either side that differs.
 */

const ARTIFACT = "MED013__SRC_ANPP__RCP";
const DOCUMENT = "MED013__SRC_ANPP__DOC001";
const CHUNK = `${DOCUMENT}__smpc#posologie-0#0`;
const V1_TEXT =
  "# Posologie\n\nDosage: 500 mg.\n\n# Contre-indications\n\nInsuffisance hépatique sévère.\n";
const V2_TEXT =
  "# Posologie\n\nDosage: 1000 mg.\n\n# Contre-indications\n\nInsuffisance hépatique sévère.\n";
const V1_HASH = createHash("sha256").update(V1_TEXT).digest("hex");
const V2_HASH = createHash("sha256").update(V2_TEXT).digest("hex");
const V2_UPDATED_AT = new Date("2026-12-10T00:00:00.000Z");

function storedDocument(overrides: Partial<StoredDocument> = {}): StoredDocument {
  return {
    artifactId: ARTIFACT,
    documentId: DOCUMENT,
    sourceId: "SRC_ANPP",
    sourceName: "ANPP",
    authorityLevel: 1,
    title: "RCP AMOXIL",
    sourceUrls: ["https://example.test/rcp"],
    publicationDate: new Date("2024-01-02T00:00:00.000Z"),
    collectedAt: new Date("2026-12-04T10:00:00.000Z"),
    revisionDate: new Date("2024-06-01T00:00:00.000Z"),
    contentSha256: V1_HASH,
    contentMarkdown: V1_TEXT,
    metadata: { artifact_type: "document" },
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    ...overrides,
  };
}

interface MemoryStore {
  live: StoredDocument | undefined;
  versions: DocumentVersionRecord[];
}

/** The drizzle calls `documentWriteStore` issues, applied to plain objects. */
function memoryTransaction(state: MemoryStore) {
  return {
    // The writer takes a transaction-scoped advisory lock before reading the
    // live row; a single-threaded memory store needs no lock.
    execute: async () => {},
    select() {
      return {
        from() {
          return {
            where() {
              return {
                limit: async () => (state.live ? [state.live] : []),
              };
            },
          };
        },
      };
    },
    insert(table: unknown) {
      return {
        values(value: DocumentVersionRecord) {
          return {
            onConflictDoUpdate: async (conflict: {
              set: { supersededBySha256: string; supersededAt: Date };
            }) => {
              if (table !== retrievalDocumentVersions) return;
              const existing = state.versions.findIndex(
                (version) =>
                  version.artifactId === value.artifactId &&
                  version.contentSha256 === value.contentSha256,
              );
              if (existing >= 0) {
                state.versions[existing] = { ...state.versions[existing]!, ...conflict.set };
              } else {
                state.versions.push({ ...value });
              }
            },
          };
        },
      };
    },
  } as unknown as Parameters<typeof documentWriteStore>[0];
}

/** One import through the shared archive-then-upsert writer. */
async function importDocument(
  state: MemoryStore,
  next: StoredDocument,
): Promise<DocumentVersionRecord | null> {
  const incoming: VersionedDocument = {
    artifactId: next.artifactId,
    documentId: next.documentId,
    contentSha256: next.contentSha256,
    publicationDate: next.publicationDate,
    collectedAt: next.collectedAt,
    revisionDate: next.revisionDate,
    updatedAt: next.updatedAt,
  };
  return archiveAndUpsertDocument(
    documentWriteStore(memoryTransaction(state), async () => {
      state.live = next;
    }),
    incoming,
  );
}

/** The route with its database reads replaced by the in-memory store. */
function dependencies(state: MemoryStore): DocumentVersionsDependencies {
  return {
    resolveActor: async () => ({ userId: "user-1", emailVerified: true }) as never,
    browserOrigin: () => "https://app.example.test",
    trustsOrigin: () => true,
    resolveIdentity: async (chunkId) => {
      const live = state.live;
      if (!live || chunkId !== CHUNK) return null;
      return {
        chunkId,
        artifactId: live.artifactId,
        documentId: live.documentId,
        title: live.title,
        sourceId: live.sourceId,
        sourceName: live.sourceName,
        authorityLevel: live.authorityLevel,
        contentSha256: live.contentSha256,
        externalUrl: null,
        rawPath: null,
        fileName: "rcp.md",
        contentType: "text/markdown",
        contentMarkdown: live.contentMarkdown,
      };
    },
    readLiveDocument: async () =>
      state.live
        ? {
            publicationDate: state.live.publicationDate,
            collectedAt: state.live.collectedAt,
            revisionDate: state.live.revisionDate,
            updatedAt: state.live.updatedAt,
          }
        : null,
    readVersions: async (artifactId) => {
      const rows: VersionRow[] = state.versions
        .filter((version) => version.artifactId === artifactId)
        .sort((left, right) => right.supersededAt.getTime() - left.supersededAt.getTime())
        .map((version) => ({
          versionId: version.versionId,
          artifactId: version.artifactId,
          documentId: version.documentId,
          contentSha256: version.contentSha256,
          supersededBySha256: version.supersededBySha256,
          publicationDate: version.publicationDate,
          collectedAt: version.collectedAt,
          revisionDate: version.revisionDate,
          supersededAt: version.supersededAt,
          snapshot: version.snapshot,
        }));
      return { rows, total: rows.length } satisfies VersionPage;
    },
  };
}

function versionsRequest(): Request {
  return new Request(
    `https://app.example.test/api/agent/documents/versions?chunk=${encodeURIComponent(CHUNK)}`,
  );
}

describe("document versions flow", () => {
  it("archives v1 on the v2 re-import and serves the changed text to the panel", async () => {
    const state: MemoryStore = { live: undefined, versions: [] };

    // v1: a first import has nothing to archive.
    expect(await importDocument(state, storedDocument())).toBeNull();
    expect(state.versions).toHaveLength(0);

    // v2: the dosage changed, so v1 is archived under its own hash first.
    const archived = await importDocument(
      state,
      storedDocument({
        contentSha256: V2_HASH,
        contentMarkdown: V2_TEXT,
        updatedAt: V2_UPDATED_AT,
      }),
    );

    expect(archived).toMatchObject({
      versionId: `${ARTIFACT}:${V1_HASH}`,
      artifactId: ARTIFACT,
      documentId: DOCUMENT,
      contentSha256: V1_HASH,
      supersededBySha256: V2_HASH,
      supersededAt: V2_UPDATED_AT,
    });
    expect(archived?.snapshot).toMatchObject({
      contentSha256: V1_HASH,
      contentMarkdown: V1_TEXT,
    });
    expect(state.live?.contentSha256).toBe(V2_HASH);
    expect(state.live?.contentMarkdown).toBe(V2_TEXT);

    // The route reads the same store: live v2 plus the archived v1.
    const response = await handleDocumentVersionsRequest(versionsRequest(), dependencies(state));
    const payload = (await response.json()) as DocumentVersionsResponse;

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(payload.current.contentSha256).toBe(V2_HASH);
    expect(payload.current.contentMarkdown).toBe(V2_TEXT);
    expect(payload.versions).toHaveLength(1);
    expect(payload.versions[0]?.contentSha256).toBe(V1_HASH);
    expect(payload.versions[0]?.supersededBySha256).toBe(V2_HASH);
    expect(payload.versions[0]?.contentMarkdown).toBe(V1_TEXT);
    expect(payload.total).toBe(1);
    expect(payload.truncated).toBe(false);

    // The panel diffs the snapshot against the live text, line by line. Every
    // other line is shared, so any correct line diff shows exactly one
    // removal and one addition: the changed dosage.
    const before = payload.versions[0]!.contentMarkdown.split("\n");
    const after = payload.current.contentMarkdown.split("\n");
    expect(before.filter((line) => !after.includes(line))).toEqual(["Dosage: 500 mg."]);
    expect(after.filter((line) => !before.includes(line))).toEqual(["Dosage: 1000 mg."]);
  });

  it("keeps a same-content re-import out of the history", async () => {
    const state: MemoryStore = { live: undefined, versions: [] };

    await importDocument(state, storedDocument());
    const archived = await importDocument(
      state,
      storedDocument({ updatedAt: new Date("2026-12-11T00:00:00.000Z") }),
    );

    expect(archived).toBeNull();
    expect(state.versions).toHaveLength(0);
    expect(state.live?.contentSha256).toBe(V1_HASH);
  });
});
