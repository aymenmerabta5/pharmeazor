import { describe, expect, it } from "bun:test";

import { retrievalDocumentVersions } from "@repo/database/retrieval";
import { sha256 } from "@repo/modules/retrieval/hash";

import {
  archiveAndUpsertDocument,
  documentDeletionRecord,
  documentWriteStore,
  verifiedContentSha256,
  type DocumentVersionRecord,
  type StoredDocument,
  type VersionedDocument,
} from "../src/workers/retrieval/document-versions";

/**
 * `retrieval:ingest` and `retrieval:import:documents` share one writer. These
 * tests run that writer against an in-memory transaction: the archive insert
 * and the live-row upsert are the exact drizzle calls the helper issues, so a
 * changed content hash must land the previous snapshot in
 * `retrieval_document_versions` before the new row replaces it.
 */

const OLD_HASH = "c".repeat(64);
const NEW_HASH = "b".repeat(64);

function stored(overrides: Partial<StoredDocument> = {}): StoredDocument {
  return {
    artifactId: "MED013__SRC_ANPP__RCP",
    documentId: "MED013__SRC_ANPP__DOC001",
    sourceId: "SRC_ANPP",
    sourceName: "ANPP",
    authorityLevel: 1,
    title: "RCP AMOXIL",
    sourceUrls: ["https://example.test/rcp"],
    publicationDate: new Date("2024-01-02T00:00:00.000Z"),
    collectedAt: new Date("2026-12-04T10:00:00.000Z"),
    revisionDate: new Date("2024-06-01T00:00:00.000Z"),
    contentSha256: OLD_HASH,
    contentMarkdown: "# Old\n",
    metadata: { artifact_type: "document" },
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    ...overrides,
  };
}

function incoming(overrides: Partial<VersionedDocument> = {}): VersionedDocument {
  return {
    artifactId: "MED013__SRC_ANPP__RCP",
    documentId: "MED013__SRC_ANPP__DOC001",
    contentSha256: NEW_HASH,
    publicationDate: new Date("2024-01-02T00:00:00.000Z"),
    collectedAt: new Date("2026-12-04T10:00:00.000Z"),
    revisionDate: new Date("2024-06-01T00:00:00.000Z"),
    updatedAt: new Date("2026-12-10T00:00:00.000Z"),
    ...overrides,
  };
}

interface FakeState {
  live: StoredDocument | undefined;
  versions: DocumentVersionRecord[];
  upserts: VersionedDocument[];
  operations: string[];
}

function fakeTransaction(state: FakeState) {
  const transaction = {
    execute: async () => {
      state.operations.push("lock");
    },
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
            onConflictDoUpdate: async () => {
              if (table === retrievalDocumentVersions) {
                state.operations.push("archive");
                state.versions.push(value);
              }
            },
          };
        },
      };
    },
  };
  return transaction as unknown as Parameters<typeof documentWriteStore>[0];
}

function ingestWriter(state: FakeState, next: VersionedDocument) {
  return documentWriteStore(fakeTransaction(state), async () => {
    state.operations.push("upsert");
    state.upserts.push(next);
    state.live = { ...stored(), ...next };
  });
}

describe("shared document writer", () => {
  it("archives the previous snapshot before the ingest upserts a changed document", async () => {
    const state: FakeState = {
      live: stored(),
      versions: [],
      upserts: [],
      operations: [],
    };
    const next = incoming();

    const archived = await archiveAndUpsertDocument(ingestWriter(state, next), next);

    expect(archived).toMatchObject({
      versionId: `MED013__SRC_ANPP__RCP:${OLD_HASH}`,
      artifactId: "MED013__SRC_ANPP__RCP",
      contentSha256: OLD_HASH,
      supersededBySha256: NEW_HASH,
      supersededAt: new Date("2026-12-10T00:00:00.000Z"),
    });
    expect(archived?.snapshot).toMatchObject({
      contentSha256: OLD_HASH,
      contentMarkdown: "# Old\n",
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    expect(state.versions).toHaveLength(1);
    expect(state.upserts).toEqual([next]);
    expect(state.live?.contentSha256).toBe(NEW_HASH);
    // The per-artifact lock is taken first, then the archive commits before
    // the live row is replaced, never after.
    expect(state.operations).toEqual(["lock", "archive", "upsert"]);
  });

  it("keeps a same-hash rewrite as a plain upsert with no version", async () => {
    const state: FakeState = {
      live: stored({ contentSha256: NEW_HASH }),
      versions: [],
      upserts: [],
      operations: [],
    };
    const next = incoming();

    const archived = await archiveAndUpsertDocument(ingestWriter(state, next), next);

    expect(archived).toBeNull();
    expect(state.versions).toHaveLength(0);
    expect(state.upserts).toEqual([next]);
    expect(state.operations).toEqual(["lock", "upsert"]);
  });

  it("archives nothing on the first ingest of an artifact", async () => {
    const state: FakeState = { live: undefined, versions: [], upserts: [], operations: [] };
    const next = incoming();

    const archived = await archiveAndUpsertDocument(ingestWriter(state, next), next);

    expect(archived).toBeNull();
    expect(state.versions).toHaveLength(0);
    expect(state.operations).toEqual(["lock", "upsert"]);
  });

  it("archives a tombstone with no successor when a document is pruned", () => {
    const tombstone = documentDeletionRecord(stored(), new Date("2026-12-11T00:00:00.000Z"));

    expect(tombstone).toMatchObject({
      versionId: `MED013__SRC_ANPP__RCP:${OLD_HASH}`,
      contentSha256: OLD_HASH,
      supersededBySha256: null,
      supersededAt: new Date("2026-12-11T00:00:00.000Z"),
    });
    expect(tombstone.snapshot).toMatchObject({ contentMarkdown: "# Old\n" });
  });

  it("stores the hash of the Markdown actually written", () => {
    const content = "# Body\n";
    const actual = sha256(content);

    expect(verifiedContentSha256("artifact", null, content)).toBe(actual);
    expect(verifiedContentSha256("artifact", actual, content)).toBe(actual);
    expect(() => verifiedContentSha256("artifact", "d".repeat(64), content)).toThrow(
      /declares content_sha256/,
    );
  });
});
