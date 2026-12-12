/**
 * Verify the registry graph in Neo4j against its artifact.
 *
 *   bun run retrieval:graph:verify
 *
 * Read-only. It first checks the manifest checksum and the recomputed build
 * id, then the per-label and per-edge counts (derived from the artifact
 * body, not its embedded report), the publication gate the reader enforces
 * on nodes and edges, and reports coverage queries as warnings. A mismatch
 * exits non-zero; nothing is repaired here.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  GRAPH_EDGE_TYPES,
  GRAPH_NODE_LABELS,
  GRAPH_SCHEMA_VERSION,
  computeBuildId,
  countGraphBatch,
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

interface Manifest {
  readonly schemaVersion: number;
  readonly artifact: string;
  readonly artifactSha256: string;
  readonly buildId: string;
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
  const manifest = JSON.parse(
    await readFile(join(options.dir, "manifest.json"), "utf8"),
  ) as Manifest;
  if (manifest.schemaVersion !== 1) throw new Error("Unsupported registry-graph manifest");
  // The manifest names a file in its own directory, never a path.
  if (!manifest.artifact || basename(manifest.artifact) !== manifest.artifact) {
    throw new Error(`Manifest artifact is not a plain filename: ${manifest.artifact}`);
  }
  const artifactText = await readFile(join(options.dir, manifest.artifact), "utf8");
  const artifactSha256 = createHash("sha256").update(artifactText, "utf8").digest("hex");
  if (artifactSha256 !== manifest.artifactSha256) {
    throw new Error(
      `Registry-graph checksum mismatch: manifest ${manifest.artifactSha256}, file ${artifactSha256}`,
    );
  }
  const artifact = JSON.parse(artifactText) as Artifact;
  if (artifact.schemaVersion !== GRAPH_SCHEMA_VERSION) {
    throw new Error(`Artifact schema ${artifact.schemaVersion} is not ${GRAPH_SCHEMA_VERSION}`);
  }
  const batch: GraphBatch = { nodes: artifact.nodes, edges: artifact.edges };
  const recomputedBuildId = computeBuildId(batch, artifact.schemaVersion);
  if (recomputedBuildId !== artifact.buildId) {
    throw new Error(
      `Artifact buildId ${artifact.buildId} does not match recomputed ${recomputedBuildId}`,
    );
  }
  if (recomputedBuildId !== manifest.buildId) {
    throw new Error(
      `Manifest buildId ${manifest.buildId} does not match recomputed ${recomputedBuildId}`,
    );
  }
  const validation = validateGraphBatch(batch, { exactLifecycle: true });
  if (!validation.ok) {
    throw new Error(`Artifact has ${validation.errors.length} validation error(s)`);
  }
  // Expected counts are derived from the artifact body itself. The embedded
  // report counts are checked against that derivation, never trusted as the
  // expectation Neo4j is compared with.
  const expectedCounts = countGraphBatch(batch);
  const reportMismatches: string[] = [];
  for (const label of GRAPH_NODE_LABELS) {
    const reported = artifact.report?.counts?.nodes?.[label] ?? 0;
    if (reported !== expectedCounts.nodes[label]) {
      reportMismatches.push(
        `report node ${label}: report ${reported}, artifact ${expectedCounts.nodes[label]}`,
      );
    }
  }
  for (const type of GRAPH_EDGE_TYPES) {
    const reported = artifact.report?.counts?.edges?.[type] ?? 0;
    if (reported !== expectedCounts.edges[type]) {
      reportMismatches.push(
        `report edge ${type}: report ${reported}, artifact ${expectedCounts.edges[type]}`,
      );
    }
  }

  const config = neo4jConfigFromEnv();
  if (!config) {
    throw new Error("NEO4J_HTTP_URL, NEO4J_USER, and NEO4J_PASSWORD are required to verify");
  }
  const client = new HttpNeo4jClient(config);
  const buildId = artifact.buildId;

  const [nodeRows, edgeRows, lifecycleRows, edgeLifecycleRows, orphanRows, dossierRows] =
    await Promise.all([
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
      // Mirrors the node lifecycle check on the counted edges themselves, so
      // a traversal gating only on endpoints cannot hide an ungated edge.
      client.query(
        `MATCH (:GraphEntity {buildId: $buildId})-[r]->(:GraphEntity {buildId: $buildId})
WHERE r.publicationState <> 'published'
   OR r.reviewState <> 'approved'
   OR r.observationState <> 'promoted'
RETURN count(r) AS count`,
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

  const mismatches: string[] = [...reportMismatches];
  for (const label of GRAPH_NODE_LABELS) {
    const expected = expectedCounts.nodes[label];
    if (actualNodes[label] !== expected) {
      mismatches.push(`node ${label}: artifact ${expected}, Neo4j ${actualNodes[label]}`);
    }
  }
  for (const type of GRAPH_EDGE_TYPES) {
    const expected = expectedCounts.edges[type];
    if (actualEdges[type] !== expected) {
      mismatches.push(`edge ${type}: artifact ${expected}, Neo4j ${actualEdges[type]}`);
    }
  }
  const lifecycleViolations = numeric(lifecycleRows[0]?.count);
  if (lifecycleViolations > 0) {
    mismatches.push(`${lifecycleViolations} node(s) do not carry the published gate`);
  }
  const edgeLifecycleViolations = numeric(edgeLifecycleRows[0]?.count);
  if (edgeLifecycleViolations > 0) {
    mismatches.push(`${edgeLifecycleViolations} edge(s) do not carry the published gate`);
  }

  // Coverage queries have no artifact-side expectation to mismatch against
  // (the build report's coverage counts different shapes), so they are
  // reported as warnings and never fail verification on their own.
  const productsWithoutSubstance = numeric(orphanRows[0]?.count);
  const nodesWithDossiers = numeric(dossierRows[0]?.count);
  const warnings: string[] = [];
  if (productsWithoutSubstance > 0) {
    warnings.push(
      `${productsWithoutSubstance} product(s) without a CONTAINS_SUBSTANCE edge (coverage)`,
    );
  }
  if (nodesWithDossiers === 0) {
    warnings.push("no nodes carry medicineIds dossiers (coverage)");
  }

  const report = {
    buildId,
    recomputedBuildId,
    artifactSha256,
    artifactNodes: artifact.nodes.length,
    artifactEdges: artifact.edges.length,
    expectedNodes: expectedCounts.nodes,
    expectedEdges: expectedCounts.edges,
    neo4jNodes: Object.values(actualNodes).reduce((sum, count) => sum + count, 0),
    neo4jEdges: Object.values(actualEdges).reduce((sum, count) => sum + count, 0),
    nodes: actualNodes,
    edges: actualEdges,
    lifecycleViolations,
    edgeLifecycleViolations,
    productsWithoutSubstance,
    nodesWithDossiers,
    warnings,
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
