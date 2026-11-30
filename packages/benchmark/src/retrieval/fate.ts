/**
 * Evidence fate decomposition.
 *
 * A retrieval score alone says how many gold clusters were found; it does not
 * say which stage lost the rest. For every gold cluster this module records the
 * first stage that dropped it:
 *
 * - `found`        in the reranked top-k
 * - `rerank-loss`  reached the fused pool, ordered below top-k
 * - `fusion-loss`  an arm returned it, but it fell outside the fused pool
 * - `arm-miss`     no arm returned any chunk of the cluster
 *
 * The distinction is the difference between "retrieve better candidates" and
 * "order the candidates you already have", so it decides which experiment is
 * worth running. It reads a recorded trace and never calls the pipeline.
 */
import type { EvidenceGoldFile } from "./evidence";
import type { RetrievalTraceRow } from "./types";

export type EvidenceFate = "found" | "rerank-loss" | "fusion-loss" | "arm-miss";

export interface ClusterFate {
  readonly question_id: string;
  readonly language: string;
  readonly evidence_key: string;
  readonly fate: EvidenceFate;
  readonly best_arm: string | null;
  readonly best_arm_rank: number | null;
  readonly pool_rank: number | null;
}

export interface FateSummary {
  readonly questions: number;
  readonly clusters: number;
  readonly found: number;
  readonly rerankLoss: number;
  readonly fusionLoss: number;
  readonly armMiss: number;
  /** found / clusters, the share of gold a perfect order could not improve. */
  readonly foundShare: number;
}

export interface FateInput {
  readonly rows: readonly RetrievalTraceRow[];
  readonly gold: EvidenceGoldFile;
  readonly languageByQuestion: ReadonlyMap<string, string>;
  /** The reranked cut the product returns. Default 10. */
  readonly topK?: number;
}

/**
 * Classify every gold cluster in a trace.
 *
 * A cluster can be represented by several mirrored chunks. Its best rank is the
 * best rank of any of them, and one cluster counts once: returning two mirrors
 * is one piece of evidence, not two.
 */
export function classifyEvidenceFates(input: FateInput): ClusterFate[] {
  const topK = input.topK ?? 10;
  const fates: ClusterFate[] = [];

  for (const row of input.rows) {
    const language = input.languageByQuestion.get(row.question_id) ?? "unknown";

    // Best rank per chunk id across every arm list.
    const armBest = new Map<string, { arm: string; rank: number }>();
    for (const list of row.candidate_arms ?? []) {
      for (const candidate of list.candidates) {
        const previous = armBest.get(candidate.chunk_id);
        if (!previous || candidate.rank < previous.rank) {
          armBest.set(candidate.chunk_id, { arm: list.arm, rank: candidate.rank });
        }
      }
    }

    const poolRank = new Map<string, number>();
    (row.candidate_order ?? []).forEach((entry, index) => {
      poolRank.set(entry.chunkId, index + 1);
    });

    for (const cluster of input.gold.byQuestion.get(row.question_id)?.evidence ?? []) {
      let bestArm: { arm: string; rank: number } | null = null;
      let bestPool = Number.POSITIVE_INFINITY;
      for (const chunkId of cluster.chunk_ids) {
        const arm = armBest.get(chunkId);
        if (arm && (!bestArm || arm.rank < bestArm.rank)) bestArm = arm;
        const rank = poolRank.get(chunkId);
        if (rank !== undefined && rank < bestPool) bestPool = rank;
      }

      const fate: EvidenceFate =
        bestPool <= topK
          ? "found"
          : Number.isFinite(bestPool)
            ? "rerank-loss"
            : bestArm
              ? "fusion-loss"
              : "arm-miss";

      fates.push({
        question_id: row.question_id,
        language,
        evidence_key: cluster.evidence_key,
        fate,
        best_arm: bestArm?.arm ?? null,
        best_arm_rank: bestArm?.rank ?? null,
        pool_rank: Number.isFinite(bestPool) ? bestPool : null,
      });
    }
  }

  return fates;
}

export function summarizeFates(fates: readonly ClusterFate[]): FateSummary {
  const summary = {
    questions: new Set(fates.map((fate) => fate.question_id)).size,
    clusters: fates.length,
    found: 0,
    rerankLoss: 0,
    fusionLoss: 0,
    armMiss: 0,
  };
  for (const fate of fates) {
    if (fate.fate === "found") summary.found += 1;
    else if (fate.fate === "rerank-loss") summary.rerankLoss += 1;
    else if (fate.fate === "fusion-loss") summary.fusionLoss += 1;
    else summary.armMiss += 1;
  }
  return {
    ...summary,
    foundShare: summary.clusters === 0 ? 0 : summary.found / summary.clusters,
  };
}

/** Per-language summaries, sorted by language code. */
export function summarizeFatesByLanguage(
  fates: readonly ClusterFate[],
): Record<string, FateSummary> {
  const byLanguage = new Map<string, ClusterFate[]>();
  for (const fate of fates) {
    const list = byLanguage.get(fate.language) ?? [];
    list.push(fate);
    byLanguage.set(fate.language, list);
  }
  return Object.fromEntries(
    [...byLanguage.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([language, list]) => [language, summarizeFates(list)]),
  );
}
