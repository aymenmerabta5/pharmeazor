import { describe, expect, it } from "bun:test";

import {
  GRAPH_ONTOLOGY_VERSION,
  GRAPH_POPULATION_APPROVAL_SCHEMA_VERSION,
  GRAPH_POPULATION_MODEL_VERSION,
  type GraphPopulationApproval,
} from "@repo/modules/retrieval";

import type {
  Neo4jClient,
  Neo4jQueryResult,
  Neo4jStatement,
} from "../src/adapters/retrieval/neo4j-http";
import { approvalHash } from "../src/workers/retrieval/graph-import";
import { parsePublishArgs, publishGraphRun } from "../src/workers/retrieval/publish-graph";

const APPROVAL: GraphPopulationApproval = {
  schemaVersion: GRAPH_POPULATION_APPROVAL_SCHEMA_VERSION,
  status: "approved",
  approvedBy: "Person 1",
  approvedAt: "2026-12-05T00:00:00.000Z",
  reviewReference: "review-2026-12-05",
  ontologyVersion: GRAPH_ONTOLOGY_VERSION,
  modelVersion: GRAPH_POPULATION_MODEL_VERSION,
  entityTaxonomyVersion: "entity-mention-taxonomy-v0.1",
  linkTaxonomyVersion: "entity-link-candidate-taxonomy-v0.1",
  relationshipTaxonomyVersion: "relationship-candidate-taxonomy-v0.1",
  inputChecksums: {
    linkManifestSha256: "a".repeat(64),
    confidentMatchesSha256: "b".repeat(64),
    relationshipManifestSha256: "c".repeat(64),
    relationshipCandidatesSha256: "d".repeat(64),
  },
  approvedNodeGroups: ["product", "substance"],
  nodeLabels: { product: "MedicinalProduct", substance: "Substance" },
  approvedRelationshipKinds: ["product_has_substance"],
  relationshipMappings: {
    product_has_substance: { type: "CONTAINS_SUBSTANCE", direction: "forward" },
  },
};

class FakeClient implements Neo4jClient {
  readonly statements: Neo4jStatement[] = [];
  readonly queries: string[] = [];

  constructor(
    private readonly approvalSha256: string | null,
    private readonly status = "completed",
  ) {}

  async run(statements: readonly Neo4jStatement[]): Promise<readonly Neo4jQueryResult[]> {
    this.statements.push(...statements);
    return statements.map(() => ({ columns: [], rows: [] }));
  }

  async query(statement: string): Promise<readonly Readonly<Record<string, unknown>>[]> {
    this.queries.push(statement);
    if (statement.includes("ImportRun")) {
      if (this.approvalSha256 === null) return [];
      return [{ approvalSha256: this.approvalSha256, status: this.status }];
    }
    return [{ count: 2 }];
  }
}

describe("graph publication", () => {
  it("parses the run, approval and explicit apply flag", () => {
    expect(parsePublishArgs(["--run-id", "gimp_1", "--approval", "approval.json"])).toEqual({
      runId: "gimp_1",
      approval: expect.stringContaining("approval.json"),
      apply: false,
    });
    expect(
      parsePublishArgs(["--run-id", "gimp_1", "--approval", "approval.json", "--apply"]),
    ).toMatchObject({ apply: true });
    expect(() => parsePublishArgs(["--run-id", "gimp_1"])).toThrow("--approval");
  });

  it("dry-runs only after the approval hash matches the run", async () => {
    const client = new FakeClient(approvalHash(APPROVAL));
    const report = await publishGraphRun({
      runId: "gimp_1",
      approval: APPROVAL,
      client,
      dryRun: true,
    });
    expect(report.status).toBe("dry_run");
    expect(report.counts).toEqual({
      entities: 2,
      relationships: 2,
      evidence: 2,
      attachments: 2,
      mentions: 2,
    });
    expect(client.statements).toHaveLength(0);
  });

  it("blocks a different approval and an incomplete run", async () => {
    const mismatch = await publishGraphRun({
      runId: "gimp_1",
      approval: APPROVAL,
      client: new FakeClient("f".repeat(64)),
      dryRun: true,
    });
    expect(mismatch.status).toBe("blocked");
    expect(mismatch.reason).toContain("does not match");

    const incomplete = await publishGraphRun({
      runId: "gimp_1",
      approval: APPROVAL,
      client: new FakeClient(approvalHash(APPROVAL), "running"),
      dryRun: true,
    });
    expect(incomplete.status).toBe("blocked");
    expect(incomplete.reason).toContain("not completed");
  });

  it("writes the published lifecycle and schema on all four record kinds", async () => {
    const client = new FakeClient(approvalHash(APPROVAL));
    const report = await publishGraphRun({
      runId: "gimp_1",
      approval: APPROVAL,
      client,
      dryRun: false,
    });
    expect(report.status).toBe("published");
    expect(client.statements).toHaveLength(5);
    expect(client.statements.map((entry) => entry.statement)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("MATCH (e:GraphEntity {importRunId: $runId})"),
        expect.stringContaining("MATCH (ev:Evidence {importRunId: $runId})"),
        expect.stringContaining("HAS_EVIDENCE"),
        expect.stringContaining("MERGE (d)-[m:MENTIONS]->(e)"),
      ]),
    );
    for (const statement of client.statements) {
      expect(statement.parameters).toMatchObject({ schemaVersion: "kg-v1" });
    }
  });

  it("scopes relationship and attachment publication to the run that imported them", async () => {
    // Entities are merged by cluster id across runs, so an endpoint match alone
    // would also select edges left behind by an earlier import. The approval
    // covers this run's edges, so publication must match on their own run id.
    const client = new FakeClient(approvalHash(APPROVAL));
    await publishGraphRun({
      runId: "gimp_1",
      approval: APPROVAL,
      client,
      dryRun: false,
    });
    const statements = [...client.statements.map((entry) => entry.statement), ...client.queries];
    const relationshipStatements = statements.filter((statement) => statement.includes("[r"));
    const attachmentStatements = statements.filter((statement) =>
      statement.includes("[he:HAS_EVIDENCE]"),
    );

    expect(relationshipStatements).toHaveLength(2);
    expect(attachmentStatements).toHaveLength(2);
    for (const statement of relationshipStatements) {
      expect(statement).toContain("r.importRunId = $runId");
    }
    for (const statement of attachmentStatements) {
      expect(statement).toContain("he.importRunId = $runId");
    }
  });

  it("blocks an expired or malformed approval before publishing", async () => {
    const expired = { ...APPROVAL, expiresAt: "2020-01-01T00:00:00.000Z" };
    const expiredClient = new FakeClient(approvalHash(expired));
    const expiredReport = await publishGraphRun({
      runId: "gimp_1",
      approval: expired,
      client: expiredClient,
      dryRun: false,
    });
    expect(expiredReport.status).toBe("blocked");
    expect(expiredReport.reason).toContain("expired");
    expect(expiredClient.statements).toHaveLength(0);

    const malformed = { ...APPROVAL, expiresAt: "not-a-date" };
    const malformedReport = await publishGraphRun({
      runId: "gimp_1",
      approval: malformed,
      client: new FakeClient(approvalHash(malformed)),
      dryRun: false,
    });
    expect(malformedReport.status).toBe("blocked");
    expect(malformedReport.reason).toContain("ISO date");
  });
});
