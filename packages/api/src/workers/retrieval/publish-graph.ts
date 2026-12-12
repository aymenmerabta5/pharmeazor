/**
 * Explicit publication of one approved graph-population import.
 *
 * The importer writes candidate records with a complete but unpublished
 * lifecycle. Publication is a second, separately authorized step: it requires
 * the exact approval artifact recorded on the import run and writes the
 * published lifecycle triple plus the graph schema version on entities,
 * structural relationships, evidence nodes and `HAS_EVIDENCE` edges.
 *
 *   bun run retrieval:graph:publish -- --run-id gimp_... --approval approval.json
 *   bun run retrieval:graph:publish -- --run-id gimp_... --approval approval.json --apply
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  GRAPH_EDGE_ENDPOINTS,
  GRAPH_SCHEMA_VERSION,
  graphApprovalExpiryIssue,
  type GraphPopulationApproval,
} from "@repo/modules/retrieval";

import {
  HttpNeo4jClient,
  neo4jConfigFromEnv,
  type Neo4jClient,
} from "../../adapters/retrieval/neo4j-http";
import { cliCursor } from "./cli";
import { approvalHash } from "./graph-import";

export interface PublishGraphOptions {
  readonly runId: string;
  readonly approval: GraphPopulationApproval;
  readonly client: Neo4jClient;
  readonly dryRun: boolean;
}

export interface PublishGraphReport {
  readonly runId: string;
  readonly status: "published" | "dry_run" | "blocked";
  readonly dryRun: boolean;
  readonly runStatus: string | null;
  readonly approvalSha256: string | null;
  readonly counts: {
    readonly entities: number;
    readonly relationships: number;
    readonly evidence: number;
    readonly attachments: number;
    readonly mentions: number;
  };
  readonly reason: string | null;
}

const PUBLISH_ENTITIES = `MATCH (e:GraphEntity {importRunId: $runId})
SET e.publicationState = 'published',
    e.reviewState = 'approved',
    e.observationState = 'promoted',
    e.schemaVersion = $schemaVersion`;

const PUBLISH_RELATIONSHIPS = `MATCH (:GraphEntity {importRunId: $runId})-[r]->(:GraphEntity {importRunId: $runId})
WHERE r.importRunId = $runId
SET r.publicationState = 'published',
    r.reviewState = 'approved',
    r.observationState = 'promoted',
    r.schemaVersion = $schemaVersion`;

const PUBLISH_EVIDENCE = `MATCH (ev:Evidence {importRunId: $runId})
SET ev.publicationState = 'published',
    ev.reviewState = 'approved',
    ev.observationState = 'promoted',
    ev.schemaVersion = $schemaVersion`;

const PUBLISH_ATTACHMENTS = `MATCH (:GraphEntity {importRunId: $runId})-[he:HAS_EVIDENCE]->(:Evidence {importRunId: $runId})
WHERE he.importRunId = $runId
SET he.publicationState = 'published',
    he.reviewState = 'approved',
    he.observationState = 'promoted',
    he.schemaVersion = $schemaVersion`;

const PUBLISHED_ENTITIES = `MATCH (e:GraphEntity {importRunId: $runId})
WHERE e.publicationState = 'published'
  AND e.reviewState = 'approved'
  AND e.observationState = 'promoted'
RETURN count(e) AS count`;

const PUBLISHED_RELATIONSHIPS = `MATCH (:GraphEntity {importRunId: $runId})-[r]->(:GraphEntity {importRunId: $runId})
WHERE r.importRunId = $runId
  AND r.publicationState = 'published'
  AND r.reviewState = 'approved'
  AND r.observationState = 'promoted'
RETURN count(r) AS count`;

const PUBLISHED_EVIDENCE = `MATCH (ev:Evidence {importRunId: $runId})
WHERE ev.publicationState = 'published'
  AND ev.reviewState = 'approved'
  AND ev.observationState = 'promoted'
RETURN count(ev) AS count`;

const PUBLISHED_ATTACHMENTS = `MATCH (:GraphEntity {importRunId: $runId})-[he:HAS_EVIDENCE]->(:Evidence {importRunId: $runId})
WHERE he.importRunId = $runId
  AND he.publicationState = 'published'
  AND he.reviewState = 'approved'
  AND he.observationState = 'promoted'
RETURN count(he) AS count`;

/**
 * Target labels the ontology allows for `MENTIONS`. The publication query is
 * built from this list so the code cannot drift from the contract in KG.md.
 */
export const MENTIONS_TARGET_LABELS = GRAPH_EDGE_ENDPOINTS.MENTIONS.to;

const MENTIONS_TARGET_PREDICATE = MENTIONS_TARGET_LABELS.map((label) => `e:${label}`).join(" OR ");

const PUBLISH_MENTIONS = `MATCH (e:GraphEntity {importRunId: $runId})-[:HAS_EVIDENCE]->(ev:Evidence {importRunId: $runId})-[:FROM_DOCUMENT]->(d:Document)
WHERE ev.kind = 'text_span'
  AND (${MENTIONS_TARGET_PREDICATE})
MERGE (d)-[m:MENTIONS]->(e)
SET m.publicationState = 'published',
    m.reviewState = 'approved',
    m.observationState = 'promoted',
    m.schemaVersion = $schemaVersion,
    m.importRunId = $runId,
    m.importedAt = datetime()`;

const PUBLISHED_MENTIONS = `MATCH (:Document)-[m:MENTIONS]->(:GraphEntity {importRunId: $runId})
WHERE m.publicationState = 'published'
  AND m.reviewState = 'approved'
  AND m.observationState = 'promoted'
RETURN count(m) AS count`;

export async function publishGraphRun(options: PublishGraphOptions): Promise<PublishGraphReport> {
  if (options.approval.status !== "approved" || !options.approval.approvedBy.trim()) {
    return blocked(options, null, null, "The approval artifact is not an approved record");
  }
  const hash = approvalHash(options.approval);
  const runRows = await options.client.query(
    `MATCH (r:ImportRun {runId: $runId})
RETURN r.approvalSha256 AS approvalSha256, r.status AS status`,
    { runId: options.runId },
  );
  const run = runRows[0];
  const runStatus = typeof run?.status === "string" ? run.status : null;
  const recordedHash = typeof run?.approvalSha256 === "string" ? run.approvalSha256 : null;

  if (!run) return blocked(options, runStatus, recordedHash, "The import run does not exist");
  if (runStatus !== "completed") {
    return blocked(options, runStatus, recordedHash, "The import run is not completed");
  }
  if (recordedHash !== hash) {
    return blocked(
      options,
      runStatus,
      recordedHash,
      "The approval artifact does not match the import run approval hash",
    );
  }
  // An approval can be recorded and then expire while the run waits to be
  // published; the import gate alone is not enough because publication is a
  // separate, later authorization step.
  const expiryIssue = graphApprovalExpiryIssue(options.approval);
  if (expiryIssue) return blocked(options, runStatus, recordedHash, expiryIssue);

  if (options.dryRun) {
    const counts = await readPublishedCounts(options.client, options.runId);
    return {
      runId: options.runId,
      status: "dry_run",
      dryRun: true,
      runStatus,
      approvalSha256: recordedHash,
      counts,
      reason: null,
    };
  }

  await options.client.run([
    {
      statement: PUBLISH_ENTITIES,
      parameters: { runId: options.runId, schemaVersion: GRAPH_SCHEMA_VERSION },
    },
    {
      statement: PUBLISH_RELATIONSHIPS,
      parameters: { runId: options.runId, schemaVersion: GRAPH_SCHEMA_VERSION },
    },
    {
      statement: PUBLISH_EVIDENCE,
      parameters: { runId: options.runId, schemaVersion: GRAPH_SCHEMA_VERSION },
    },
    {
      statement: PUBLISH_ATTACHMENTS,
      parameters: { runId: options.runId, schemaVersion: GRAPH_SCHEMA_VERSION },
    },
    {
      statement: PUBLISH_MENTIONS,
      parameters: { runId: options.runId, schemaVersion: GRAPH_SCHEMA_VERSION },
    },
  ]);

  const counts = await readPublishedCounts(options.client, options.runId);
  return {
    runId: options.runId,
    status: "published",
    dryRun: false,
    runStatus,
    approvalSha256: recordedHash,
    counts,
    reason: null,
  };
}

async function readPublishedCounts(
  client: Neo4jClient,
  runId: string,
): Promise<PublishGraphReport["counts"]> {
  const [entities, relationships, evidence, attachments, mentions] = await Promise.all([
    count(client, PUBLISHED_ENTITIES, runId),
    count(client, PUBLISHED_RELATIONSHIPS, runId),
    count(client, PUBLISHED_EVIDENCE, runId),
    count(client, PUBLISHED_ATTACHMENTS, runId),
    count(client, PUBLISHED_MENTIONS, runId),
  ]);
  return { entities, relationships, evidence, attachments, mentions };
}

async function count(client: Neo4jClient, statement: string, runId: string): Promise<number> {
  const rows = await client.query(statement, { runId });
  const value = rows[0]?.count;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}

function blocked(
  options: PublishGraphOptions,
  runStatus: string | null,
  approvalSha256: string | null,
  reason: string,
): PublishGraphReport {
  return {
    runId: options.runId,
    status: "blocked",
    dryRun: options.dryRun,
    runStatus,
    approvalSha256,
    counts: { entities: 0, relationships: 0, evidence: 0, attachments: 0, mentions: 0 },
    reason,
  };
}

const HELP = `Publish one approved graph-population import

Usage:
  bun run retrieval:graph:publish -- --run-id <id> --approval <file> [--apply]

The default is a dry run. --apply writes the published lifecycle triple and
schema version on the import's entities, relationships, Evidence nodes and
HAS_EVIDENCE edges. The approval file must match the hash recorded on the run.
`;

export function parsePublishArgs(argv: readonly string[]):
  | { readonly runId: string; readonly approval: string; readonly apply: boolean }
  | {
      readonly help: true;
    } {
  let runId: string | undefined;
  let approval: string | undefined;
  let apply = false;
  const cursor = cliCursor(argv);
  while (!cursor.done) {
    const argument = cursor.flag;
    if (argument === "--help") return { help: true };
    if (argument === "--apply") {
      apply = true;
      cursor.advance();
      continue;
    }
    if (!argument.startsWith("--")) throw new Error(`Unexpected argument: ${argument}`);
    const value = cursor.value();
    switch (argument) {
      case "--run-id":
        runId = required(value, argument);
        break;
      case "--approval":
        approval = required(value, argument);
        break;
      default:
        throw new Error(`Unknown option: ${argument}`);
    }
    cursor.advance();
  }
  if (!runId || !approval) throw new Error("--run-id and --approval are required");
  return { runId, approval: resolve(approval), apply };
}

async function main(): Promise<void> {
  const parsed = parsePublishArgs(process.argv.slice(2));
  if ("help" in parsed) {
    process.stdout.write(`${HELP}\n`);
    return;
  }
  const config = neo4jConfigFromEnv();
  if (!config) {
    throw new Error("NEO4J_HTTP_URL, NEO4J_USER, and NEO4J_PASSWORD are required");
  }
  const approval = JSON.parse(await readFile(parsed.approval, "utf8")) as GraphPopulationApproval;
  const client = new HttpNeo4jClient({ ...config, timeoutMs: 30_000, maxRetries: 1 });
  const report = await publishGraphRun({
    runId: parsed.runId,
    approval,
    client,
    dryRun: !parsed.apply,
  });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (report.status === "blocked") process.exitCode = 1;
}

function required(value: string, flag: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Error(`${flag} must not be empty`);
  return trimmed;
}

if (import.meta.main) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Graph publication failed: ${message}`);
    process.exitCode = 1;
  });
}
