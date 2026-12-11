import { describe, expect, it } from "bun:test";

import type { EmbeddingSpace } from "../src/workers/retrieval/embedding-space";
import { planRecontextualizeLabels } from "../src/workers/retrieval/recontextualize";

/**
 * `retrieval:recontextualize` rewrites stored text and re-embeds it from the
 * served HTTP model, which reports no revision. It must never write those
 * vectors under a stored revision they may not match.
 */

const SERVED = { model: "BAAI/bge-m3", revision: null } as const;
const PINNED: EmbeddingSpace = { model: "BAAI/bge-m3", revision: "5617a9f6", chunks: 10 };
const UNPINNED: EmbeddingSpace = { ...PINNED, revision: null };

describe("recontextualize embedding-space guard", () => {
  it("records the served model and unknown revision for a matching space", () => {
    expect(planRecontextualizeLabels([UNPINNED], SERVED)).toEqual({
      embeddingModel: "BAAI/bge-m3",
      embeddingRevision: null,
    });
  });

  it("refuses to relabel a pinned index with revision-less HTTP vectors", () => {
    expect(() => planRecontextualizeLabels([PINNED], SERVED)).toThrow(/5617a9f6/);
  });

  it("refuses a served model that differs from the stored one", () => {
    expect(() =>
      planRecontextualizeLabels([UNPINNED], { model: "another-embedder", revision: null }),
    ).toThrow(/another-embedder/);
  });
});
