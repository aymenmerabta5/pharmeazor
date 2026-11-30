import { DEFAULT_RRF_K, fuseRankedLists, type FusedCandidate, type RankedList } from "./fusion";
import { RETRIEVAL_LIMITS } from "./policy";

/**
 * Fusion policy.
 *
 * The measured baseline is plain Reciprocal Rank Fusion over the dense,
 * lexical and graph lists, truncated to 50 candidates before the reranker. The
 * baseline is one policy, not the definition of the pipeline: a graph list that
 * shares the fused slots can only displace a hybrid candidate, never widen the
 * pool, and RRF's rank discount buries a deep single-arm hit.
 *
 * Three strategies are implemented:
 *
 * - `rrf`             weighted RRF over every list, truncated to
 *                     `fusionCandidates` (the measured baseline).
 * - `union`           weighted RRF ordering with no hybrid truncation; every
 *                     distinct candidate up to `rerankCandidates` reaches the
 *                     reranker. It is exactly `rrf` when `fusionCandidates >=
 *                     rerankCandidates`; the name records the intent (a depth
 *                     experiment) rather than a second scoring rule.
 * - `reserved-graph`  weighted RRF over the hybrid lists, truncated to
 *                     `fusionCandidates`, then `graphReserved` graph candidates
 *                     appended. The graph can add candidates but cannot
 *                     displace a hybrid one.
 *
 * Every field defaults to the measured baseline, so an unconfigured service
 * behaves exactly as before.
 */

export type FusionStrategy = "rrf" | "union" | "reserved-graph";

export interface FusionWeights {
  readonly dense: number;
  readonly lexical: number;
  readonly graph: number;
}

export interface FusionPolicy {
  readonly strategy: FusionStrategy;
  readonly rrfK: number;
  readonly weights: FusionWeights;
  /** Hybrid truncation for `rrf` and `reserved-graph`. */
  readonly fusionCandidates: number;
  /** Graph candidates appended after the hybrid truncation. */
  readonly graphReserved: number;
  /** Maximum distinct candidates handed to the reranker. */
  readonly rerankCandidates: number;
  /**
   * Multiplier on the lists produced by a non-original query variant. The
   * original query keeps weight 1. Only matters when query variants are on.
   */
  readonly variantWeight: number;
}

export const BASELINE_FUSION_POLICY: FusionPolicy = {
  strategy: "rrf",
  rrfK: DEFAULT_RRF_K,
  weights: { dense: 1, lexical: 1, graph: 1 },
  fusionCandidates: RETRIEVAL_LIMITS.fusionCandidates,
  graphReserved: 0,
  rerankCandidates: RETRIEVAL_LIMITS.rerankCandidates,
  variantWeight: 1,
};

export const FUSION_STRATEGIES: readonly FusionStrategy[] = ["rrf", "union", "reserved-graph"];

export function resolveFusionPolicy(overrides: Partial<FusionPolicy> = {}): FusionPolicy {
  const policy: FusionPolicy = {
    ...BASELINE_FUSION_POLICY,
    ...overrides,
    weights: { ...BASELINE_FUSION_POLICY.weights, ...overrides.weights },
  };
  if (!FUSION_STRATEGIES.includes(policy.strategy)) {
    throw new Error(`Unknown fusion strategy: ${String(policy.strategy)}`);
  }
  for (const [name, value] of [
    ["rrfK", policy.rrfK],
    ["fusionCandidates", policy.fusionCandidates],
    ["graphReserved", policy.graphReserved],
    ["rerankCandidates", policy.rerankCandidates],
  ] as const) {
    if (!Number.isInteger(value) || value < 0) {
      throw new Error(`Fusion policy ${name} must be a non-negative integer`);
    }
  }
  for (const [name, value] of [
    ["dense", policy.weights.dense],
    ["lexical", policy.weights.lexical],
    ["graph", policy.weights.graph],
    ["variantWeight", policy.variantWeight],
  ] as const) {
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`Fusion policy weight ${name} must be a non-negative finite number`);
    }
  }
  if (policy.rerankCandidates < 1) {
    throw new Error("Fusion policy rerankCandidates must be at least 1");
  }
  if (
    policy.strategy === "reserved-graph" &&
    policy.rerankCandidates < policy.fusionCandidates + policy.graphReserved
  ) {
    // Otherwise the final slice silently deletes the slots the strategy exists
    // to reserve, and the trace would claim a policy that never ran.
    throw new Error(
      "Fusion policy reserved-graph needs rerankCandidates >= fusionCandidates + graphReserved",
    );
  }
  return policy;
}

/** A list plus the query variant that produced it, as the service knows it. */
export interface PolicyInputList extends RankedList {
  readonly variant?: string;
  readonly variantIndex?: number;
}

function listWeight(list: PolicyInputList, policy: FusionPolicy): number {
  const armWeight =
    list.arm === "dense"
      ? policy.weights.dense
      : list.arm === "lexical"
        ? policy.weights.lexical
        : policy.weights.graph;
  const variantWeight = (list.variantIndex ?? 0) === 0 ? 1 : policy.variantWeight;
  return armWeight * variantWeight;
}

function weighted(lists: readonly PolicyInputList[], policy: FusionPolicy): RankedList[] {
  return lists.map((list) => ({
    arm: list.arm,
    candidates: list.candidates,
    weight: listWeight(list, policy),
    ...(list.variant ? { variant: list.variant } : {}),
  }));
}

function takeGraphSlots(
  graphLists: readonly PolicyInputList[],
  hybrid: readonly FusedCandidate[],
  policy: FusionPolicy,
): FusedCandidate[] {
  if (graphLists.length === 0 || policy.graphReserved === 0) return [];
  const graphFused = fuseRankedLists(weighted(graphLists, policy), policy.rrfK);
  const hybridIds = new Set(hybrid.map((candidate) => candidate.chunkId));
  return graphFused
    .filter((candidate) => !hybridIds.has(candidate.chunkId))
    .slice(0, policy.graphReserved);
}

/**
 * Apply a fusion policy to the arm lists.
 *
 * The returned list is already ordered and capped; the service must not
 * truncate it again with a different constant.
 */
export function fuseWithPolicy(
  lists: readonly PolicyInputList[],
  policy: FusionPolicy,
): FusedCandidate[] {
  const hybridLists = lists.filter((list) => list.arm !== "graph");
  const graphLists = lists.filter((list) => list.arm === "graph");

  if (policy.strategy === "rrf") {
    const limit = Math.min(policy.fusionCandidates, policy.rerankCandidates);
    return fuseRankedLists(weighted(lists, policy), policy.rrfK).slice(0, limit);
  }

  if (policy.strategy === "union") {
    return fuseRankedLists(weighted(lists, policy), policy.rrfK).slice(0, policy.rerankCandidates);
  }

  // reserved-graph
  const hybrid = fuseRankedLists(weighted(hybridLists, policy), policy.rrfK).slice(
    0,
    policy.fusionCandidates,
  );
  const reserved = takeGraphSlots(graphLists, hybrid, policy);
  return [...hybrid, ...reserved].slice(0, policy.rerankCandidates);
}

/** Human-readable one-line descriptor, recorded on every trace. */
export function describeFusionPolicy(policy: FusionPolicy): string {
  return [
    `strategy=${policy.strategy}`,
    `k=${policy.rrfK}`,
    `weights=${policy.weights.dense}/${policy.weights.lexical}/${policy.weights.graph}`,
    `variantWeight=${policy.variantWeight}`,
    `fusionCandidates=${policy.fusionCandidates}`,
    `graphReserved=${policy.graphReserved}`,
    `rerankCandidates=${policy.rerankCandidates}`,
  ].join("|");
}
