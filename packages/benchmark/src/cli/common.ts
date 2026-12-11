import { join, resolve } from "node:path";
import { loadQuestionsFromFile } from "../dataset/loader";
import { hashQuestions } from "../dataset/hash";
import { CATEGORY_VALUES, type Category, type Question } from "../dataset/schema";
import { logger } from "../shared/logger";
import type { ChatRunProgress } from "../runner/chat";
import type { BenchmarkArm } from "../arms";
import { GRAPH_TRACE_NAME } from "../retrieval/trace";
import type { ArmTracePaths } from "../retrieval/arm-trace";

export interface ParsedArgs {
  command?: string;
  subcommand?: string;
  flags: Record<string, string>;
}

export function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = "true";
      }
    } else {
      positionals.push(arg);
    }
  }
  const [command, subcommand] = positionals;
  return { command, subcommand, flags };
}

export function packageRoot(): string {
  return join(import.meta.dir, "..", "..");
}

export function runsDir(): string {
  return join(packageRoot(), "runs");
}

export function cacheDir(): string {
  return join(packageRoot(), ".cache");
}

export function dataV1Path(name: string): string {
  return join(packageRoot(), "data", "v1", name);
}

/** Repo root, for operational overrides written relative to the checkout. */
export function repositoryRoot(): string {
  return join(packageRoot(), "..", "..");
}

/**
 * Trace files the retrieval arms read from the versioned dataset directory.
 *
 * The defaults are the committed V1 fixtures. `BENCHMARK_TRACE` and
 * `BENCHMARK_GRAPH_TRACE` point the generation arms at a trace recorded from
 * another index (for example the V2 database) without rewriting the fixture the
 * CI retrieval gate reads. Relative values resolve against the repository root.
 * Keep both variables set for the run, its evaluation and its arms report: they
 * resolve the trace again at each step.
 */
export function armTracePaths(): ArmTracePaths {
  const base = process.env.BENCHMARK_TRACE?.trim();
  const graph = process.env.BENCHMARK_GRAPH_TRACE?.trim();
  return {
    base: base ? resolve(repositoryRoot(), base) : dataV1Path("retrieval-trace.jsonl"),
    graph: graph ? resolve(repositoryRoot(), graph) : dataV1Path(GRAPH_TRACE_NAME),
  };
}

export function readGitSha(): string | null {
  try {
    const result = Bun.spawnSync(["git", "rev-parse", "HEAD"]);
    if (result.exitCode === 0) return new TextDecoder().decode(result.stdout).trim();
  } catch {
    // not in a git repo
  }
  return null;
}

export function generateRunId(prefix: BenchmarkArm): string {
  const now = new Date();
  const ymd = now.toISOString().slice(0, 10).replace(/-/g, "");
  const hms = now.toISOString().slice(11, 19).replace(/:/g, "");
  const hex = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${ymd}-${hms}-${hex}`;
}

export function printUsage(): void {
  console.log(`Usage:
  benchmark dataset validate [--questions <path>] [--annotations <path>]
  benchmark dataset stats    [--questions <path>]
  benchmark raw run          [--category <CAT>] [--limit <N>] [--allow-draft]
  benchmark raw resume       --run-id <ID>
  benchmark raw status       [--run-id <ID>]
  benchmark oracle run       [--category <CAT>] [--limit <N>] [--allow-draft]
  benchmark oracle resume    --run-id <ID>
  benchmark rag run          [--category <CAT>] [--limit <N>] [--allow-draft]
  benchmark rag resume       --run-id <ID>
  benchmark rag-rerank run   [--category <CAT>] [--limit <N>] [--allow-draft]
  benchmark rag-rerank resume --run-id <ID>
  benchmark rag-graph run    [--category <CAT>] [--limit <N>] [--allow-draft]
  benchmark rag-graph resume --run-id <ID>
  benchmark retrieval evaluate [--write-baseline]
  benchmark retrieval compare  [--json] [--write <path>]
  benchmark evaluate run     --run-id <ID> [--force]
  benchmark review prepare   --run-id <ID>
  benchmark review submit    --run-id <ID> --reviewer <ID> --file <path>
  benchmark summary          --run-id <ID>
  benchmark report           --run-id <ID>
  benchmark compare          --run-a <ID> --run-b <ID>
  benchmark arms report      [--raw <ID>] [--oracle <ID>] [--rag <ID>]
                             [--rag-rerank <ID>] [--rag-graph <ID>]
  benchmark generation metrics [--judge] [--arms <csv>] [--limit <N>] [--out <path>]
                             [--provider openrouter|groq] [--model <id>]
                             [--concurrency <N>] [--delay-ms <N>] [--cache-dir <path>]
                             [--run-raw <ID>] [--run-oracle <ID>] [--run-rag <ID>]
                             [--run-rag-rerank <ID>] [--run-rag-graph <ID>]
  benchmark reproduce        --run-id <ID>
`);
}

export function parseCategoryFlag(value: string | undefined): Category | undefined {
  if (!value) return undefined;
  if ((CATEGORY_VALUES as readonly string[]).includes(value)) return value as Category;
  const upper = value.toUpperCase();
  if ((CATEGORY_VALUES as readonly string[]).includes(upper)) return upper as Category;
  throw new Error(`unknown category "${value}". Valid values: ${CATEGORY_VALUES.join(", ")}`);
}

export interface DatasetSelection {
  all: Question[];
  selected: Question[];
  datasetHash: string;
}

/**
 * Loads the model-facing dataset and applies the CLI slice.
 *
 * `dataset_hash` always covers the whole file; `selection_hash` (computed by
 * the runner) covers the slice, so two different slices never compare as the
 * same experiment.
 */
export async function loadDatasetSelection(
  flags: Record<string, string>,
): Promise<DatasetSelection> {
  const all = await loadQuestionsFromFile(dataV1Path("questions.jsonl"));
  const category = parseCategoryFlag(flags.category);
  const filtered = category ? all.filter((q) => q.category === category) : all;

  let selected = filtered;
  if (flags.limit !== undefined) {
    const limit = Number.parseInt(flags.limit, 10);
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new Error(`--limit must be a positive integer, got ${flags.limit}`);
    }
    selected = filtered.slice(0, limit);
  }

  return { all, selected, datasetHash: hashQuestions(all) };
}

/**
 * Restricts a dataset to the exact ids stored on a run, preserving run order.
 * Throws when a stored id no longer exists, because silently dropping it would
 * change the experiment.
 */
export function selectStoredQuestions(
  all: readonly Question[],
  storedIds: readonly string[],
): Question[] {
  const byId = new Map(all.map((q) => [q.question_id, q] as const));
  const missing = storedIds.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    throw new Error(
      `the stored selection references question ids that no longer exist: ${missing.join(", ")}`,
    );
  }
  return storedIds.map((id) => byId.get(id)!);
}

export function logProgress(event: ChatRunProgress): void {
  if (event.phase === "started") {
    if (event.answered > 0) {
      logger.info(
        `resume: ${event.answered}/${event.total} already answered, ${event.pending} pending`,
      );
    } else {
      logger.info(`start: ${event.pending} questions queued (${event.total} total)`);
    }
    return;
  }
  if (event.phase === "rate_limited") {
    const reset = event.quota_reset_at
      ? ` until ${new Date(event.quota_reset_at).toLocaleString()}`
      : "";
    const cause =
      event.stop_reason === "groq_keys_exhausted"
        ? "every Groq API key is disabled"
        : "daily quota reached";
    logger.warn(
      `${cause}; stopped at ${event.answered}/${event.total}${reset}. ` +
        `Fix the keys or wait for the reset, then resume with the same run id.`,
    );
    return;
  }
  if (event.phase === "waiting") {
    const seconds = ((event.wait_ms ?? 0) / 1000).toFixed(1);
    logger.info(
      `[${event.position}/${event.total}] ${event.current_question_id} pacing ${seconds}s ` +
        `(answered=${event.answered} failed=${event.failed})`,
    );
    return;
  }
  const attempt = event.attempt && event.attempt > 1 ? ` attempt=${event.attempt}` : "";
  logger.info(
    `[${event.position}/${event.total}] ${event.current_question_id} ${event.phase}${attempt} ` +
      `(answered=${event.answered} failed=${event.failed})`,
  );
}

export function exitCodeForRun(result: { failed: number; stopped: string | null }): number {
  if (result.stopped) return 3;
  return result.failed === 0 ? 0 : 2;
}
