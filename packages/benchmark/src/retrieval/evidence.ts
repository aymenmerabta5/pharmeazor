/**
 * Retrieval gold V2: exact ids plus exact-text evidence clusters.
 *
 * V1 gold labels one legacy chunk id per reference. When the same passage is
 * indexed twice under two ids (mirrored sources, a re-chunk that moved a
 * section), V1 scores the retriever as wrong even though it returned the same
 * evidence. V2 adds a second, narrower ground truth: a cluster is the set of
 * chunks whose *normalized raw text is byte-identical* to the labelled
 * passage.
 *
 * This is deliberately not a similarity threshold. Two passages that differ by
 * a dose, a contraindication, or a negation are different evidence and stay in
 * different clusters. Only Unicode composition and whitespace runs are
 * normalized; digits and punctuation are preserved so `3,5 g` never collapses
 * into `35 g`.
 *
 * The cluster file is generated from the index by
 * `packages/api/src/workers/retrieval/build-gold-evidence.ts` and committed
 * with a manifest. Metrics read it; they never infer an equivalence at scoring
 * time.
 */
import { z } from "zod";
import { CHUNK_ID_PATTERN } from "../dataset/schema";
import { sha256 } from "../shared/hash";
import type { RetrievalTraceRow, TraceChunk } from "./types";

export const EVIDENCE_GOLD_SCHEMA_VERSION = "retrieval-gold-v2" as const;
export const EVIDENCE_NORMALIZATION_VERSION = "evidence-normalization-v1" as const;

/**
 * NFKC folds compatibility forms (full-width digits, ligatures) without
 * touching canonical digits. Whitespace runs collapse because the extractor
 * and the mirror differ in line wrapping. Nothing else is rewritten.
 */
export function normalizeEvidenceText(text: string): string {
  return text.normalize("NFKC").replace(/\s+/gu, " ").trim();
}

export function evidenceKeyFor(text: string): string {
  return sha256(normalizeEvidenceText(text));
}

const EVIDENCE_KEY_PATTERN = /^[0-9a-f]{64}$/;

export const EvidenceClusterSchema = z
  .object({
    evidence_key: z.string().regex(EVIDENCE_KEY_PATTERN, "evidence_key must be a sha256 hex"),
    /** Every indexed chunk whose normalized raw text equals this evidence. */
    chunk_ids: z.array(z.string().regex(CHUNK_ID_PATTERN)).min(1),
    artifact_ids: z.array(z.string().min(1)).min(1),
  })
  .strict();

export type EvidenceCluster = z.infer<typeof EvidenceClusterSchema>;

export const EvidenceGoldRowSchema = z
  .object({
    schema_version: z.literal(EVIDENCE_GOLD_SCHEMA_VERSION),
    question_id: z.string().min(1),
    /** The V1 labels, preserved verbatim. */
    exact_chunk_ids: z.array(z.string().regex(CHUNK_ID_PATTERN)),
    evidence: z.array(EvidenceClusterSchema).min(1),
  })
  .strict();

export type EvidenceGoldRow = z.infer<typeof EvidenceGoldRowSchema>;

export interface EvidenceGoldFile {
  readonly rows: readonly EvidenceGoldRow[];
  readonly byQuestion: ReadonlyMap<string, EvidenceGoldRow>;
  /** chunk id -> evidence key, for candidate lists that carry ids only. */
  readonly keyByChunkId: ReadonlyMap<string, string>;
}

export function indexEvidenceGold(rows: readonly EvidenceGoldRow[]): EvidenceGoldFile {
  const byQuestion = new Map<string, EvidenceGoldRow>();
  const keyByChunkId = new Map<string, string>();
  for (const row of rows) {
    if (byQuestion.has(row.question_id)) {
      throw new Error(`duplicate evidence gold row for ${row.question_id}`);
    }
    byQuestion.set(row.question_id, row);
    for (const cluster of row.evidence) {
      for (const chunkId of cluster.chunk_ids) {
        const existing = keyByChunkId.get(chunkId);
        if (existing && existing !== cluster.evidence_key) {
          throw new Error(`chunk ${chunkId} belongs to two evidence clusters in the same question`);
        }
        keyByChunkId.set(chunkId, cluster.evidence_key);
      }
    }
  }
  return { rows, byQuestion, keyByChunkId };
}

export function parseEvidenceGoldJsonl(text: string): EvidenceGoldRow[] {
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line, index) => {
      const parsed = EvidenceGoldRowSchema.safeParse(JSON.parse(line));
      if (!parsed.success) {
        throw new Error(`evidence gold line ${index + 1}: ${parsed.error.message}`);
      }
      return parsed.data;
    });
}

export interface LanguageMetricBlock {
  readonly questions: number;
  readonly "exact_recall@1": number;
  readonly "exact_recall@5": number;
  readonly "exact_recall@10": number;
  readonly exact_mrr: number;
  readonly exact_ndcg: number;
  readonly "evidence_recall@1": number;
  readonly "evidence_recall@5": number;
  readonly "evidence_recall@10": number;
  readonly evidence_mrr: number;
  readonly evidence_ndcg: number;
  readonly "candidate_exact_recall@50": number;
  readonly "candidate_evidence_recall@50": number;
  /** Mean size of the rerank pool the trace recorded (50 for older traces). */
  readonly candidate_pool_size: number;
  /** Candidate recall at the rerank pool, not the fixed 50-slot cut. */
  readonly "candidate_exact_recall@pool": number;
  readonly "candidate_evidence_recall@pool": number;
}

export interface DiversityBlock {
  /** Mean distinct artifacts among the returned top-12. */
  readonly distinct_artifacts_top12: number;
  /** Mean slots in the top-12 whose evidence key was already seen. */
  readonly duplicate_slots_top12: number;
  /** Mean share of the top-12 held by its most frequent artifact. */
  readonly max_artifact_share_top12: number;
  /** Mean distinct medicine ids among the top-12 (0 when the trace omits them). */
  readonly distinct_medicines_top12: number;
  /** Mean duplicate share of the 50 fused candidates. */
  readonly duplicate_share_candidates50: number;
}

export interface LatencyBlock {
  readonly questions: number;
  readonly mean_ms: number;
  readonly p50_ms: number;
  readonly p95_ms: number;
  readonly max_ms: number;
}

export interface EvidenceMetrics {
  readonly questions: number;
  readonly configHash: string;
  readonly traceHash: string;
  readonly averages: {
    readonly "exact_recall@1": number;
    readonly "exact_recall@5": number;
    readonly "exact_recall@10": number;
    readonly exact_mrr: number;
    readonly exact_ndcg: number;
    readonly "exact_precision@10": number;
    readonly "evidence_recall@1": number;
    readonly "evidence_recall@5": number;
    readonly "evidence_recall@10": number;
    readonly evidence_mrr: number;
    readonly evidence_ndcg: number;
    readonly "evidence_precision@10": number;
    readonly "candidate_exact_recall@50": number;
    readonly "candidate_evidence_recall@50": number;
    readonly candidate_pool_size: number;
    readonly "candidate_exact_recall@pool": number;
    readonly "candidate_evidence_recall@pool": number;
  };
  readonly per_language: Readonly<Record<string, LanguageMetricBlock>>;
  readonly diversity: DiversityBlock;
  readonly latency: LatencyBlock;
  readonly per_question: readonly {
    readonly question_id: string;
    readonly language: string;
    readonly exact_hits: readonly string[];
    readonly evidence_hits: readonly string[];
    readonly missed_exact: readonly string[];
    readonly missed_evidence: readonly string[];
    readonly metrics: Readonly<QuestionRowMetrics>;
  }[];
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function average(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function hitsAt<T>(retrieved: readonly T[], relevant: ReadonlySet<T>, k: number): T[] {
  return retrieved.slice(0, k).filter((value) => relevant.has(value));
}

function recallAt<T>(retrieved: readonly T[], relevant: ReadonlySet<T>, k: number): number {
  if (relevant.size === 0) return 0;
  return hitsAt(retrieved, relevant, k).length / relevant.size;
}

function precisionAt<T>(retrieved: readonly T[], relevant: ReadonlySet<T>, k: number): number {
  return hitsAt(retrieved, relevant, k).length / k;
}

function reciprocalRank<T>(retrieved: readonly T[], relevant: ReadonlySet<T>): number {
  const index = retrieved.findIndex((value) => relevant.has(value));
  return index === -1 ? 0 : 1 / (index + 1);
}

function ndcgAt10<T>(retrieved: readonly T[], relevant: ReadonlySet<T>): number {
  const idealCount = Math.min(relevant.size, 10);
  let ideal = 0;
  for (let rank = 1; rank <= idealCount; rank += 1) ideal += 1 / Math.log2(rank + 1);
  if (ideal === 0) return 0;
  let score = 0;
  retrieved.slice(0, 10).forEach((value, index) => {
    if (relevant.has(value)) score += 1 / Math.log2(index + 2);
  });
  return score / ideal;
}

function percentile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1));
  return sorted[index]!;
}

function chunkKey(chunk: TraceChunk, gold: EvidenceGoldFile): string {
  // The trace records the raw text, but the committed V1 trace does not; the
  // cluster membership is the authoritative map and is used whenever the id is
  // known. A regenerated trace adds `evidence_key`, which covers chunks that
  // appeared after the gold snapshot.
  const fromTrace = (chunk as { evidence_key?: string }).evidence_key;
  return gold.keyByChunkId.get(chunk.chunk_id) ?? fromTrace ?? `id:${chunk.chunk_id}`;
}

function candidateKeys(candidateIds: readonly string[], gold: EvidenceGoldFile): string[] {
  // Deduplicate *after* mapping to the evidence key. Two mirrored chunks of the
  // same passage are one piece of evidence; deduplicating ids first lets both
  // count, which pushes candidate recall above 100% for that cluster.
  return unique(candidateIds.map((chunkId) => gold.keyByChunkId.get(chunkId) ?? `id:${chunkId}`));
}

function blockFor(rows: readonly QuestionRowMetrics[]): LanguageMetricBlock {
  return {
    questions: rows.length,
    "exact_recall@1": average(rows.map((row) => row.exact1)),
    "exact_recall@5": average(rows.map((row) => row.exact5)),
    "exact_recall@10": average(rows.map((row) => row.exact10)),
    exact_mrr: average(rows.map((row) => row.exactMrr)),
    exact_ndcg: average(rows.map((row) => row.exactNdcg)),
    "evidence_recall@1": average(rows.map((row) => row.evidence1)),
    "evidence_recall@5": average(rows.map((row) => row.evidence5)),
    "evidence_recall@10": average(rows.map((row) => row.evidence10)),
    evidence_mrr: average(rows.map((row) => row.evidenceMrr)),
    evidence_ndcg: average(rows.map((row) => row.evidenceNdcg)),
    "candidate_exact_recall@50": average(rows.map((row) => row.candidateExact)),
    "candidate_evidence_recall@50": average(rows.map((row) => row.candidateEvidence)),
    candidate_pool_size: average(rows.map((row) => row.candidatePool)),
    "candidate_exact_recall@pool": average(rows.map((row) => row.candidateExactPool)),
    "candidate_evidence_recall@pool": average(rows.map((row) => row.candidateEvidencePool)),
  };
}

export interface EvidenceMetricInput {
  readonly rows: readonly RetrievalTraceRow[];
  readonly gold: EvidenceGoldFile;
  /** question_id -> language; a question without a language is grouped as `unknown`. */
  readonly languageByQuestion: ReadonlyMap<string, string>;
  readonly configHash: string;
  readonly traceHash: string;
}

interface QuestionRowMetrics {
  exact1: number;
  exact5: number;
  exact10: number;
  exactMrr: number;
  exactNdcg: number;
  evidence1: number;
  evidence5: number;
  evidence10: number;
  evidenceMrr: number;
  evidenceNdcg: number;
  candidateExact: number;
  candidateEvidence: number;
  candidatePool: number;
  candidateExactPool: number;
  candidateEvidencePool: number;
}

/**
 * The depth the reranker actually saw. Traces recorded before the fusion
 * policy existed carry no `rerankPool`, and their pool was the fixed 50-slot
 * cut, so 50 is the correct fallback rather than a guess.
 */
function candidatePoolSize(row: RetrievalTraceRow): number {
  const reported = Number((row.diagnostics as { rerankPool?: number }).rerankPool);
  // A recorded pool is the depth the reranker actually saw, even when a cell
  // deliberately ran a narrower one or returned nothing at all. Zero is a
  // measured value, not a missing field; only a trace without the field falls
  // back to the historical fixed 50-slot cut.
  if (Number.isInteger(reported) && reported >= 0) return reported;
  return 50;
}

export function computeEvidenceMetrics(input: EvidenceMetricInput): EvidenceMetrics {
  const exact1: number[] = [];
  const exact5: number[] = [];
  const exact10: number[] = [];
  const exactMrr: number[] = [];
  const exactNdcg: number[] = [];
  const exactPrecision10: number[] = [];
  const evidence1: number[] = [];
  const evidence5: number[] = [];
  const evidence10: number[] = [];
  const evidenceMrr: number[] = [];
  const evidenceNdcg: number[] = [];
  const evidencePrecision10: number[] = [];
  const candidateExact: number[] = [];
  const candidateEvidence: number[] = [];
  const candidatePools: number[] = [];
  const candidateExactPool: number[] = [];
  const candidateEvidencePool: number[] = [];
  const perQuestion: EvidenceMetrics["per_question"][number][] = [];
  const byLanguage = new Map<string, QuestionRowMetrics[]>();

  const distinctArtifacts: number[] = [];
  const duplicateSlots: number[] = [];
  const maxArtifactShare: number[] = [];
  const distinctMedicines: number[] = [];
  const duplicateCandidateShare: number[] = [];
  const latencies: number[] = [];

  for (const row of input.rows) {
    const gold = input.gold.byQuestion.get(row.question_id);
    if (!gold) continue;
    const exactRelevant = new Set(gold.exact_chunk_ids);
    const exactRetrieved = unique(row.chunks.map((chunk) => chunk.chunk_id));
    const evidenceRelevant = new Set(gold.evidence.map((cluster) => cluster.evidence_key));
    const evidenceRetrieved = unique(row.chunks.map((chunk) => chunkKey(chunk, input.gold)));
    const pool = candidatePoolSize(row);

    const rowExact = {
      exact1: recallAt(exactRetrieved, exactRelevant, 1),
      exact5: recallAt(exactRetrieved, exactRelevant, 5),
      exact10: recallAt(exactRetrieved, exactRelevant, 10),
      exactMrr: reciprocalRank(exactRetrieved, exactRelevant),
      exactNdcg: ndcgAt10(exactRetrieved, exactRelevant),
      evidence1: recallAt(evidenceRetrieved, evidenceRelevant, 1),
      evidence5: recallAt(evidenceRetrieved, evidenceRelevant, 5),
      evidence10: recallAt(evidenceRetrieved, evidenceRelevant, 10),
      evidenceMrr: reciprocalRank(evidenceRetrieved, evidenceRelevant),
      evidenceNdcg: ndcgAt10(evidenceRetrieved, evidenceRelevant),
      candidateExact: recallAt(unique(row.candidate_chunk_ids ?? []), exactRelevant, 50),
      candidateEvidence: recallAt(
        candidateKeys(row.candidate_chunk_ids ?? [], input.gold),
        evidenceRelevant,
        50,
      ),
      candidatePool: pool,
      candidateExactPool: recallAt(unique(row.candidate_chunk_ids ?? []), exactRelevant, pool),
      candidateEvidencePool: recallAt(
        candidateKeys(row.candidate_chunk_ids ?? [], input.gold),
        evidenceRelevant,
        pool,
      ),
    };

    exact1.push(rowExact.exact1);
    exact5.push(rowExact.exact5);
    exact10.push(rowExact.exact10);
    exactMrr.push(rowExact.exactMrr);
    exactNdcg.push(rowExact.exactNdcg);
    exactPrecision10.push(precisionAt(exactRetrieved, exactRelevant, 10));
    evidence1.push(rowExact.evidence1);
    evidence5.push(rowExact.evidence5);
    evidence10.push(rowExact.evidence10);
    evidenceMrr.push(rowExact.evidenceMrr);
    evidenceNdcg.push(rowExact.evidenceNdcg);
    evidencePrecision10.push(precisionAt(evidenceRetrieved, evidenceRelevant, 10));
    candidateExact.push(rowExact.candidateExact);
    candidateEvidence.push(rowExact.candidateEvidence);
    candidatePools.push(rowExact.candidatePool);
    candidateExactPool.push(rowExact.candidateExactPool);
    candidateEvidencePool.push(rowExact.candidateEvidencePool);

    const language = input.languageByQuestion.get(row.question_id) ?? "unknown";
    const languageRows = byLanguage.get(language) ?? [];
    languageRows.push(rowExact);
    byLanguage.set(language, languageRows);

    const top = row.chunks.slice(0, 12);
    const artifacts = top.map((chunk) => chunk.artifact_id);
    const artifactCounts = new Map<string, number>();
    for (const artifact of artifacts) {
      artifactCounts.set(artifact, (artifactCounts.get(artifact) ?? 0) + 1);
    }
    const keys = top.map((chunk) => chunkKey(chunk, input.gold));
    const duplicateCount = keys.length - new Set(keys).size;
    distinctArtifacts.push(new Set(artifacts).size);
    duplicateSlots.push(duplicateCount);
    maxArtifactShare.push(
      artifacts.length === 0 ? 0 : Math.max(...artifactCounts.values()) / artifacts.length,
    );
    const medicineIds = top.flatMap(
      (chunk) => (chunk as { medicine_ids?: readonly string[] }).medicine_ids ?? [],
    );
    distinctMedicines.push(new Set(medicineIds).size);

    // Duplicate share is measured on the raw candidate list, not the
    // deduplicated one, so it can show that the fusion stage is spending
    // slots on the same evidence.
    const candidates = row.candidate_chunk_ids ?? [];
    const candidateKeysList = candidates.map(
      (chunkId) => input.gold.keyByChunkId.get(chunkId) ?? `id:${chunkId}`,
    );
    duplicateCandidateShare.push(
      candidates.length === 0
        ? 0
        : (candidateKeysList.length - new Set(candidateKeysList).size) / candidates.length,
    );

    const elapsed = Number((row.diagnostics as { elapsedMs?: number }).elapsedMs ?? 0);
    if (Number.isFinite(elapsed) && elapsed > 0) latencies.push(elapsed);

    perQuestion.push({
      question_id: row.question_id,
      language,
      exact_hits: hitsAt(exactRetrieved, exactRelevant, 10),
      evidence_hits: hitsAt(evidenceRetrieved, evidenceRelevant, 10),
      missed_exact: [...exactRelevant].filter((id) => !exactRetrieved.slice(0, 12).includes(id)),
      missed_evidence: [...evidenceRelevant].filter(
        (key) => !evidenceRetrieved.slice(0, 12).includes(key),
      ),
      metrics: rowExact,
    });
  }

  const perLanguage: Record<string, LanguageMetricBlock> = {};
  for (const [language, rows] of [...byLanguage.entries()].sort(([left], [right]) =>
    left.localeCompare(right),
  )) {
    perLanguage[language] = blockFor(rows);
  }

  const sortedLatencies = [...latencies].sort((left, right) => left - right);

  return {
    questions: perQuestion.length,
    configHash: input.configHash,
    traceHash: input.traceHash,
    averages: {
      "exact_recall@1": average(exact1),
      "exact_recall@5": average(exact5),
      "exact_recall@10": average(exact10),
      exact_mrr: average(exactMrr),
      exact_ndcg: average(exactNdcg),
      "exact_precision@10": average(exactPrecision10),
      "evidence_recall@1": average(evidence1),
      "evidence_recall@5": average(evidence5),
      "evidence_recall@10": average(evidence10),
      evidence_mrr: average(evidenceMrr),
      evidence_ndcg: average(evidenceNdcg),
      "evidence_precision@10": average(evidencePrecision10),
      "candidate_exact_recall@50": average(candidateExact),
      "candidate_evidence_recall@50": average(candidateEvidence),
      candidate_pool_size: average(candidatePools),
      "candidate_exact_recall@pool": average(candidateExactPool),
      "candidate_evidence_recall@pool": average(candidateEvidencePool),
    },
    per_language: perLanguage,
    diversity: {
      distinct_artifacts_top12: average(distinctArtifacts),
      duplicate_slots_top12: average(duplicateSlots),
      max_artifact_share_top12: average(maxArtifactShare),
      distinct_medicines_top12: average(distinctMedicines),
      duplicate_share_candidates50: average(duplicateCandidateShare),
    },
    latency: {
      questions: sortedLatencies.length,
      mean_ms: average(sortedLatencies),
      p50_ms: percentile(sortedLatencies, 0.5),
      p95_ms: percentile(sortedLatencies, 0.95),
      max_ms: sortedLatencies.at(-1) ?? 0,
    },
    per_question: perQuestion,
  };
}
