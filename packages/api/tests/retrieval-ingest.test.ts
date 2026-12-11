import { describe, expect, it } from "bun:test";

import { readRetrievalRuntimeConfig } from "../src/adapters/retrieval/config";
import {
  describeEmbeddingSpace,
  planEmbeddingSpaceWrite,
  type EmbeddingSpace,
} from "../src/workers/retrieval/embedding-space";
import { parseOptions } from "../src/workers/retrieval/ingest";

/**
 * The ingest worker must never mix two embedding spaces in one index. These
 * tests cover the decision that runs before any write, and the CLI rules that
 * make `--rebuild` an explicit, full-run-only action. The database loop itself
 * needs PostgreSQL and is not exercised here.
 */

const MODEL = "BAAI/bge-m3";
const PINNED: EmbeddingSpace = { model: MODEL, revision: "5617a9f6", chunks: 120 };
const UNPINNED: EmbeddingSpace = { model: MODEL, revision: null, chunks: 12 };
const OTHER_MODEL: EmbeddingSpace = { model: "another-embedder", revision: null, chunks: 3 };

const INCOMING = { model: MODEL, revision: "5617a9f6" } as const;

describe("ingest embedding-space guard", () => {
  it("proceeds on an empty index", () => {
    expect(planEmbeddingSpaceWrite([], INCOMING, { rebuild: false, full: true })).toEqual([]);
  });

  it("proceeds when every stored row matches the incoming model and revision", () => {
    expect(planEmbeddingSpaceWrite([PINNED], INCOMING, { rebuild: false, full: true })).toEqual([]);
  });

  it("rejects a null incoming revision against a pinned index", () => {
    expect(() =>
      planEmbeddingSpaceWrite(
        [PINNED],
        { model: MODEL, revision: null },
        {
          rebuild: false,
          full: true,
        },
      ),
    ).toThrow(/5617a9f6/);
    expect(() =>
      planEmbeddingSpaceWrite(
        [PINNED],
        { model: MODEL, revision: null },
        {
          rebuild: false,
          full: true,
        },
      ),
    ).toThrow(/no revision/);
  });

  it("rejects a revision change even on a full run", () => {
    expect(() =>
      planEmbeddingSpaceWrite(
        [PINNED],
        { model: MODEL, revision: "other" },
        {
          rebuild: false,
          full: true,
        },
      ),
    ).toThrow(/must never mix/);
  });

  it("rejects another model's vectors", () => {
    expect(() =>
      planEmbeddingSpaceWrite([OTHER_MODEL], INCOMING, { rebuild: false, full: true }),
    ).toThrow(/another-embedder/);
  });

  it("lists every stored space when the index is already mixed", () => {
    let message = "";
    try {
      planEmbeddingSpaceWrite([PINNED, UNPINNED], INCOMING, { rebuild: false, full: true });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain("BAAI/bge-m3@5617a9f6 (120 chunk(s))");
    expect(message).toContain("BAAI/bge-m3@(no revision) (12 chunk(s))");
  });

  it("discards only the mismatched spaces when --rebuild is explicit", () => {
    expect(
      planEmbeddingSpaceWrite([PINNED, UNPINNED], INCOMING, { rebuild: true, full: true }),
    ).toEqual([UNPINNED]);
  });

  it("refuses --rebuild on a filtered run", () => {
    expect(() =>
      planEmbeddingSpaceWrite([PINNED], INCOMING, { rebuild: true, full: false }),
    ).toThrow(/full, unfiltered/);
  });

  it("names the model and revision of a space, including an unknown revision", () => {
    expect(describeEmbeddingSpace(PINNED)).toBe("BAAI/bge-m3@5617a9f6 (120 chunk(s))");
    expect(describeEmbeddingSpace(UNPINNED)).toBe("BAAI/bge-m3@(no revision) (12 chunk(s))");
  });
});

describe("operator-asserted embedding revision", () => {
  function incoming(env: Record<string, string> = {}) {
    const config = readRetrievalRuntimeConfig({
      RETRIEVAL_EMBEDDING_URL: "http://tei.test",
      ...env,
    } as NodeJS.ProcessEnv);
    return { model: config.embedding.model, revision: config.embedding.revision };
  }

  it("is unasserted by default, so a pinned index is refused", () => {
    const served = incoming();
    expect(served).toEqual({ model: MODEL, revision: null });
    expect(() => planEmbeddingSpaceWrite([PINNED], served, { rebuild: false, full: true })).toThrow(
      /no revision/,
    );
  });

  it("treats an empty value as unasserted", () => {
    expect(incoming({ RETRIEVAL_EMBEDDING_REVISION: "" }).revision).toBeNull();
    expect(incoming({ RETRIEVAL_EMBEDDING_REVISION: "   " }).revision).toBeNull();
  });

  it("proceeds when the assertion matches the stored revision", () => {
    expect(
      planEmbeddingSpaceWrite([PINNED], incoming({ RETRIEVAL_EMBEDDING_REVISION: "5617a9f6" }), {
        rebuild: false,
        full: true,
      }),
    ).toEqual([]);
  });

  it("trims the assertion before comparing it", () => {
    expect(
      planEmbeddingSpaceWrite([PINNED], incoming({ RETRIEVAL_EMBEDDING_REVISION: " 5617a9f6 " }), {
        rebuild: false,
        full: true,
      }),
    ).toEqual([]);
  });

  it("refuses when the assertion mismatches the stored revision", () => {
    expect(() =>
      planEmbeddingSpaceWrite([PINNED], incoming({ RETRIEVAL_EMBEDDING_REVISION: "other" }), {
        rebuild: false,
        full: true,
      }),
    ).toThrow(/must never mix/);
  });
});

describe("ingest CLI", () => {
  it("parses --rebuild and refuses it together with a filter", () => {
    expect(parseOptions(["--rebuild", "--dry-run"]).rebuild).toBe(true);
    expect(parseOptions(["--dry-run"]).rebuild).toBe(false);
    expect(() => parseOptions(["--rebuild", "--limit", "1"])).toThrow(/full, unfiltered/);
    expect(() => parseOptions(["--rebuild", "--medicine", "MED013"])).toThrow(/full, unfiltered/);
  });
});
