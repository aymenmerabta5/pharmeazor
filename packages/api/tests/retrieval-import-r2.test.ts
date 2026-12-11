import { describe, expect, it } from "bun:test";

import {
  assertImportPreconditions,
  type DatabaseSummary,
} from "../src/workers/retrieval/import-r2";

/**
 * `retrieval:import:r2` promises to fail before writing when the database
 * would mix embedding spaces. The pre-check runs on the read-back summary, so
 * it is unit-tested here without PostgreSQL.
 */
const ARTIFACT = { model: "BAAI/bge-m3", revision: "5617a9f6" } as const;

function summary(overrides: Partial<DatabaseSummary> = {}): DatabaseSummary {
  return {
    documents: 1,
    chunks: 0,
    terms: 0,
    missingVectors: 0,
    orphanChunks: 0,
    spaces: [],
    index: [],
    ...overrides,
  };
}

describe("import-r2 pre-check", () => {
  it("allows an empty index", () => {
    expect(() => assertImportPreconditions(summary(), ARTIFACT, { rebuild: false })).not.toThrow();
  });

  it("allows the index that already matches the artifact", () => {
    expect(() =>
      assertImportPreconditions(
        summary({
          chunks: 120,
          spaces: [
            { embedding_model: ARTIFACT.model, embedding_revision: ARTIFACT.revision, chunks: 120 },
          ],
        }),
        ARTIFACT,
        { rebuild: false },
      ),
    ).not.toThrow();
  });

  it("rejects a different revision before the write", () => {
    expect(() =>
      assertImportPreconditions(
        summary({
          chunks: 120,
          spaces: [{ embedding_model: ARTIFACT.model, embedding_revision: null, chunks: 120 }],
        }),
        ARTIFACT,
        { rebuild: false },
      ),
    ).toThrow(/rerun with --rebuild/);
  });

  it("rejects a mixed index and lists every stored space", () => {
    let message = "";
    try {
      assertImportPreconditions(
        summary({
          chunks: 132,
          spaces: [
            { embedding_model: ARTIFACT.model, embedding_revision: ARTIFACT.revision, chunks: 120 },
            { embedding_model: ARTIFACT.model, embedding_revision: null, chunks: 12 },
          ],
        }),
        ARTIFACT,
        { rebuild: false },
      );
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("2 embedding space(s)");
    expect(message).toContain("BAAI/bge-m3@5617a9f6 (120 chunk(s))");
    expect(message).toContain("BAAI/bge-m3@(no revision) (12 chunk(s))");
  });

  it("lets an explicit rebuild through", () => {
    expect(() =>
      assertImportPreconditions(
        summary({
          chunks: 120,
          spaces: [{ embedding_model: ARTIFACT.model, embedding_revision: null, chunks: 120 }],
        }),
        ARTIFACT,
        { rebuild: true },
      ),
    ).not.toThrow();
  });
});
