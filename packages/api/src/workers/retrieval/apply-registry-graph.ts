/**
 * Apply the deterministic registry graph artifact to Neo4j.
 *
 *   bun run retrieval:graph:apply
 *   bun run retrieval:graph:apply -- --apply
 *
 * The default is a dry run: it verifies the artifact checksum, re-validates
 * every node and edge, and prints the plan without touching Neo4j. `--apply`
 * writes with MERGE on the canonical id and then removes registry nodes from
 * earlier builds. Extracted candidates are never touched: their
 * `publicationMethod` is different.
 *
 * This is the only writer for the registry graph. The approval-gated candidate
 * importer in `graph-import.ts` remains the only writer for extracted
 * mentions.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  GRAPH_EDGE_TYPES,
  GRAPH_NODE_LABELS,
  GRAPH_SCHEMA_VERSION,
  computeBuildId,
  validateGraphBatch,
  type GraphBatch,
  type GraphEdge,
  type GraphNode,
} from "@repo/modules/retrieval";
import { HttpNeo4jClient, neo4jConfigFromEnv } from "../../adapters/retrieval/neo4j-http";
import type { Neo4jStatement } from "../../adapters/retrieval/neo4j-http";
import { cliCursor } from "./cli";

const DEFAULT_DIR = "tooling/cleaning-lab/output/registry-graph";
const DEFAULT_BATCH_SIZE = 500;

interface Options {
  readonly dir: string;
  readonly apply: boolean;
  readonly batchSize: number;
  readonly help: boolean;
}

interface Artifact {
  readonly schemaVersion: string;
  readonly buildId: string;
  readonly generatedAt: string;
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
  let apply = false;
  let batchSize = DEFAULT_BATCH_SIZE;
  let help = false;
  const cursor = cliCursor(argv);
  while (!cursor.done) {
    const arg = cursor.flag;
    if (arg === "--apply") apply = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--dir") {
      dir = cursor.value();
    } else if (arg === "--batch-size") {
      const parsed = Number.parseInt(cursor.value(), 10);
      if (!Number.isInteger(parsed) || parsed < 1) throw new Error("--batch-size must be positive");
      batchSize = parsed;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
    cursor.advance();
  }
  if (!dir) throw new Error("--dir is empty");
  return { dir, apply, batchSize, help };
}

function helpText(): string {
  return `Apply the registry graph artifact to Neo4j.

  --apply             write to Neo4j (default: verify and print the plan)
  --dir PATH          artifact directory (default: ${DEFAULT_DIR})
  --batch-size N      rows per Neo4j statement (default: ${DEFAULT_BATCH_SIZE})
  --help              show this text`;
}

function batches<T>(rows: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < rows.length; index += size) {
    result.push(rows.slice(index, index + size));
  }
  return result;
}

function constraintStatements(): Neo4jStatement[] {
  return [
    {
      statement: `CREATE CONSTRAINT graph_entity_id IF NOT EXISTS
FOR (e:GraphEntity) REQUIRE e.candidateClusterId IS UNIQUE`,
    },
    {
      statement: `CREATE CONSTRAINT graph_source_id IF NOT EXISTS
FOR (s:Source) REQUIRE s.sourceId IS UNIQUE`,
    },
    {
      statement: `CREATE CONSTRAINT graph_document_id IF NOT EXISTS
FOR (d:Document) REQUIRE d.documentId IS UNIQUE`,
    },
  ];
}

/**
 * Labels the candidate importer already owns. It creates `:Source {sourceId}`
 * and `:Document {documentId}` and puts a uniqueness constraint on both, so the
 * registry writer merges on that natural key and promotes the existing node
 * instead of creating a second one that would violate the constraint.
 */
const NATURAL_KEY: Readonly<Record<string, string>> = {
  Source: "sourceId",
  Document: "documentId",
};

function nodeStatement(label: string): string {
  const key = NATURAL_KEY[label];
  const merge = key
    ? `MERGE (e:${label} {${key}: row.properties.${key}})`
    : `MERGE (e:GraphEntity {candidateClusterId: row.id})`;
  return `UNWIND $rows AS row
${merge}
SET e:GraphEntity
SET e:${label}
SET e += row.properties
SET e.candidateClusterId = row.id
SET e.buildId = $buildId, e.updatedAt = $updatedAt`;
}

function edgeStatement(type: string): string {
  return `UNWIND $rows AS row
MATCH (a:GraphEntity {candidateClusterId: row.from})
MATCH (b:GraphEntity {candidateClusterId: row.to})
MERGE (a)-[r:${type}]->(b)
SET r += row.properties
SET r.buildId = $buildId, r.updatedAt = $updatedAt`;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(helpText());
    return;
  }

  const manifestText = await readFile(join(options.dir, "manifest.json"), "utf8");
  const manifest = JSON.parse(manifestText) as Manifest;
  if (manifest.schemaVersion !== 1) throw new Error("Unsupported registry-graph manifest");
  // The manifest names a file in its own directory, never a path: a forged
  // manifest must not be able to aim the reader outside the artifact dir.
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
  // Recompute from content-addressed nodes/edges and compare against both
  // recorded ids: matching the manifest file alone proves nothing if the
  // artifact body was edited and its buildId field left unchanged.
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
    throw new Error(
      `Artifact has ${validation.errors.length} validation error(s): ${validation.errors
        .slice(0, 5)
        .map((error) => error.message)
        .join("; ")}`,
    );
  }

  const plan = {
    dir: options.dir,
    buildId: artifact.buildId,
    artifactSha256,
    nodes: artifact.nodes.length,
    edges: artifact.edges.length,
    batches:
      batches(artifact.nodes, options.batchSize).length +
      batches(artifact.edges, options.batchSize).length,
    warnings: validation.warnings.length,
    apply: options.apply,
  };
  if (!options.apply) {
    console.log(JSON.stringify({ ...plan, dryRun: true }, null, 2));
    return;
  }

  const config = neo4jConfigFromEnv();
  if (!config) {
    throw new Error(
      "NEO4J_HTTP_URL, NEO4J_USER, and NEO4J_PASSWORD are required for --apply; no write was performed",
    );
  }
  const client = new HttpNeo4jClient(config);
  const updatedAt = new Date().toISOString();
  const parameters = { buildId: artifact.buildId, updatedAt };
  let statements = 0;

  await client.run(constraintStatements());

  for (const label of GRAPH_NODE_LABELS) {
    const rows = artifact.nodes
      .filter((node) => node.label === label)
      .map((node) => ({ id: node.id, properties: node.properties }));
    for (const chunk of batches(rows, options.batchSize)) {
      await client.run([
        { statement: nodeStatement(label), parameters: { ...parameters, rows: chunk } },
      ]);
      statements += 1;
    }
  }

  for (const type of GRAPH_EDGE_TYPES) {
    const rows = artifact.edges
      .filter((edge) => edge.type === type)
      .map((edge) => ({
        from: edge.from,
        to: edge.to,
        properties: edge.properties,
      }));
    for (const chunk of batches(rows, options.batchSize)) {
      await client.run([
        { statement: edgeStatement(type), parameters: { ...parameters, rows: chunk } },
      ]);
      statements += 1;
    }
  }

  // Remove the previous build's edges first, then any node it left isolated.
  // A node another producer still points at is kept: deleting it would destroy
  // that producer's edges, and the next build promotes it again anyway.
  const deletedEdges = await client.query(
    `MATCH ()-[r]->()
WHERE r.publicationMethod = 'registry_build' AND coalesce(r.buildId, '') <> $buildId
WITH r
DELETE r
RETURN count(*) AS deleted`,
    { buildId: artifact.buildId },
  );
  const deletedNodes = await client.query(
    `MATCH (e:GraphEntity)
WHERE e.publicationMethod = 'registry_build' AND coalesce(e.buildId, '') <> $buildId
  AND NOT (e)--()
DETACH DELETE e
RETURN count(*) AS deleted`,
    { buildId: artifact.buildId },
  );

  console.log(
    JSON.stringify(
      {
        ...plan,
        statements,
        deletedStaleEdges: Number(deletedEdges[0]?.deleted ?? 0),
        deletedStaleNodes: Number(deletedNodes[0]?.deleted ?? 0),
      },
      null,
      2,
    ),
  );
}

main().catch((cause: unknown) => {
  console.error(cause instanceof Error ? cause.message : String(cause));
  process.exitCode = 1;
});
