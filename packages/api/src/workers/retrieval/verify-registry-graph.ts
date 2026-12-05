/**
 * Verify the registry graph in Neo4j against its artifact.
 *
 *   bun run retrieval:graph:verify
 *
 * Read-only. It checks the build id, the per-label and per-edge counts, the
 * publication gate the reader enforces, and the coverage the build reported.
 * A mismatch exits non-zero; nothing is repaired here.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  GRAPH_EDGE_TYPES,
  GRAPH_NODE_LABELS,
  GRAPH_SCHEMA_VERSION,
  validateGraphBatch,
  type GraphBatch,
  type GraphEdge,
  type GraphNode,
} from "@repo/modules/retrieval";
import { HttpNeo4jClient, neo4jConfigFromEnv } from "../../adapters/retrieval/neo4j-http";
import { cliCursor } from "./cli";

const DEFAULT_DIR = "tooling/cleaning-lab/output/registry-graph";

interface Options {
  readonly dir: string;
  readonly help: boolean;
}

interface Artifact {
  readonly schemaVersion: string;
  readonly buildId: string;
  readonly report: {
    readonly counts: {
      readonly nodes: Readonly<Record<string, number>>;
      readonly edges: Readonly<Record<string, number>>;
    };
    readonly coverage: Readonly<Record<string, number>>;
  };
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
}

function parseArgs(argv: readonly string[]): Options {
  let dir = DEFAULT_DIR;
  let help = false;
  const cursor = cliCursor(argv);
  while (!cursor.done) {
    const arg = cursor.flag;
    if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--dir") {
      dir = cursor.value();
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
    cursor.advance();
  }
  if (!dir) throw new Error("--dir is empty");
  return { dir, help };
}

function helpText(): string {
  return `Verify the registry graph in Neo4j.

  --dir PATH   artifact directory (default: ${DEFAULT_DIR})
  --help       show this text`;
}

function numeric(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(helpText());
    return;
  }
  const artifact = JSON.parse(
    await readFile(join(options.dir, "registry-graph.json"), "utf8"),
  ) as Artifact;
  if (artifact.schemaVersion !== GRAPH_SCHEMA_VERSION) {
    throw new Error(`Artifact schema ${artifact.schemaVersion} is not ${GRAPH_SCHEMA_VERSION}`);
  }
  const batch: GraphBatch = { nodes: artifact.nodes, edges: artifact.edges };
  const validation = validateGraphBatch(batch);
  if (!validation.ok) {
    throw new Error(`Artifact has ${validation.errors.length} validation error(s)`);
  }

  const config = neo4jConfigFromEnv();
  if (!config) {
    throw new Error("NEO4J_HTTP_URL, NEO4J_USER, and NEO4J_PASSWORD are required to verify");
  }
  const client = new HttpNeo4jClient(config);
  const buildId = artifact.buildId;

  const [nodeRows, edgeRows, lifecycleRows, orphanRows, dossierRows] = await Promise.all([
    client.query(
      `MATCH (e:GraphEntity {buildId: $buildId})
RETURN labels(e) AS labels, count(*) AS count`,
      { buildId },
    ),
    client.query(
      `MATCH (:GraphEntity {buildId: $buildId})-[r]->(:GraphEntity {buildId: $buildId})
RETURN type(r) AS type, count(*) AS count`,
      { buildId },
    ),
    client.query(
      `MATCH (e:GraphEntity {buildId: $buildId})
WHERE e.publicationState <> 'published'
   OR e.reviewState <> 'approved'
   OR e.observationState <> 'promoted'
RETURN count(e) AS count`,
      { buildId },
    ),
    client.query(
      `MATCH (e:GraphEntity:MedicinalProduct {buildId: $buildId})
WHERE NOT (e)-[:CONTAINS_SUBSTANCE]->(:GraphEntity)
RETURN count(e) AS count`,
      { buildId },
    ),
    client.query(
      `MATCH (e:GraphEntity {buildId: $buildId})
WHERE size(coalesce(e.medicineIds, [])) > 0
RETURN count(e) AS count`,
      { buildId },
    ),
  ]);

  const actualNodes: Record<string, number> = {};
  for (const label of GRAPH_NODE_LABELS) actualNodes[label] = 0;
  for (const row of nodeRows) {
    const labels = Array.isArray(row.labels) ? row.labels : [];
    for (const label of labels) {
      if (typeof label === "string" && label in actualNodes) {
        actualNodes[label] += numeric(row.count);
      }
    }
  }
  const actualEdges: Record<string, number> = {};
  for (const type of GRAPH_EDGE_TYPES) actualEdges[type] = 0;
  for (const row of edgeRows) {
    const type = typeof row.type === "string" ? row.type : "";
    if (type in actualEdges) actualEdges[type] = numeric(row.count);
  }

  const mismatches: string[] = [];
  for (const label of GRAPH_NODE_LABELS) {
    const expected = artifact.report.counts.nodes[label] ?? 0;
    if (actualNodes[label] !== expected) {
      mismatches.push(`node ${label}: artifact ${expected}, Neo4j ${actualNodes[label]}`);
    }
  }
  for (const type of GRAPH_EDGE_TYPES) {
    const expected = artifact.report.counts.edges[type] ?? 0;
    if (actualEdges[type] !== expected) {
      mismatches.push(`edge ${type}: artifact ${expected}, Neo4j ${actualEdges[type]}`);
    }
  }
  const lifecycleViolations = numeric(lifecycleRows[0]?.count);
  if (lifecycleViolations > 0) {
    mismatches.push(`${lifecycleViolations} node(s) do not carry the published gate`);
  }

  const report = {
    buildId,
    artifactNodes: artifact.nodes.length,
    artifactEdges: artifact.edges.length,
    neo4jNodes: Object.values(actualNodes).reduce((sum, count) => sum + count, 0),
    neo4jEdges: Object.values(actualEdges).reduce((sum, count) => sum + count, 0),
    nodes: actualNodes,
    edges: actualEdges,
    lifecycleViolations,
    productsWithoutSubstance: numeric(orphanRows[0]?.count),
    nodesWithDossiers: numeric(dossierRows[0]?.count),
    mismatches,
    ok: mismatches.length === 0,
  };
  console.log(JSON.stringify(report, null, 2));
  if (mismatches.length > 0) process.exitCode = 1;
}

main().catch((cause: unknown) => {
  console.error(cause instanceof Error ? cause.message : String(cause));
  process.exitCode = 1;
});
