/**
 * Read-only live probe for the graph reasoning adapter (T7).
 *
 * It never writes to Neo4j and never calls the LLM. Use it to prove that the
 * directed Cypher, complete-path mapping, publication diagnostics and Person 1's
 * path validator agree on the live published graph.
 */
import {
  validateReasoningPath,
  type GraphEdgeType,
  type GraphNodeLabel,
  type ReasoningGraphPath,
} from "@repo/modules/retrieval";

import {
  createNeo4jGraphEntityResolver,
  createNeo4jGraphPathReader,
  type GraphEntityCandidate,
  type GraphEntityResolver,
  type GraphPathReadResult,
  type GraphPathReader,
} from "../../adapters/retrieval/graph-reasoning";
import {
  HttpNeo4jClient,
  neo4jConfigFromEnv,
  type Neo4jClient,
} from "../../adapters/retrieval/neo4j-http";

export interface ProbeOptions {
  readonly startId?: string;
  readonly term?: string;
  readonly labels?: readonly GraphNodeLabel[];
  readonly endId?: string;
  readonly relationshipTypes: readonly GraphEdgeType[];
  readonly minHops: number;
  readonly maxHops: number;
  readonly limit: number;
  readonly json: boolean;
}

export interface ProbePath {
  readonly path: ReasoningGraphPath;
  readonly validation: {
    readonly valid: boolean;
    readonly failureCode: string | null;
    readonly steps: readonly ("forward" | "reverse")[];
  };
  readonly provenance: GraphPathReadResult["provenance"][number];
}

export interface ProbeResult {
  readonly status: "ok" | "ambiguous" | "not_found";
  readonly graph: { readonly nodes: number; readonly edges: number };
  readonly resolution: {
    readonly requested: string;
    readonly candidates: readonly GraphEntityCandidate[];
    readonly truncated: boolean;
  } | null;
  readonly startId: string | null;
  readonly endId: string | null;
  readonly paths: readonly ProbePath[];
  readonly returned: number;
  readonly total: number | null;
  readonly truncated: boolean;
  readonly cursor: string | null;
  readonly diagnostics: GraphPathReadResult["diagnostics"] | null;
}

const GRAPH_NODE_COUNT_QUERY = "MATCH (n:GraphEntity) RETURN count(n) AS nodes";
const GRAPH_EDGE_COUNT_QUERY = "MATCH (:GraphEntity)-[r]->(:GraphEntity) RETURN count(r) AS edges";

const HELP = `Read-only graph reasoning probe

Usage:
  bun run retrieval:graph:reasoning:probe -- --start-id <id> --relationship-types <types> [options]
  bun run retrieval:graph:reasoning:probe -- --term <name> [--labels <labels>] [options]

Options:
  --start-id <id>                 Canonical start node id
  --term <name>                   Resolve a label or alias instead of an id
  --labels <a,b>                  Optional node-label restriction for --term
  --end-id <id>                   Optional canonical target node id
  --relationship-types <a,b>      kg-v1 relationship-type allowlist
  --min-hops <n>                  Default 1
  --max-hops <n>                  Default 2 (maximum 4)
  --limit <n>                     Default 20, maximum 50
  --json                          Print one JSON object
  --help                          Show this text`;

export function parseProbeArgs(argv: readonly string[]): ProbeOptions | { readonly help: true } {
  let startId: string | undefined;
  let term: string | undefined;
  let labels: GraphNodeLabel[] | undefined;
  let endId: string | undefined;
  let relationshipTypes: GraphEdgeType[] = [];
  let minHops = 1;
  let maxHops = 2;
  let limit = 20;
  let json = false;

  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]!;
    if (flag === "--help") return { help: true };
    if (flag === "--json") {
      json = true;
      continue;
    }
    if (!flag.startsWith("--")) throw new Error(`Unexpected argument: ${flag}`);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Missing value for ${flag}`);
    }
    index += 1;
    switch (flag) {
      case "--start-id":
        startId = requireValue(value, flag);
        break;
      case "--term":
        term = requireValue(value, flag);
        break;
      case "--labels":
        labels = splitList(value, flag) as GraphNodeLabel[];
        break;
      case "--end-id":
        endId = requireValue(value, flag);
        break;
      case "--relationship-types":
        relationshipTypes = splitList(value, flag) as GraphEdgeType[];
        break;
      case "--min-hops":
        minHops = parseInteger(value, flag);
        break;
      case "--max-hops":
        maxHops = parseInteger(value, flag);
        break;
      case "--limit":
        limit = parseInteger(value, flag);
        break;
      default:
        throw new Error(`Unknown option: ${flag}`);
    }
  }

  if ((startId === undefined) === (term === undefined)) {
    throw new Error("Provide exactly one of --start-id or --term");
  }
  if (startId !== undefined && relationshipTypes.length === 0) {
    throw new Error("--start-id requires --relationship-types");
  }
  if (labels !== undefined && term === undefined) {
    throw new Error("--labels requires --term");
  }

  return {
    ...(startId === undefined ? {} : { startId }),
    ...(term === undefined ? {} : { term }),
    ...(labels === undefined ? {} : { labels }),
    ...(endId === undefined ? {} : { endId }),
    relationshipTypes,
    minHops,
    maxHops,
    limit,
    json,
  };
}

export async function probeGraphReasoning(
  client: Neo4jClient,
  options: ProbeOptions,
): Promise<ProbeResult> {
  const resolver: GraphEntityResolver = createNeo4jGraphEntityResolver(client);
  const pathReader: GraphPathReader = createNeo4jGraphPathReader(client);

  const [nodeCountRows, edgeCountRows] = await Promise.all([
    client.query(GRAPH_NODE_COUNT_QUERY),
    client.query(GRAPH_EDGE_COUNT_QUERY),
  ]);
  const graph = {
    nodes: integer(nodeCountRows[0]?.nodes),
    edges: integer(edgeCountRows[0]?.edges),
  };

  let startId = options.startId ?? null;
  let resolution: ProbeResult["resolution"] = null;

  if (options.term !== undefined) {
    const resolved = await resolver.resolve({
      term: options.term,
      ...(options.labels === undefined ? {} : { labels: options.labels }),
      limit: options.limit,
    });
    resolution = {
      requested: options.term,
      candidates: resolved.candidates,
      truncated: resolved.truncated,
    };
    if (resolved.candidates.length === 0) {
      return emptyResult("not_found", graph, resolution, startId, options.endId ?? null);
    }
    if (resolved.candidates.length > 1 || resolved.truncated) {
      return emptyResult("ambiguous", graph, resolution, startId, options.endId ?? null);
    }
    startId = resolved.candidates[0]!.id;
  }

  if (startId === null || options.relationshipTypes.length === 0) {
    return emptyResult("ok", graph, resolution, startId, options.endId ?? null);
  }

  const read = await pathReader.findPaths({
    startId,
    ...(options.endId === undefined ? {} : { endId: options.endId }),
    relationshipTypes: options.relationshipTypes,
    minHops: options.minHops,
    maxHops: options.maxHops,
    limit: options.limit,
  });

  const paths = read.paths.map((path, index): ProbePath => {
    const validation = validateReasoningPath(path);
    return {
      path,
      validation: {
        valid: validation.valid,
        failureCode: validation.failure?.code ?? null,
        steps: validation.steps.map((step) => step.direction),
      },
      provenance: read.provenance[index]!,
    };
  });

  return {
    status: "ok",
    graph,
    resolution,
    startId,
    endId: options.endId ?? null,
    paths,
    returned: read.returned,
    total: read.total,
    truncated: read.truncated,
    cursor: read.cursor,
    diagnostics: read.diagnostics,
  };
}

function emptyResult(
  status: ProbeResult["status"],
  graph: ProbeResult["graph"],
  resolution: ProbeResult["resolution"],
  startId: string | null,
  endId: string | null,
): ProbeResult {
  return {
    status,
    graph,
    resolution,
    startId,
    endId,
    paths: [],
    returned: 0,
    total: 0,
    truncated: false,
    cursor: null,
    diagnostics: null,
  };
}

function requireValue(value: string, flag: string): string {
  if (value.trim().length === 0) throw new Error(`${flag} must not be empty`);
  return value.trim();
}

function splitList(value: string, flag: string): string[] {
  const entries = value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (entries.length === 0) throw new Error(`${flag} must contain at least one value`);
  return entries;
}

function parseInteger(value: string, flag: string): number {
  if (!/^\d+$/u.test(value)) throw new Error(`${flag} must be a non-negative integer`);
  return Number(value);
}

function integer(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}

async function main(): Promise<void> {
  const parsed = parseProbeArgs(process.argv.slice(2));
  if ("help" in parsed) {
    process.stdout.write(`${HELP}\n`);
    return;
  }

  const config = neo4jConfigFromEnv();
  if (!config) {
    throw new Error(
      "Neo4j probe requires NEO4J_HTTP_URL, NEO4J_USER, and NEO4J_PASSWORD with real values",
    );
  }

  const client = new HttpNeo4jClient({ ...config, timeoutMs: 10_000, maxRetries: 1 });
  const result = await probeGraphReasoning(client, parsed);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result.status === "ambiguous") process.exitCode = 2;
}

if (import.meta.main) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Graph reasoning probe failed: ${message}`);
    process.exitCode = 1;
  });
}
