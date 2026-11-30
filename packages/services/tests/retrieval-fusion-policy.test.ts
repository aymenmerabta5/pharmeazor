import { describe, expect, it } from "bun:test";
import { retrieval } from "@repo/services";

const {
  BASELINE_FUSION_POLICY,
  DEFAULT_RRF_K,
  describeFusionPolicy,
  fuseRankedLists,
  fuseWithPolicy,
  resolveFusionPolicy,
} = retrieval;

function candidate(chunkId: string, rank: number, score = 1) {
  return { chunkId, rank, score };
}

function list(arm: "dense" | "lexical" | "graph", ids: readonly string[], variantIndex = 0) {
  return {
    arm,
    variantIndex,
    candidates: ids.map((id, index) => candidate(id, index + 1)),
  };
}

function ids(count: number, prefix: string): string[] {
  return Array.from({ length: count }, (_, index) => `${prefix}${index + 1}`);
}

describe("fusion policy", () => {
  it("defaults to the measured baseline", () => {
    expect(BASELINE_FUSION_POLICY.strategy).toBe("rrf");
    expect(BASELINE_FUSION_POLICY.rrfK).toBe(DEFAULT_RRF_K);
    expect(BASELINE_FUSION_POLICY.weights).toEqual({ dense: 1, lexical: 1, graph: 1 });
    expect(BASELINE_FUSION_POLICY.fusionCandidates).toBe(50);
    expect(BASELINE_FUSION_POLICY.graphReserved).toBe(0);
    expect(BASELINE_FUSION_POLICY.rerankCandidates).toBe(50);
    expect(BASELINE_FUSION_POLICY.variantWeight).toBe(1);
  });

  it("reproduces plain RRF under the baseline policy", () => {
    const lists = [
      list("dense", ["a", "b", "c"]),
      list("lexical", ["b", "d", "a"]),
      list("graph", ["e", "a"]),
    ];
    const expected = fuseRankedLists(
      lists.map(({ arm, candidates }) => ({ arm, candidates })),
      DEFAULT_RRF_K,
    );
    const actual = fuseWithPolicy(lists, BASELINE_FUSION_POLICY);
    expect(actual.map((entry) => entry.chunkId)).toEqual(expected.map((entry) => entry.chunkId));
    for (const [index, entry] of actual.entries()) {
      expect(entry.rrfScore).toBeCloseTo(expected[index]!.rrfScore, 12);
    }
  });

  it("reserves graph slots without displacing a hybrid candidate", () => {
    const policy = resolveFusionPolicy({
      strategy: "reserved-graph",
      fusionCandidates: 50,
      graphReserved: 10,
      rerankCandidates: 60,
    });
    const hybrid = list("dense", ids(50, "h"));
    const graph = list("graph", ids(20, "g"));
    const fused = fuseWithPolicy([hybrid, graph], policy);

    expect(fused).toHaveLength(60);
    // Every hybrid candidate survives, in the same order as the hybrid fusion.
    const hybridOnly = fuseWithPolicy([hybrid], resolveFusionPolicy({ fusionCandidates: 50 }));
    expect(fused.slice(0, 50).map((entry) => entry.chunkId)).toEqual(
      hybridOnly.map((entry) => entry.chunkId),
    );
    // The tail is graph-only.
    expect(fused.slice(50).map((entry) => entry.chunkId)).toEqual(ids(10, "g"));
  });

  it("does not reserve a graph candidate the hybrid arm already returned", () => {
    const policy = resolveFusionPolicy({
      strategy: "reserved-graph",
      fusionCandidates: 2,
      graphReserved: 3,
      rerankCandidates: 10,
    });
    const fused = fuseWithPolicy(
      [list("dense", ["a", "b"]), list("graph", ["b", "c", "d", "e"])],
      policy,
    );
    expect(fused.map((entry) => entry.chunkId)).toEqual(["a", "b", "c", "d", "e"]);
    expect(new Set(fused.map((entry) => entry.chunkId)).size).toBe(fused.length);
  });

  it("reserves nothing when the graph arm is empty", () => {
    const policy = resolveFusionPolicy({
      strategy: "reserved-graph",
      graphReserved: 10,
      rerankCandidates: 60,
    });
    const fused = fuseWithPolicy([list("dense", ids(50, "h"))], policy);
    expect(fused).toHaveLength(50);
  });

  it("widens the rerank pool under the union strategy", () => {
    const policy = resolveFusionPolicy({ strategy: "union", rerankCandidates: 100 });
    const fused = fuseWithPolicy(
      [list("dense", ids(50, "d")), list("lexical", ids(50, "l"))],
      policy,
    );
    expect(fused).toHaveLength(100);
  });

  it("is exactly rrf once the union pool is no longer truncated", () => {
    // `union` is RRF without the hybrid cut, so at fusionCandidates >=
    // rerankCandidates it must be byte-identical to `rrf`. The test exists so a
    // future change cannot quietly turn it into a second algorithm and make the
    // recorded depth experiment unreplayable.
    const lists = [
      list("dense", ids(30, "d")),
      list("lexical", ids(30, "l")),
      list("graph", ids(10, "g")),
    ];
    const union = fuseWithPolicy(
      lists,
      resolveFusionPolicy({ strategy: "union", rerankCandidates: 60 }),
    );
    const rrf = fuseWithPolicy(
      lists,
      resolveFusionPolicy({ strategy: "rrf", fusionCandidates: 60, rerankCandidates: 60 }),
    );
    expect(union.map((entry) => entry.chunkId)).toEqual(rrf.map((entry) => entry.chunkId));
    expect(union.map((entry) => entry.rrfScore)).toEqual(rrf.map((entry) => entry.rrfScore));
  });

  it("applies per-arm weights", () => {
    const policy = resolveFusionPolicy({ weights: { dense: 0, lexical: 1, graph: 1 } });
    const fused = fuseWithPolicy([list("dense", ["dense-only"]), list("lexical", ["lex"])], policy);
    expect(fused.map((entry) => entry.chunkId)).toEqual(["lex"]);
  });

  it("weights a translated query variant below the original", () => {
    const policy = resolveFusionPolicy({ variantWeight: 0.5 });
    const original = list("dense", ["original"], 0);
    const expanded = list("dense", ["expanded"], 1);
    const fused = fuseWithPolicy([original, expanded], policy);
    const originalScore = fused.find((entry) => entry.chunkId === "original")!.rrfScore;
    const expandedScore = fused.find((entry) => entry.chunkId === "expanded")!.rrfScore;
    expect(expandedScore).toBeCloseTo(originalScore * 0.5, 12);
  });

  it("counts both variants when a chunk appears in each", () => {
    const policy = resolveFusionPolicy({ variantWeight: 0.5 });
    const fused = fuseWithPolicy(
      [list("dense", ["shared"], 0), list("dense", ["shared"], 1)],
      policy,
    );
    expect(fused).toHaveLength(1);
    expect(fused[0]!.rrfScore).toBeCloseTo((1 / (DEFAULT_RRF_K + 1)) * 1.5, 12);
    // The strongest rank survives.
    expect(fused[0]!.denseRank).toBe(1);
  });

  it("rejects invalid policies", () => {
    expect(() => resolveFusionPolicy({ strategy: "borda" as never })).toThrow(
      "Unknown fusion strategy",
    );
    expect(() => resolveFusionPolicy({ weights: { dense: -1, lexical: 1, graph: 1 } })).toThrow(
      "non-negative finite number",
    );
    expect(() => resolveFusionPolicy({ fusionCandidates: 1.5 })).toThrow("non-negative integer");
    expect(() => resolveFusionPolicy({ rerankCandidates: 0 })).toThrow("at least 1");
    expect(() =>
      resolveFusionPolicy({
        strategy: "reserved-graph",
        fusionCandidates: 50,
        graphReserved: 20,
        rerankCandidates: 60,
      }),
    ).toThrow("rerankCandidates >= fusionCandidates + graphReserved");
  });

  it("rejects a negative RRF weight at fusion time", () => {
    expect(() =>
      fuseRankedLists([{ arm: "dense", candidates: [candidate("a", 1)], weight: -1 }]),
    ).toThrow("RRF list weight must be a non-negative finite number");
  });

  it("describes every policy field for the trace config hash", () => {
    const descriptor = describeFusionPolicy(resolveFusionPolicy({ graphReserved: 20 }));
    expect(descriptor).toContain("strategy=rrf");
    expect(descriptor).toContain("k=60");
    expect(descriptor).toContain("weights=1/1/1");
    expect(descriptor).toContain("fusionCandidates=50");
    expect(descriptor).toContain("graphReserved=20");
    expect(descriptor).toContain("rerankCandidates=50");
  });
});
