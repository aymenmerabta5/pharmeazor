/** Recorded retrieval shapes shared by the gate and the RAG arm. */

export interface TraceChunk {
  readonly rank: number;
  readonly chunk_id: string;
  readonly artifact_id: string;
  readonly section_code: string;
  readonly citation_label: string;
  readonly text: string;
  readonly injection_risk: boolean;
  readonly scores: Record<string, unknown>;
}

/** One arm's list exactly as it entered fusion. */
export interface TraceArmList {
  readonly arm: "dense" | "lexical" | "graph";
  readonly variant: string;
  readonly candidates: readonly {
    readonly chunk_id: string;
    readonly score: number;
    readonly rank: number;
  }[];
}

/** The fused pool in the order the reranker returned it. */
export interface TraceOrderEntry {
  readonly chunkId: string;
  readonly rerank?: number;
}

export interface RetrievalTraceRow {
  readonly question_id: string;
  readonly query: string;
  readonly retrieval_config_hash: string;
  readonly config: string;
  readonly authority_policy: string;
  readonly diagnostics: Record<string, unknown>;
  /** Fused candidates before the result limit, for candidate-recall diagnosis. */
  readonly candidate_chunk_ids: readonly string[];
  /**
   * Arm lists and fused order. Optional because traces recorded before the
   * fusion-policy work carry only the fused ids.
   */
  readonly candidate_arms?: readonly TraceArmList[];
  readonly candidate_order?: readonly TraceOrderEntry[];
  readonly chunks: readonly TraceChunk[];
}

export interface RetrievedPassage {
  /** Stable [E#] marker shown to the model and used by citation checks. */
  readonly evidence_id: string;
  readonly chunk_id: string;
  readonly citation_label: string;
  readonly text: string;
}

/**
 * How a retrieval arm orders the recorded chunks.
 *
 * - `fusion`   sorts the recorded set by the reciprocal-rank-fusion score
 * - `rerank`   uses the recorded cross-encoder order over the same set
 * - `recorded` trusts the trace's own rank column
 *
 * The recorded set may itself have been selected by a reranker. An ordering
 * choice therefore does not by itself make an arm reranker-free.
 */
export type RetrievalOrdering = "fusion" | "rerank" | "recorded";

export interface RetrievalGateway {
  /** Retrieved passages for a question, already filtered for injection risk. */
  search(questionId: string): readonly RetrievedPassage[];
  /** Hash of the retrieval configuration that produced the trace. */
  configHash(): string;
  /** Ordering this gateway applies to the recorded chunks. */
  ordering(): RetrievalOrdering;
}
