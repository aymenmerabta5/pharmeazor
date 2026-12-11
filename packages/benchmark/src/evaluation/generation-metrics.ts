/**
 * Generation metrics over the committed answer artifacts: deterministic
 * citation precision/coverage for every evidence arm, plus the cached
 * faithfulness judge when one is supplied.
 *
 * The five canonical runs are the ones the answer adjudication and
 * `docs/benchmark.md` describe. They are defaults, not a discovery: a run id is
 * pinned so the metrics always describe the same 250 answers, and any override
 * is recorded in the report.
 */
import { join } from "node:path";
import { ARM_RETRIEVAL_ORDERING, BENCHMARK_ARMS, type BenchmarkArm } from "../arms";
import { loadQuestionsFromFile } from "../dataset/loader";
import { loadGoldAnnotationsFromFile } from "../dataset/gold-loader";
import { hashQuestions } from "../dataset/hash";
import type { GoldAnnotation, Question } from "../dataset/schema";
import { loadArmTrace } from "../retrieval/arm-trace";
import { createTraceGateway } from "../retrieval/trace";
import { passagesToEvidence } from "../runner/rag";
import { sha256 } from "../shared/hash";
import { readResponses, readRunMetadata } from "../storage/fs";
import {
  computeCitationCompleteness,
  type CitationCompletenessResult,
} from "./citation-completeness";
import {
  JUDGE_MAX_TOKENS,
  JUDGE_PROMPT_VERSION,
  JUDGE_TEMPERATURE,
  runJudgeBatch,
  summarizeFaithfulness,
  type FaithfulnessSummary,
  type JudgeInput,
  type JudgeOutcome,
  type JudgeRunner,
  type VerifiedJudgeClaim,
} from "./judge";

/** Canonical answer artifacts, as published in docs/benchmark.md. */
export const DEFAULT_ANSWER_RUNS: Record<BenchmarkArm, string> = {
  raw: "raw-20261205-235127-d49v58",
  oracle: "oracle-20261206-004850-eur89x",
  rag: "rag-20261206-002450-53v1ny",
  "rag-rerank": "rag-rerank-20261206-005038-ubtut3",
  "rag-graph": "rag-graph-20261206-005329-4xiobm",
};

export interface AnswerMetricRecord {
  arm: BenchmarkArm;
  run_id: string;
  question_id: string;
  response_content_hash: string;
  evidence_passage_count: number;
  /** Null for the raw arm, which was given no evidence. */
  citation: CitationCompletenessResult | null;
  judge: {
    status: "scored" | "not_applicable" | "not_requested" | "failed";
    cached?: boolean;
    cache_key?: string;
    no_claim?: boolean;
    claims?: VerifiedJudgeClaim[];
    error?: string;
  };
}

export interface CitationAggregate {
  applicable_answers: number;
  markers_total: number;
  supported: number;
  unsupported: number;
  unverifiable: number;
  invalid: number;
  not_a_claim: number;
  /** Pooled supported / (supported + unsupported + invalid). */
  precision_rate: number | null;
  /** Pooled supported / (supported + unsupported). */
  verifiable_rate: number | null;
  expected_facts_total: number;
  expected_facts_stated: number;
  expected_facts_cited: number;
  /** Pooled facts cited / facts stated. */
  fact_coverage: number | null;
  citable_claims: number;
  cited_claims: number;
  /** Pooled citable claims cited / citable claims. */
  claim_coverage: number | null;
}

export interface JudgeAggregate {
  requested: boolean;
  scored_answers: number;
  failed_answers: number;
  cache_hits: number;
  api_calls: number;
}

export interface GenerationSummary {
  answers: number;
  citation: CitationAggregate;
  faithfulness: FaithfulnessSummary;
  judge: JudgeAggregate;
}

export interface ArmGenerationSummary extends GenerationSummary {
  arm: BenchmarkArm;
  run_id: string;
}

export interface GenerationMetricsReport {
  schema_version: "generation-metrics-v1";
  generated_at: string;
  dataset_version: string;
  dataset_hash: string;
  annotations_hash: string;
  judge_identity: {
    provider: string;
    model: string;
    base_url: string;
    prompt_version: string;
    temperature: number;
    max_tokens: number;
    concurrency: number;
  } | null;
  runs: Record<string, string>;
  arms: ArmGenerationSummary[];
  overall: GenerationSummary;
  answers: AnswerMetricRecord[];
}

export interface ComputeGenerationMetricsOptions {
  packageRoot: string;
  arms?: readonly BenchmarkArm[];
  runs?: Partial<Record<BenchmarkArm, string>>;
  /** Per-arm answer limit, for a small cached subset. */
  limit?: number;
  judge?: JudgeRunner | null;
  /** Identity of the judge endpoint, recorded in the report. */
  judgeIdentity?: { provider: string; model: string; baseUrl: string } | null;
  /** Parallel judge requests; 1 is the free-tier-safe default. */
  judgeConcurrency?: number;
  tracePaths?: { base: string; graph: string };
  onProgress?: (event: {
    done: number;
    total: number;
    questionId: string;
    cached: boolean;
  }) => void;
}

function emptyCitationAggregate(): CitationAggregate {
  return {
    applicable_answers: 0,
    markers_total: 0,
    supported: 0,
    unsupported: 0,
    unverifiable: 0,
    invalid: 0,
    not_a_claim: 0,
    precision_rate: null,
    verifiable_rate: null,
    expected_facts_total: 0,
    expected_facts_stated: 0,
    expected_facts_cited: 0,
    fact_coverage: null,
    citable_claims: 0,
    cited_claims: 0,
    claim_coverage: null,
  };
}

function rate(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

export function aggregateCitations(records: readonly AnswerMetricRecord[]): CitationAggregate {
  const aggregate = emptyCitationAggregate();
  for (const record of records) {
    if (!record.citation || !record.citation.applicable) continue;
    aggregate.applicable_answers += 1;
    const p = record.citation.precision;
    aggregate.markers_total += p.markers_total;
    aggregate.supported += p.supported;
    aggregate.unsupported += p.unsupported;
    aggregate.unverifiable += p.unverifiable;
    aggregate.invalid += p.invalid;
    aggregate.not_a_claim += p.not_a_claim;
    const c = record.citation.coverage;
    aggregate.expected_facts_total += c.expected_facts_total;
    aggregate.expected_facts_stated += c.expected_facts_stated;
    aggregate.expected_facts_cited += c.expected_facts_cited;
    aggregate.citable_claims += c.citable_claims;
    aggregate.cited_claims += c.cited_claims;
  }
  aggregate.precision_rate = rate(
    aggregate.supported,
    aggregate.supported + aggregate.unsupported + aggregate.invalid,
  );
  aggregate.verifiable_rate = rate(
    aggregate.supported,
    aggregate.supported + aggregate.unsupported,
  );
  aggregate.fact_coverage = rate(aggregate.expected_facts_cited, aggregate.expected_facts_stated);
  aggregate.claim_coverage = rate(aggregate.cited_claims, aggregate.citable_claims);
  return aggregate;
}

export function aggregateFaithfulness(records: readonly AnswerMetricRecord[]): FaithfulnessSummary {
  const claims: VerifiedJudgeClaim[] = [];
  let answers = 0;
  let noClaim = 0;
  for (const record of records) {
    if (record.judge.status !== "scored") continue;
    answers += 1;
    if (record.judge.no_claim) noClaim += 1;
    claims.push(...(record.judge.claims ?? []));
  }
  return summarizeFaithfulness(claims, answers, noClaim);
}

function aggregateJudge(
  records: readonly AnswerMetricRecord[],
  requested: boolean,
): JudgeAggregate {
  const aggregate: JudgeAggregate = {
    requested,
    scored_answers: 0,
    failed_answers: 0,
    cache_hits: 0,
    api_calls: 0,
  };
  for (const record of records) {
    if (record.judge.status === "failed") {
      aggregate.failed_answers += 1;
      continue;
    }
    if (record.judge.status !== "scored") continue;
    aggregate.scored_answers += 1;
    if (record.judge.cached) aggregate.cache_hits += 1;
    else aggregate.api_calls += 1;
  }
  return aggregate;
}

export function summarizeGeneration(
  records: readonly AnswerMetricRecord[],
  judgeRequested: boolean,
): GenerationSummary {
  return {
    answers: records.length,
    citation: aggregateCitations(records),
    faithfulness: aggregateFaithfulness(records),
    judge: aggregateJudge(records, judgeRequested),
  };
}

interface LoadedAnswer {
  question: Question;
  annotation: GoldAnnotation;
  content: string;
  evidence: ReturnType<typeof passagesToEvidence>;
}

async function loadArmAnswers(
  arm: BenchmarkArm,
  runId: string,
  packageRoot: string,
  questions: readonly Question[],
  annotations: Map<string, GoldAnnotation>,
  tracePaths: { base: string; graph: string },
): Promise<LoadedAnswer[]> {
  const runsDir = join(packageRoot, "runs");
  const meta = await readRunMetadata(runsDir, runId);
  if (!meta) throw new Error(`run ${runId} not found under ${runsDir}`);
  if ((meta.run_mode ?? "raw") !== arm) {
    throw new Error(`run ${runId} is a ${meta.run_mode ?? "raw"} run, not a ${arm} run`);
  }
  const responses = await readResponses(runsDir, runId);
  const byQuestion = new Map(
    responses.map((response) => [response.question_id, response] as const),
  );

  let evidenceFor: (questionId: string) => LoadedAnswer["evidence"];
  if (arm === "raw") {
    evidenceFor = () => [];
  } else if (arm === "oracle") {
    evidenceFor = (questionId) => annotations.get(questionId)?.evidence_bundle ?? [];
  } else {
    const trace = await loadArmTrace(arm, tracePaths);
    const gateway = createTraceGateway(trace, { ordering: ARM_RETRIEVAL_ORDERING[arm] });
    evidenceFor = (questionId) => passagesToEvidence(gateway.search(questionId));
  }

  const loaded: LoadedAnswer[] = [];
  for (const question of questions) {
    const response = byQuestion.get(question.question_id);
    const annotation = annotations.get(question.question_id);
    if (!response || !annotation) continue;
    loaded.push({
      question,
      annotation,
      content: response.content,
      evidence: evidenceFor(question.question_id),
    });
  }
  return loaded;
}

/**
 * Computes the report. Judge calls run in one batch across all selected arms
 * so pacing and the worker pool are shared; the per-answer records keep the
 * arm order of `BENCHMARK_ARMS`.
 */
export async function computeGenerationMetrics(
  options: ComputeGenerationMetricsOptions,
): Promise<GenerationMetricsReport> {
  const arms = options.arms && options.arms.length > 0 ? options.arms : BENCHMARK_ARMS;
  const questions = await loadQuestionsFromFile(
    join(options.packageRoot, "data", "v1", "questions.jsonl"),
  );
  const annotationsList = await loadGoldAnnotationsFromFile(
    join(options.packageRoot, "data", "v1", "gold_annotations.jsonl"),
  );
  const annotations = new Map(annotationsList.map((a) => [a.question_id, a] as const));
  const tracePaths = options.tracePaths ?? {
    base: join(options.packageRoot, "data", "v1", "retrieval-trace.jsonl"),
    graph: join(options.packageRoot, "data", "v1", "retrieval-trace-graph.jsonl"),
  };

  const records: AnswerMetricRecord[] = [];
  const judgeInputs: JudgeInput[] = [];
  const judgeSlots: number[] = [];
  const runIds: Record<string, string> = {};

  for (const arm of arms) {
    const runId = options.runs?.[arm] ?? DEFAULT_ANSWER_RUNS[arm];
    runIds[arm] = runId;
    const selectedQuestions =
      options.limit === undefined ? questions : questions.slice(0, options.limit);
    const answers = await loadArmAnswers(
      arm,
      runId,
      options.packageRoot,
      selectedQuestions,
      annotations,
      tracePaths,
    );
    for (const answer of answers) {
      const citation =
        answer.evidence.length === 0
          ? null
          : computeCitationCompleteness({
              answer: answer.content,
              question: answer.question.question,
              evidence: answer.evidence,
              expectedFacts: answer.annotation.expected_facts,
            });
      const record: AnswerMetricRecord = {
        arm,
        run_id: runId,
        question_id: answer.question.question_id,
        response_content_hash: sha256(answer.content),
        evidence_passage_count: answer.evidence.length,
        citation,
        judge: {
          status:
            options.judge && answer.evidence.length > 0
              ? "scored"
              : answer.evidence.length === 0
                ? "not_applicable"
                : "not_requested",
        },
      };
      if (options.judge && answer.evidence.length > 0) {
        judgeSlots.push(records.length);
        judgeInputs.push({
          arm,
          questionId: answer.question.question_id,
          question: answer.question.question,
          answer: answer.content,
          evidence: answer.evidence,
        });
      }
      records.push(record);
    }
  }

  if (options.judge && judgeInputs.length > 0) {
    const batchOptions = options.onProgress ? { onProgress: options.onProgress } : {};
    const outcomes = await runJudgeBatch(judgeInputs, options.judge, {
      concurrency: options.judgeConcurrency ?? 1,
      ...batchOptions,
    });
    outcomes.forEach((outcome: JudgeOutcome, index) => {
      const slot = judgeSlots[index]!;
      records[slot]!.judge =
        outcome.status === "scored"
          ? {
              status: "scored",
              cached: outcome.cached,
              cache_key: outcome.cache_key,
              no_claim: outcome.no_claim,
              claims: outcome.claims,
            }
          : { status: "failed", error: outcome.error ?? "unknown judge failure" };
    });
  }

  const armSummaries: ArmGenerationSummary[] = arms.map((arm) => {
    const armRecords = records.filter((record) => record.arm === arm);
    const summary = summarizeGeneration(armRecords, Boolean(options.judge));
    return { arm, run_id: runIds[arm]!, ...summary };
  });

  return {
    schema_version: "generation-metrics-v1",
    generated_at: new Date().toISOString(),
    dataset_version: "v1",
    dataset_hash: hashQuestions(questions),
    annotations_hash: sha256(JSON.stringify(annotationsList)),
    judge_identity: options.judge
      ? {
          provider: options.judgeIdentity?.provider ?? "unknown",
          model: options.judgeIdentity?.model ?? "unknown",
          base_url: options.judgeIdentity?.baseUrl ?? "unknown",
          prompt_version: JUDGE_PROMPT_VERSION,
          temperature: JUDGE_TEMPERATURE,
          max_tokens: JUDGE_MAX_TOKENS,
          concurrency: options.judgeConcurrency ?? 1,
        }
      : null,
    runs: runIds,
    arms: armSummaries,
    overall: summarizeGeneration(records, Boolean(options.judge)),
    answers: records,
  };
}
