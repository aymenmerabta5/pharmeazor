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
import { MENTIONS_TARGET_LABELS, publishGraphRun } from "../src/workers/retrieval/publish-graph";

// The real 2026-12-05 approval included groups and labels that the ontology
// does not allow as MENTIONS targets. The query must still exclude them.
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
  approvedNodeGroups: ["product", "organization", "dose_form", "route", "therapeutic_class"],
  nodeLabels: {
    product: "MedicinalProduct",
    organization: "Organization",
    dose_form: "DoseForm",
    route: "RouteOfAdministration",
    therapeutic_class: "TherapeuticClass",
  },
  approvedRelationshipKinds: ["product_held_by_organization"],
  relationshipMappings: {
    product_held_by_organization: { type: "AUTHORIZATION_HOLDER", direction: "forward" },
  },
};

class RecordingClient implements Neo4jClient {
  readonly statements: Neo4jStatement[] = [];

  async run(statements: readonly Neo4jStatement[]): Promise<readonly Neo4jQueryResult[]> {
    this.statements.push(...statements);
    return statements.map(() => ({ columns: [], rows: [] }));
  }

  async query(statement: string): Promise<readonly Readonly<Record<string, unknown>>[]> {
    if (statement.includes("ImportRun")) {
      return [{ approvalSha256: approvalHash(APPROVAL), status: "completed" }];
    }
    return [{ count: 0 }];
  }
}

describe("graph publication MENTIONS endpoints", () => {
  it("writes MENTIONS only to the ontology's MedicinalProduct/Substance targets", async () => {
    const client = new RecordingClient();
    await publishGraphRun({
      runId: "gimp_1",
      approval: APPROVAL,
      client,
      dryRun: false,
    });
    const mentions = client.statements.find((entry) =>
      entry.statement.includes("MERGE (d)-[m:MENTIONS]->(e)"),
    );
    expect(mentions).toBeDefined();
    const statement = mentions!.statement;
    expect(MENTIONS_TARGET_LABELS).toEqual(["MedicinalProduct", "Substance"]);
    for (const label of MENTIONS_TARGET_LABELS) {
      expect(statement).toContain(`e:${label}`);
    }
    // Approved non-product entities (organization, dose form, route, class)
    // must never receive a MENTIONS edge from a text span.
    for (const label of ["Organization", "DoseForm", "RouteOfAdministration", "TherapeuticClass"]) {
      expect(statement).not.toContain(`e:${label}`);
    }
  });

  it("blocks a superseded approval before writing anything", async () => {
    const client = new RecordingClient();
    const report = await publishGraphRun({
      runId: "gimp_1",
      approval: { ...APPROVAL, status: "superseded" } as unknown as GraphPopulationApproval,
      client,
      dryRun: false,
    });
    expect(report.status).toBe("blocked");
    expect(report.reason).toContain("not an approved record");
    expect(client.statements).toHaveLength(0);
  });
});
