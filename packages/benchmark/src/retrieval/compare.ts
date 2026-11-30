/**
 * Equal-depth ordering comparison of the two orderings in the recorded trace.
 *
 * The gate scores the trace's recorded (cross-encoder) order. The fusion arm
 * used to be measured over the full 50-candidate list while the reranked arm
 * was measured over 12 returned passages, which is not a like-for-like
 * comparison. This module reorders the same recorded passages by RRF and by
 * cross-encoder and scores both at the same depth.
 *
 * The recorded 12 passages were selected after reranking, so the fusion column
 * is an ordering ablation over that set. It is not a reranker-off arm: the
 * reranker still decides which passages reach the comparison.
 */
import type { GoldAnnotation } from "../dataset/schema";
import { computeRetrievalMetrics, type RetrievalMetrics } from "./metrics";
import { hasRerankScores, orderTraceChunks, type LoadedRetrievalTrace } from "./trace";

export const DEFAULT_COMPARISON_DEPTH = 12;

export interface RetrievalComparison {
  readonly questions: number;
  readonly depth: number;
  readonly configHash: string;
  readonly traceHash: string;
  readonly fusion: RetrievalMetrics["averages"];
  readonly rerank: RetrievalMetrics["averages"];
  readonly candidate: {
    readonly recall_at_20: number;
    readonly recall_at_50: number;
  };
  readonly per_question: readonly {
    readonly question_id: string;
    readonly references: number;
    readonly fusion_recall_at_10: number;
    readonly rerank_recall_at_10: number;
    readonly delta: number;
  }[];
}

function recallAt(ids: readonly string[], relevant: ReadonlySet<string>, k: number): number {
  if (relevant.size === 0) return 0;
  return ids.slice(0, k).filter((id) => relevant.has(id)).length / relevant.size;
}

/**
 * Scores fusion and rerank orderings over the same recorded chunks.
 *
 * `depth` is clamped to the shortest returned list so neither arm gets extra
 * positions the other does not have. A depth below 10 makes Recall@10 equal to
 * recall over the whole returned list; the CLI warns instead of hiding it.
 */
export function compareRetrievalOrderings(
  trace: LoadedRetrievalTrace,
  annotations: readonly GoldAnnotation[],
  depth: number = DEFAULT_COMPARISON_DEPTH,
): RetrievalComparison {
  const rows = [...trace.rows.values()];
  if (rows.length === 0) throw new Error("retrieval trace is empty");
  if (!hasRerankScores(trace)) {
    throw new Error(
      "retrieval comparison requires a trace recorded with the cross-encoder enabled; " +
        "without rerank scores the rerank column is the recorded order, not a cross-encoder ordering",
    );
  }
  if (!Number.isInteger(depth) || depth <= 0) {
    throw new Error(`comparison depth must be a positive integer, got ${depth}`);
  }

  const shortest = Math.min(...rows.map((row) => row.chunks.length));
  const effectiveDepth = Math.min(depth, shortest);
  if (effectiveDepth < 1) throw new Error("retrieval trace has no returned chunks");

  const fusionRows = rows.map((row) => ({
    ...row,
    chunks: orderTraceChunks(row, "fusion").slice(0, effectiveDepth),
  }));
  const rerankRows = rows.map((row) => ({
    ...row,
    chunks: orderTraceChunks(row, "rerank").slice(0, effectiveDepth),
  }));

  const fusion = computeRetrievalMetrics(
    fusionRows,
    annotations,
    trace.configHash,
    trace.traceHash,
  );
  const rerank = computeRetrievalMetrics(
    rerankRows,
    annotations,
    trace.configHash,
    trace.traceHash,
  );

  const goldById = new Map(annotations.map((annotation) => [annotation.question_id, annotation]));
  const fusionById = new Map(fusion.per_question.map((row) => [row.question_id, row]));
  const rerankById = new Map(rerank.per_question.map((row) => [row.question_id, row]));

  const perQuestion = [...fusionById.keys()].flatMap((questionId) => {
    const annotation = goldById.get(questionId);
    const fusionRow = fusionById.get(questionId);
    const rerankRow = rerankById.get(questionId);
    if (!annotation || !fusionRow || !rerankRow) return [];
    const relevant = new Set(annotation.relevant_chunk_ids);
    const fusionRecall = recallAt(fusionRow.retrieved_chunk_ids, relevant, 10);
    const rerankRecall = recallAt(rerankRow.retrieved_chunk_ids, relevant, 10);
    return [
      {
        question_id: questionId,
        references: relevant.size,
        fusion_recall_at_10: fusionRecall,
        rerank_recall_at_10: rerankRecall,
        delta: rerankRecall - fusionRecall,
      },
    ];
  });

  return {
    questions: fusion.questions,
    depth: effectiveDepth,
    configHash: trace.configHash,
    traceHash: trace.traceHash,
    fusion: fusion.averages,
    rerank: rerank.averages,
    candidate: {
      recall_at_20: fusion.averages["candidate_recall@20"],
      recall_at_50: fusion.averages["candidate_recall@50"],
    },
    per_question: perQuestion,
  };
}
