import type { RankedCandidate } from "./contracts";

/**
 * Reciprocal Rank Fusion.
 *
 * RRF combines rank positions, not raw scores, so a cosine similarity and a
 * BM25 score never need a shared scale. `k = 60` is the starting constant from
 * the retrieval design document; changing it invalidates the measured
 * baseline, so it is a policy decision, not a tuning knob on the request.
 */

export const DEFAULT_RRF_K = 60;

export type RetrievalArm = "dense" | "lexical" | "graph";

export interface RankedList {
  readonly arm: RetrievalArm;
  readonly candidates: readonly RankedCandidate[];
  /**
   * Multiplier on this list's RRF contribution. Defaults to 1, which is the
   * measured baseline. A weight is a policy decision, not a per-request knob:
   * the experiment harness sets it, the request path does not.
   */
  readonly weight?: number;
  /** Diagnostic label for a query variant (`original`, `expanded`, ...). */
  readonly variant?: string;
}

export interface FusedCandidate {
  readonly chunkId: string;
  readonly rrfScore: number;
  readonly denseScore?: number;
  readonly denseRank?: number;
  readonly lexicalScore?: number;
  readonly lexicalRank?: number;
  readonly graphScore?: number;
  readonly graphRank?: number;
}

function armFields(
  arm: RetrievalArm,
  candidate: RankedCandidate,
): Pick<
  FusedCandidate,
  "denseScore" | "denseRank" | "lexicalScore" | "lexicalRank" | "graphScore" | "graphRank"
> {
  switch (arm) {
    case "dense":
      return { denseScore: candidate.score, denseRank: candidate.rank };
    case "lexical":
      return { lexicalScore: candidate.score, lexicalRank: candidate.rank };
    case "graph":
      return { graphScore: candidate.score, graphRank: candidate.rank };
  }
}

function strongerArmFields(
  arm: RetrievalArm,
  existing: FusedCandidate,
  candidate: RankedCandidate,
): Pick<
  FusedCandidate,
  "denseScore" | "denseRank" | "lexicalScore" | "lexicalRank" | "graphScore" | "graphRank"
> {
  switch (arm) {
    case "dense":
      return {
        denseScore: Math.max(existing.denseScore ?? Number.NEGATIVE_INFINITY, candidate.score),
        denseRank: Math.min(existing.denseRank ?? Number.POSITIVE_INFINITY, candidate.rank),
      };
    case "lexical":
      return {
        lexicalScore: Math.max(existing.lexicalScore ?? Number.NEGATIVE_INFINITY, candidate.score),
        lexicalRank: Math.min(existing.lexicalRank ?? Number.POSITIVE_INFINITY, candidate.rank),
      };
    case "graph":
      return {
        graphScore: Math.max(existing.graphScore ?? Number.NEGATIVE_INFINITY, candidate.score),
        graphRank: Math.min(existing.graphRank ?? Number.POSITIVE_INFINITY, candidate.rank),
      };
  }
}

export function fuseRankedLists(lists: readonly RankedList[], k = DEFAULT_RRF_K): FusedCandidate[] {
  if (!Number.isInteger(k) || k < 0) throw new Error("RRF k must be a non-negative integer");
  const fused = new Map<string, FusedCandidate>();

  for (const list of lists) {
    const weight = list.weight ?? 1;
    if (!Number.isFinite(weight) || weight < 0) {
      throw new Error("RRF list weight must be a non-negative finite number");
    }
    if (weight === 0) continue;
    for (const candidate of list.candidates) {
      if (!candidate.chunkId) continue;
      const contribution = weight / (k + candidate.rank);
      const existing = fused.get(candidate.chunkId);
      if (!existing) {
        fused.set(candidate.chunkId, {
          chunkId: candidate.chunkId,
          rrfScore: contribution,
          ...armFields(list.arm, candidate),
        });
        continue;
      }
      // A chunk can appear in two lists of the same arm when a second query
      // variant ran. Keep the strongest representation: the best rank and the
      // highest score. The RRF contribution still counts both lists.
      fused.set(candidate.chunkId, {
        ...existing,
        ...strongerArmFields(list.arm, existing, candidate),
        rrfScore: existing.rrfScore + contribution,
      });
    }
  }

  return [...fused.values()].sort((left, right) => {
    if (right.rrfScore !== left.rrfScore) return right.rrfScore - left.rrfScore;
    const leftBest = Math.min(
      left.denseRank ?? Infinity,
      left.lexicalRank ?? Infinity,
      left.graphRank ?? Infinity,
    );
    const rightBest = Math.min(
      right.denseRank ?? Infinity,
      right.lexicalRank ?? Infinity,
      right.graphRank ?? Infinity,
    );
    if (leftBest !== rightBest) return leftBest - rightBest;
    return left.chunkId.localeCompare(right.chunkId);
  });
}
