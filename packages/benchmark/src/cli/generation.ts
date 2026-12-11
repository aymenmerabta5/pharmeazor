import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { BENCHMARK_ARMS, isBenchmarkArm, type BenchmarkArm } from "../arms";
import { computeGenerationMetrics } from "../evaluation/generation-metrics";
import {
  createCachedJudge,
  createHttpJudgeTransport,
  createPacedTransport,
  JudgeConfigError,
  resolveJudgeConfig,
  type JudgeRunner,
} from "../evaluation/judge";
import { logger } from "../shared/logger";
import { armTracePaths, packageRoot, repositoryRoot, runsDir } from "./common";

function parseArms(value: string | undefined): BenchmarkArm[] {
  if (!value) return [...BENCHMARK_ARMS];
  const arms: BenchmarkArm[] = [];
  for (const part of value.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (!isBenchmarkArm(trimmed)) {
      throw new Error(`unknown arm "${trimmed}". Valid values: ${BENCHMARK_ARMS.join(", ")}`);
    }
    if (!arms.includes(trimmed)) arms.push(trimmed);
  }
  if (arms.length === 0) throw new Error("--arms selected no arm");
  return arms;
}

function resolveOutPath(value: string | undefined): string {
  if (!value) return join(runsDir(), "generation-metrics", "generation-metrics.json");
  return resolve(repositoryRoot(), value);
}

/**
 * `benchmark generation metrics` writes one machine-readable report with the
 * deterministic citation proxy for every selected arm and, with `--judge`, the
 * cached per-claim faithfulness verdicts.
 */
export async function runGenerationMetrics(flags: Record<string, string>): Promise<number> {
  let arms: BenchmarkArm[];
  try {
    arms = parseArms(flags.arms);
  } catch (error) {
    logger.error((error as Error).message);
    return 1;
  }

  const limit = flags.limit === undefined ? undefined : Number.parseInt(flags.limit, 10);
  if (limit !== undefined && (!Number.isInteger(limit) || limit <= 0)) {
    logger.error(`--limit must be a positive integer, got ${flags.limit}`);
    return 1;
  }

  const concurrency = flags.concurrency === undefined ? 1 : Number.parseInt(flags.concurrency, 10);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) {
    logger.error(`--concurrency must be an integer between 1 and 4, got ${flags.concurrency}`);
    return 1;
  }

  const runs: Partial<Record<BenchmarkArm, string>> = {};
  for (const arm of BENCHMARK_ARMS) {
    const value = flags[`run-${arm}`];
    if (value) runs[arm] = value;
  }

  const wantJudge = flags.judge === "true";
  let judge: JudgeRunner | null = null;
  let judgeIdentity: { provider: string; model: string; baseUrl: string } | null = null;
  let judgeUnavailable = false;

  if (wantJudge) {
    try {
      const env: Record<string, string | undefined> = { ...process.env };
      if (flags.provider) env.JUDGE_PROVIDER = flags.provider;
      if (flags.model) env.JUDGE_MODEL_ID = flags.model;
      const config = resolveJudgeConfig(env);
      const delayMs = flags["delay-ms"] === undefined ? 1_000 : Number(flags["delay-ms"]);
      if (!Number.isFinite(delayMs) || delayMs < 0) {
        logger.error(`--delay-ms must be a non-negative number, got ${flags["delay-ms"]}`);
        return 1;
      }
      const transport = createPacedTransport(createHttpJudgeTransport({ config }), {
        minIntervalMs: delayMs,
      });
      const cacheDir = flags["cache-dir"]
        ? resolve(repositoryRoot(), flags["cache-dir"])
        : join(runsDir(), "generation-metrics", "judge-cache");
      judge = createCachedJudge({ transport, cacheDir, config });
      judgeIdentity = { provider: config.provider, model: config.model, baseUrl: config.baseUrl };
      logger.info("faithfulness judge enabled", {
        provider: config.provider,
        model: config.model,
        temperature: 0,
        concurrency,
        cache_dir: cacheDir,
      });
    } catch (error) {
      if (!(error instanceof JudgeConfigError)) throw error;
      logger.error(`${error.message}; writing the citation-only report`);
      judgeUnavailable = true;
    }
  }

  const report = await computeGenerationMetrics({
    packageRoot: packageRoot(),
    arms,
    runs,
    ...(limit === undefined ? {} : { limit }),
    judge,
    ...(judgeIdentity ? { judgeIdentity } : {}),
    judgeConcurrency: concurrency,
    tracePaths: armTracePaths(),
    onProgress: (event) => {
      if (event.done % 10 === 0 || event.done === event.total) {
        logger.info(
          `judged ${event.done}/${event.total} (last ${event.questionId}, cached=${event.cached})`,
        );
      }
    },
  });

  const out = resolveOutPath(flags.out);
  await mkdir(dirname(out), { recursive: true });
  await Bun.write(out, `${JSON.stringify(report, null, 2)}\n`);

  logger.info("generation metrics written", {
    path: out,
    arms: report.arms.map((arm) => arm.arm),
    answers: report.answers.length,
    faithfulness_rate: report.overall.faithfulness.rate,
    faithfulness_denominator:
      report.overall.faithfulness.supported + report.overall.faithfulness.unsupported,
    no_claim_answers: report.overall.faithfulness.no_claim_answers,
    citation_precision: report.overall.citation.precision_rate,
    fact_coverage: report.overall.citation.fact_coverage,
    judge_cache_hits: judge?.stats().hits ?? 0,
    judge_api_calls: judge?.stats().misses ?? 0,
    judge_failed: report.overall.judge.failed_answers,
  });

  if (judgeUnavailable) return 1;
  if (report.overall.judge.failed_answers > 0) return 1;
  return 0;
}
