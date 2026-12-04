/**
 * Read-only latency probe for the graph reasoning path reader.
 *
 * A four-hop request expands to sixteen directed queries plus sixteen
 * publication-count diagnostics. This worker measures that fixed budget on the
 * live graph so the limit is a number, not an assumption.
 *
 *   bun run retrieval:graph:reasoning:benchmark -- \
 *     --start-id med:MED013 --relationship-types HAS_PRODUCT,CONTAINS_SUBSTANCE \
 *     --max-hops 4 --iterations 20
 */
import type { GraphEdgeType } from "@repo/modules/retrieval";

import {
  createNeo4jGraphPathReader,
  type GraphPathReader,
} from "../../adapters/retrieval/graph-reasoning";
import {
  HttpNeo4jClient,
  neo4jConfigFromEnv,
  type Neo4jClient,
} from "../../adapters/retrieval/neo4j-http";

export interface BenchmarkOptions {
  readonly startId: string;
  readonly endId?: string;
  readonly relationshipTypes: readonly GraphEdgeType[];
  readonly minHops: number;
  readonly maxHops: number;
  readonly limit: number;
  readonly warmup: number;
  readonly iterations: number;
}

export interface LatencySummary {
  readonly runs: number;
  readonly minMs: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly maxMs: number;
  readonly meanMs: number;
}

export interface BenchmarkResult {
  readonly startId: string;
  readonly endId: string | null;
  readonly relationshipTypes: readonly GraphEdgeType[];
  readonly minHops: number;
  readonly maxHops: number;
  readonly limit: number;
  readonly returned: number;
  readonly total: number | null;
  readonly truncated: boolean;
  readonly queryBudget: number;
  readonly latency: LatencySummary;
}

const HELP = `Read-only graph reasoning latency benchmark

Usage:
  bun run retrieval:graph:reasoning:benchmark -- --start-id <id> --relationship-types <types> [options]

Options:
  --start-id <id>                 Canonical start node id
  --end-id <id>                   Optional canonical target node id
  --relationship-types <a,b>      kg-v1 relationship-type allowlist
  --min-hops <n>                  Default 1
  --max-hops <n>                  Default 4 (maximum 4)
  --limit <n>                     Default 20, maximum 50
  --warmup <n>                    Default 1
  --iterations <n>                Default 10, maximum 200
  --help                          Show this text`;

export function parseBenchmarkArgs(
  argv: readonly string[],
): BenchmarkOptions | { readonly help: true } {
  let startId: string | undefined;
  let endId: string | undefined;
  let relationshipTypes: GraphEdgeType[] = [];
  let minHops = 1;
  let maxHops = 4;
  let limit = 20;
  let warmup = 1;
  let iterations = 10;

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]!;
    if (flag === "--help") return { help: true };
    if (!flag.startsWith("--")) throw new Error(`Unexpected argument: ${flag}`);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Missing value for ${flag}`);
    }
    index += 1;
    switch (flag) {
      case "--start-id":
        startId = required(value, flag);
        break;
      case "--end-id":
        endId = required(value, flag);
        break;
      case "--relationship-types":
        relationshipTypes = splitList(value, flag) as GraphEdgeType[];
        break;
      case "--min-hops":
        minHops = integer(value, flag);
        break;
      case "--max-hops":
        maxHops = integer(value, flag);
        break;
      case "--limit":
        limit = integer(value, flag);
        break;
      case "--warmup":
        warmup = integer(value, flag);
        break;
      case "--iterations":
        iterations = integer(value, flag);
        break;
      default:
        throw new Error(`Unknown option: ${flag}`);
    }
  }

  if (!startId) throw new Error("--start-id is required");
  if (relationshipTypes.length === 0) throw new Error("--relationship-types is required");
  if (minHops < 1) throw new Error("--min-hops must be at least 1");
  if (maxHops > 4) throw new Error("--max-hops must be at most 4");
  if (minHops > maxHops) throw new Error("--min-hops must not exceed --max-hops");
  if (limit < 1 || limit > 50) throw new Error("--limit must be between 1 and 50");
  if (iterations < 1 || iterations > 200) {
    throw new Error("--iterations must be between 1 and 200");
  }

  return {
    startId,
    ...(endId === undefined ? {} : { endId }),
    relationshipTypes,
    minHops,
    maxHops,
    limit,
    warmup,
    iterations,
  };
}

export function summarizeLatencies(samples: readonly number[]): LatencySummary {
  if (samples.length === 0) throw new Error("At least one latency sample is required");
  const sorted = [...samples].sort((left, right) => left - right);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  return {
    runs: sorted.length,
    minMs: round(sorted[0]!),
    p50Ms: round(percentile(sorted, 0.5)),
    p95Ms: round(percentile(sorted, 0.95)),
    maxMs: round(sorted[sorted.length - 1]!),
    meanMs: round(total / sorted.length),
  };
}

export async function benchmarkGraphReasoning(
  client: Neo4jClient,
  options: BenchmarkOptions,
): Promise<BenchmarkResult> {
  const reader: GraphPathReader = createNeo4jGraphPathReader(client);
  const request = {
    startId: options.startId,
    ...(options.endId === undefined ? {} : { endId: options.endId }),
    relationshipTypes: options.relationshipTypes,
    minHops: options.minHops,
    maxHops: options.maxHops,
    limit: options.limit,
  };

  for (let index = 0; index < options.warmup; index += 1) {
    await reader.findPaths(request);
  }

  const samples: number[] = [];
  let last: Awaited<ReturnType<GraphPathReader["findPaths"]>> | null = null;
  for (let index = 0; index < options.iterations; index += 1) {
    const startedAt = performance.now();
    last = await reader.findPaths(request);
    samples.push(performance.now() - startedAt);
  }

  if (last === null) throw new Error("No benchmark run executed");
  const queryBudget = countDirectedQueries(options.minHops, options.maxHops);
  return {
    startId: options.startId,
    endId: options.endId ?? null,
    relationshipTypes: options.relationshipTypes,
    minHops: options.minHops,
    maxHops: options.maxHops,
    limit: options.limit,
    returned: last.returned,
    total: last.total,
    truncated: last.truncated,
    queryBudget,
    latency: summarizeLatencies(samples),
  };
}

function countDirectedQueries(minHops: number, maxHops: number): number {
  let paths = 0;
  for (let depth = minHops; depth <= maxHops; depth += 1) paths += 2 ** depth;
  return paths + paths;
}

function percentile(sorted: readonly number[], fraction: number): number {
  const index = Math.max(0, Math.ceil(fraction * sorted.length) - 1);
  return sorted[index]!;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function required(value: string, flag: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Error(`${flag} must not be empty`);
  return trimmed;
}

function splitList(value: string, flag: string): string[] {
  const entries = value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.length === 0) throw new Error(`${flag} must contain at least one value`);
  return entries;
}

function integer(value: string, flag: string): number {
  if (!/^\d+$/u.test(value)) throw new Error(`${flag} must be a non-negative integer`);
  return Number(value);
}

async function main(): Promise<void> {
  const parsed = parseBenchmarkArgs(process.argv.slice(2));
  if ("help" in parsed) {
    process.stdout.write(`${HELP}\n`);
    return;
  }
  const config = neo4jConfigFromEnv();
  if (!config) {
    throw new Error(
      "Graph benchmark requires NEO4J_HTTP_URL, NEO4J_USER, and NEO4J_PASSWORD with real values",
    );
  }
  const client = new HttpNeo4jClient({ ...config, timeoutMs: 10_000, maxRetries: 1 });
  const result = await benchmarkGraphReasoning(client, parsed);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (import.meta.main) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Graph reasoning benchmark failed: ${message}`);
    process.exitCode = 1;
  });
}
