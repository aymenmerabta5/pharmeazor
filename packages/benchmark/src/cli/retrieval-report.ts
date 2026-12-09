/**
 * Retrieval report V2.
 *
 *   bun run retrieval:report:v2 -- --trace packages/benchmark/data/v2/retrieval-trace.jsonl --label candidate
 *
 * Add `--baseline <trace>` to pair the candidate's rerank order against another
 * trace's rerank order over the same gold set. When the baseline ran against a
 * different index (a re-chunk), pass `--baseline-gold <file>`: the paired deltas
 * then compare each trace to the labels of its own index. The label sets must
 * describe the same questions, which `gold_evidence-v2labels.jsonl` guarantees.
 *
 * Reports exact-id and exact-evidence metrics, per language, diversity and
 * latency, and a paired comparison of fusion order against rerank order over
 * the same returned passages. The paired interval is a deterministic bootstrap
 * over per-question deltas; it answers "did the reranker move this metric for
 * these questions", not "is this true of all possible questions".
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { sha256 } from "../shared/hash";
import {
  computeEvidenceMetrics,
  parseEvidenceGoldJsonl,
  indexEvidenceGold,
} from "../retrieval/evidence";
import { loadRetrievalTrace, orderTraceChunks } from "../retrieval/trace";
import type { RetrievalTraceRow, TraceChunk } from "../retrieval/types";

const DEFAULT_TRACE = resolve("packages/benchmark/data/v2/retrieval-trace.jsonl");
const DEFAULT_GOLD = resolve("packages/benchmark/data/v2/gold_evidence.jsonl");
const DEFAULT_QUESTIONS = resolve("packages/benchmark/data/v1/questions.jsonl");
const DEFAULT_OUT = resolve("packages/benchmark/data/v2/report.json");

interface QuestionRow {
  readonly question_id: string;
  readonly language: string;
}

function argument(name: string, fallback: string): string {
  const index = process.argv.indexOf(`--${name}`);
  return index !== -1 && process.argv[index + 1] ? process.argv[index + 1]! : fallback;
}

function flag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function orderByRerank(row: RetrievalTraceRow): readonly TraceChunk[] {
  const score = (chunk: TraceChunk): number => {
    const value = chunk.scores?.["rerank"];
    return typeof value === "number" && Number.isFinite(value) ? value : Number.NEGATIVE_INFINITY;
  };
  return [...row.chunks].sort(
    (left, right) => score(right) - score(left) || left.rank - right.rank,
  );
}

function withChunks(row: RetrievalTraceRow, chunks: readonly TraceChunk[]): RetrievalTraceRow {
  return { ...row, chunks };
}

/** Deterministic xorshift so the bootstrap interval is reproducible. */
function random(seed: number): () => number {
  let state = seed >>> 0 || 0x9e3779b9;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

interface PairedResult {
  readonly metric: string;
  readonly n: number;
  readonly mean_delta: number;
  readonly ci95_low: number;
  readonly ci95_high: number;
  readonly wins: number;
  readonly losses: number;
  readonly ties: number;
}

function pairedDeltas(
  baseline: readonly { question_id: string; metrics: Record<string, number> }[],
  candidate: readonly { question_id: string; metrics: Record<string, number> }[],
  label: string,
  field: string,
): PairedResult {
  const byId = new Map(candidate.map((row) => [row.question_id, row]));
  const deltas: number[] = [];
  let wins = 0;
  let losses = 0;
  let ties = 0;
  for (const row of baseline) {
    const other = byId.get(row.question_id);
    if (!other) continue;
    const delta = (other.metrics[field] ?? 0) - (row.metrics[field] ?? 0);
    deltas.push(delta);
    if (delta > 1e-9) wins += 1;
    else if (delta < -1e-9) losses += 1;
    else ties += 1;
  }
  const mean =
    deltas.length === 0 ? 0 : deltas.reduce((total, value) => total + value, 0) / deltas.length;
  const next = random(0x5eed);
  const samples: number[] = [];
  if (deltas.length > 0) {
    for (let iteration = 0; iteration < 5_000; iteration += 1) {
      let total = 0;
      for (let draw = 0; draw < deltas.length; draw += 1) {
        total += deltas[Math.floor(next() * deltas.length)]!;
      }
      samples.push(total / deltas.length);
    }
  }
  samples.sort((left, right) => left - right);
  const low = samples.length === 0 ? 0 : samples[Math.floor(0.025 * samples.length)]!;
  const high = samples.length === 0 ? 0 : samples[Math.floor(0.975 * samples.length)]!;
  return {
    metric: label,
    n: deltas.length,
    mean_delta: mean,
    ci95_low: low,
    ci95_high: high,
    wins,
    losses,
    ties,
  };
}

function percent(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

function fixed(value: number, digits = 4): string {
  return value.toFixed(digits);
}

interface BaselineMetrics {
  readonly path: string;
  readonly traceHash: string;
  readonly configHash: string;
  readonly rerank: ReturnType<typeof computeEvidenceMetrics>;
}

/**
 * Load a comparison trace and score it in rerank order with the same gold and
 * language map as the candidate trace. The paired deltas then answer "what did
 * this change move, question by question", not "are these two runs different
 * on average".
 */
async function loadBaseline(
  path: string,
  gold: ReturnType<typeof indexEvidenceGold>,
  languageByQuestion: ReadonlyMap<string, string>,
): Promise<BaselineMetrics> {
  const trace = await loadRetrievalTrace(path);
  const rows = [...trace.rows.values()].map((row) => withChunks(row, orderByRerank(row)));
  return {
    path,
    traceHash: trace.traceHash,
    configHash: trace.configHash,
    rerank: computeEvidenceMetrics({
      rows,
      gold,
      languageByQuestion,
      configHash: trace.configHash,
      traceHash: trace.traceHash,
    }),
  };
}

async function main(): Promise<void> {
  const tracePath = resolve(argument("trace", DEFAULT_TRACE));
  const goldPath = resolve(argument("gold", DEFAULT_GOLD));
  const questionsPath = resolve(argument("questions", DEFAULT_QUESTIONS));
  const outPath = resolve(argument("out", DEFAULT_OUT));
  const label = argument("label", "candidate");
  const baselineArg = argument("baseline", "");
  const baselineGoldArg = argument("baseline-gold", "");

  const trace = await loadRetrievalTrace(tracePath);
  const goldText = await readFile(goldPath, "utf8");
  const gold = indexEvidenceGold(parseEvidenceGoldJsonl(goldText));
  const baselineGold = baselineGoldArg
    ? indexEvidenceGold(parseEvidenceGoldJsonl(await readFile(resolve(baselineGoldArg), "utf8")))
    : gold;
  const questions = (await readFile(questionsPath, "utf8"))
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as QuestionRow);
  const languageByQuestion = new Map(
    questions.map((question) => [question.question_id, question.language]),
  );

  const rows = [...trace.rows.values()];
  const rerankRows = rows.map((row) => withChunks(row, orderByRerank(row)));
  const fusionRows = rows.map((row) => withChunks(row, orderTraceChunks(row, "fusion")));

  const rerankMetrics = computeEvidenceMetrics({
    rows: rerankRows,
    gold,
    languageByQuestion,
    configHash: trace.configHash,
    traceHash: trace.traceHash,
  });
  const fusionMetrics = computeEvidenceMetrics({
    rows: fusionRows,
    gold,
    languageByQuestion,
    configHash: trace.configHash,
    traceHash: trace.traceHash,
  });

  const pairedMetrics: ReadonlyArray<
    readonly [string, keyof (typeof rerankMetrics.per_question)[number]["metrics"]]
  > = [
    ["evidence_recall@1", "evidence1"],
    ["evidence_recall@5", "evidence5"],
    ["evidence_recall@10", "evidence10"],
    ["evidence_mrr", "evidenceMrr"],
    ["evidence_ndcg", "evidenceNdcg"],
    ["exact_recall@10", "exact10"],
  ];
  const paired = pairedMetrics.map(([name, field]) =>
    pairedDeltas(
      fusionMetrics.per_question.map((row) => ({
        question_id: row.question_id,
        metrics: row.metrics as unknown as Record<string, number>,
      })),
      rerankMetrics.per_question.map((row) => ({
        question_id: row.question_id,
        metrics: row.metrics as unknown as Record<string, number>,
      })),
      name,
      field,
    ),
  );

  const baseline = baselineArg
    ? await loadBaseline(resolve(baselineArg), baselineGold, languageByQuestion)
    : undefined;
  const baselinePaired = baseline
    ? pairedMetrics.map(([name, field]) =>
        pairedDeltas(
          baseline.rerank.per_question.map((row) => ({
            question_id: row.question_id,
            metrics: row.metrics as unknown as Record<string, number>,
          })),
          rerankMetrics.per_question.map((row) => ({
            question_id: row.question_id,
            metrics: row.metrics as unknown as Record<string, number>,
          })),
          name,
          field,
        ),
      )
    : undefined;

  const report = {
    schema_version: "retrieval-report-v2",
    label,
    trace: { path: tracePath, hash: trace.traceHash, configHash: trace.configHash },
    gold: {
      path: goldPath,
      hash: sha256(goldText),
      questions: gold.rows.length,
      clusters: gold.rows.reduce((total, row) => total + row.evidence.length, 0),
    },
    questions: rerankMetrics.questions,
    rerank: rerankMetrics,
    fusion: fusionMetrics,
    paired_fusion_to_rerank: paired,
    ...(baseline && baselinePaired
      ? {
          baseline: {
            path: baseline.path,
            hash: baseline.traceHash,
            configHash: baseline.configHash,
            gold: {
              path: resolve(baselineGoldArg || goldPath),
              hash: baselineGoldArg
                ? sha256(await readFile(resolve(baselineGoldArg), "utf8"))
                : sha256(goldText),
            },
            rerank: baseline.rerank.averages,
          },
          paired_candidate_minus_baseline: baselinePaired,
        }
      : {}),
  };

  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(report, null, 2) + "\n", "utf8");

  if (!flag("quiet")) {
    const lines = [
      `# Retrieval report (${label})`,
      "",
      `Trace: \`${tracePath}\``,
      `Gold: \`${goldPath}\``,
      "",
      "| metric | fusion | rerank | delta |",
      "| --- | ---: | ---: | ---: |",
    ];
    const metrics: Array<[string, number, number]> = [
      [
        "exact_recall@1",
        fusionMetrics.averages["exact_recall@1"],
        rerankMetrics.averages["exact_recall@1"],
      ],
      [
        "exact_recall@5",
        fusionMetrics.averages["exact_recall@5"],
        rerankMetrics.averages["exact_recall@5"],
      ],
      [
        "exact_recall@10",
        fusionMetrics.averages["exact_recall@10"],
        rerankMetrics.averages["exact_recall@10"],
      ],
      [
        "evidence_recall@1",
        fusionMetrics.averages["evidence_recall@1"],
        rerankMetrics.averages["evidence_recall@1"],
      ],
      [
        "evidence_recall@5",
        fusionMetrics.averages["evidence_recall@5"],
        rerankMetrics.averages["evidence_recall@5"],
      ],
      [
        "evidence_recall@10",
        fusionMetrics.averages["evidence_recall@10"],
        rerankMetrics.averages["evidence_recall@10"],
      ],
      ["exact_mrr", fusionMetrics.averages.exact_mrr, rerankMetrics.averages.exact_mrr],
      ["evidence_mrr", fusionMetrics.averages.evidence_mrr, rerankMetrics.averages.evidence_mrr],
      ["exact_ndcg", fusionMetrics.averages.exact_ndcg, rerankMetrics.averages.exact_ndcg],
      ["evidence_ndcg", fusionMetrics.averages.evidence_ndcg, rerankMetrics.averages.evidence_ndcg],
      [
        "candidate_exact_recall@50",
        fusionMetrics.averages["candidate_exact_recall@50"],
        rerankMetrics.averages["candidate_exact_recall@50"],
      ],
      [
        "candidate_evidence_recall@50",
        fusionMetrics.averages["candidate_evidence_recall@50"],
        rerankMetrics.averages["candidate_evidence_recall@50"],
      ],
      [
        "candidate_evidence_recall@pool",
        fusionMetrics.averages["candidate_evidence_recall@pool"],
        rerankMetrics.averages["candidate_evidence_recall@pool"],
      ],
    ];
    for (const [name, fusion, rerank] of metrics) {
      const delta = rerank - fusion;
      lines.push(
        `| ${name} | ${percent(fusion)} | ${percent(rerank)} | ${delta >= 0 ? "+" : ""}${(delta * 100).toFixed(2)} pp |`,
      );
    }
    lines.push(
      "",
      "## Per language (rerank order)",
      "",
      "| language | n | exact R@10 | evidence R@10 | evidence MRR | cand. evidence R@50 | cand. evidence R@pool |",
      "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    );
    for (const [language, block] of Object.entries(rerankMetrics.per_language)) {
      lines.push(
        `| ${language} | ${block.questions} | ${percent(block["exact_recall@10"])} | ${percent(block["evidence_recall@10"])} | ${fixed(block.evidence_mrr)} | ${percent(block["candidate_evidence_recall@50"])} | ${percent(block["candidate_evidence_recall@pool"])} |`,
      );
    }
    lines.push(
      "",
      "## Diversity and latency",
      "",
      `- distinct artifacts in top-12: ${fixed(rerankMetrics.diversity.distinct_artifacts_top12, 2)}`,
      `- duplicate-evidence slots in top-12: ${fixed(rerankMetrics.diversity.duplicate_slots_top12, 2)}`,
      `- largest artifact share of top-12: ${percent(rerankMetrics.diversity.max_artifact_share_top12)}`,
      `- distinct medicines in top-12: ${fixed(rerankMetrics.diversity.distinct_medicines_top12, 2)}`,
      `- duplicate share of candidate@50: ${percent(rerankMetrics.diversity.duplicate_share_candidates50)}`,
      `- candidate pool (mean): ${fixed(rerankMetrics.averages.candidate_pool_size, 1)} · candidate evidence R@pool: ${percent(rerankMetrics.averages["candidate_evidence_recall@pool"])}`,
      `- latency mean/p50/p95: ${fixed(rerankMetrics.latency.mean_ms, 1)} / ${fixed(rerankMetrics.latency.p50_ms, 1)} / ${fixed(rerankMetrics.latency.p95_ms, 1)} ms`,
      "",
      "## Paired fusion -> rerank",
      "",
      "| metric | n | mean delta | 95% CI | W/L/T |",
      "| --- | ---: | ---: | --- | --- |",
    );
    for (const row of paired) {
      lines.push(
        `| ${row.metric} | ${row.n} | ${row.mean_delta >= 0 ? "+" : ""}${fixed(row.mean_delta)} | [${fixed(row.ci95_low)}, ${fixed(row.ci95_high)}] | ${row.wins}/${row.losses}/${row.ties} |`,
      );
    }
    if (baseline && baselinePaired) {
      lines.push(
        "",
        `## Paired baseline -> candidate (rerank order, \`${baseline.path}\`)`,
        "",
        "| metric | n | mean delta | 95% CI | W/L/T |",
        "| --- | ---: | ---: | --- | --- |",
      );
      for (const row of baselinePaired) {
        lines.push(
          `| ${row.metric} | ${row.n} | ${row.mean_delta >= 0 ? "+" : ""}${fixed(row.mean_delta)} | [${fixed(row.ci95_low)}, ${fixed(row.ci95_high)}] | ${row.wins}/${row.losses}/${row.ties} |`,
        );
      }
    }
    console.log(lines.join("\n"));
  }

  console.log(`report_written=${outPath}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
