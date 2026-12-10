import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { logger } from "../shared/logger";
import { loadGoldAnnotationsFromFile } from "../dataset/gold-loader";
import { compareRetrievalOrderings, type RetrievalComparison } from "../retrieval/compare";
import { computeRetrievalMetrics } from "../retrieval/metrics";
import { loadRetrievalTrace } from "../retrieval/trace";
import { dataV1Path, runsDir } from "./common";

const BASELINE_NAME = "retrieval-baseline.json";
const METRICS_NAME = "retrieval-metrics.json";
const COMPARISON_NAME = "retrieval-comparison.json";
const TOLERANCE = 0.01;

export async function runRetrievalEvaluate(flags: Record<string, string>): Promise<number> {
  const trace = await loadRetrievalTrace(dataV1Path("retrieval-trace.jsonl"));
  const annotations = await loadGoldAnnotationsFromFile(dataV1Path("gold_annotations.jsonl"));
  const metrics = computeRetrievalMetrics(
    [...trace.rows.values()],
    annotations,
    trace.configHash,
    trace.traceHash,
  );

  const outputDir = runsDir();
  await mkdir(outputDir, { recursive: true });
  await writeFile(join(outputDir, METRICS_NAME), JSON.stringify(metrics, null, 2) + "\n", "utf8");

  const baselinePath = join(outputDir, BASELINE_NAME);
  interface Baseline {
    readonly averages?: (typeof metrics)["averages"];
    readonly configHash?: string;
    readonly traceHash?: string;
  }
  let baseline: Baseline | null = null;
  try {
    baseline = JSON.parse(await readFile(baselinePath, "utf8")) as Baseline;
  } catch {
    baseline = null;
  }

  if (flags["write-baseline"] === "true") {
    await writeFile(
      baselinePath,
      JSON.stringify({ generated_at: new Date().toISOString(), ...metrics }, null, 2) + "\n",
      "utf8",
    );
    logger.info(
      `retrieval baseline written {"path":"${BASELINE_NAME}","questions":${metrics.questions}}`,
    );
    return 0;
  }

  // A missing baseline is a failure, not a silent re-baseline: otherwise the
  // first CI run after someone deletes the file always passes.
  if (!baseline?.averages) {
    logger.error(
      `retrieval baseline is missing (${BASELINE_NAME}); record one deliberately with --write-baseline true`,
    );
    return 1;
  }
  // The stored identity is part of the baseline: a different trace with similar
  // scores must not be accepted as the same measurement.
  if (baseline.configHash && baseline.configHash !== trace.configHash) {
    logger.error(
      `retrieval config changed: baseline ${baseline.configHash.slice(0, 12)}… vs trace ${trace.configHash.slice(0, 12)}…; re-record the baseline deliberately`,
    );
    return 1;
  }
  if (baseline.traceHash && baseline.traceHash !== trace.traceHash) {
    logger.error(
      `retrieval trace changed: baseline ${baseline.traceHash.slice(0, 12)}… vs current ${trace.traceHash.slice(0, 12)}…; re-record the baseline deliberately`,
    );
    return 1;
  }

  const regressions: string[] = [];
  // Iterate the baseline, not the current metrics: a metric deleted from the
  // metric module must not silently stop being gated.
  for (const [name, previous] of Object.entries(baseline.averages)) {
    if (typeof previous !== "number") continue;
    const value = metrics.averages[name as keyof typeof metrics.averages];
    if (typeof value !== "number") {
      regressions.push(`${name}: no longer computed`);
      continue;
    }
    if (value < previous - TOLERANCE) {
      regressions.push(`${name}: ${previous.toFixed(4)} -> ${value.toFixed(4)}`);
    }
  }
  if (regressions.length > 0) {
    logger.error(`retrieval regression: ${regressions.join("; ")}`);
    return 1;
  }

  logger.info(
    `retrieval gate passed {"questions":${metrics.questions},"configHash":"${trace.configHash.slice(0, 12)}…"}`,
  );
  return 0;
}

const COMPARISON_METRICS = [
  ["recall@1", "Recall@1"],
  ["recall@5", "Recall@5"],
  ["recall@10", "Recall@10"],
  ["precision@5", "Precision@5"],
  ["precision@10", "Precision@10"],
  ["mrr", "MRR"],
  ["ndcg@10", "nDCG@10"],
] as const;

function formatDelta(value: number): string {
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(4)}`;
}

function comparisonMarkdown(comparison: RetrievalComparison): string {
  const depth = comparison.depth;
  const lines = [
    `Equal-depth ordering comparison: ${comparison.questions} questions, ` +
      `${depth} recorded passages per question.`,
    `The trace is reranker-selected; both columns reorder the same ${depth} passages, ` +
      "so this is an ordering ablation, not a full reranker-off arm.",
    `configHash: ${comparison.configHash}`,
    `traceHash: ${comparison.traceHash}`,
    "",
    `| Metric | Fusion order (same ${depth}) | Rerank order (same ${depth}) | Delta (rerank - fusion) |`,
    "| --- | ---: | ---: | ---: |",
  ];
  for (const [key, label] of COMPARISON_METRICS) {
    const fusion = comparison.fusion[key];
    const rerank = comparison.rerank[key];
    lines.push(
      `| ${label} | ${fusion.toFixed(4)} | ${rerank.toFixed(4)} | ${formatDelta(rerank - fusion)} |`,
    );
  }
  lines.push(
    "",
    `Candidate list (shared, before reranking): ` +
      `recall@20 ${comparison.candidate.recall_at_20.toFixed(4)}, ` +
      `recall@50 ${comparison.candidate.recall_at_50.toFixed(4)}.`,
  );

  const changed = comparison.per_question.filter((row) => row.delta !== 0);
  lines.push("", `Questions whose Recall@10 changed (${changed.length}/${comparison.questions}):`);
  if (changed.length === 0) {
    lines.push("", "None.");
  } else {
    lines.push(
      "",
      "| Question | Refs | Fusion | Reranked | Delta |",
      "| --- | ---: | ---: | ---: | ---: |",
    );
    for (const row of changed) {
      lines.push(
        `| ${row.question_id} | ${row.references} | ${row.fusion_recall_at_10.toFixed(2)} | ` +
          `${row.rerank_recall_at_10.toFixed(2)} | ${formatDelta(row.delta)} |`,
      );
    }
  }
  return lines.join("\n") + "\n";
}

/**
 * Reorders the same recorded passages by RRF and by cross-encoder and scores
 * both at the same depth. The gate keeps scoring the recorded order; this
 * command exists so the reranker delta cannot be measured against a deeper
 * fusion list again.
 *
 * The recorded passages were selected by the reranker. This isolates ordering
 * from set selection; it is not a reranker-off retrieval arm.
 */
export async function runRetrievalCompare(flags: Record<string, string>): Promise<number> {
  const trace = await loadRetrievalTrace(dataV1Path("retrieval-trace.jsonl"));
  const annotations = await loadGoldAnnotationsFromFile(dataV1Path("gold_annotations.jsonl"));
  const comparison = compareRetrievalOrderings(trace, annotations);

  if (comparison.depth < 10) {
    logger.warn(
      `comparison depth is ${comparison.depth}; Recall@10 is truncated to the returned list`,
    );
  }

  if (flags.write !== undefined) {
    const path =
      flags.write === "true" ? join(runsDir(), COMPARISON_NAME) : (flags.write as string);
    // Bun 1.4.5 raises EEXIST for `mkdir(..., { recursive: true })` on a
    // relative path containing `..`, even when the directory exists. Resolve
    // first so the documented `--write ../../docs/data/...` command works.
    await mkdir(resolve(dirname(path)), { recursive: true });
    await writeFile(path, JSON.stringify(comparison, null, 2) + "\n", "utf8");
    logger.info(`retrieval comparison written {"path":"${path}"}`);
  }

  if (flags.json === "true") {
    console.log(JSON.stringify(comparison, null, 2));
  } else {
    process.stdout.write(comparisonMarkdown(comparison));
  }
  return 0;
}
