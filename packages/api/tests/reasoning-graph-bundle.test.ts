import { describe, expect, it } from "bun:test";

import { validateEvidenceBundle } from "@repo/modules/retrieval";

import { createNeo4jReasoningEvidenceReader } from "../src/adapters/reasoning/graph-bundle";
import type {
  Neo4jClient,
  Neo4jQueryResult,
  Neo4jStatement,
} from "../src/adapters/retrieval/neo4j-http";

const PUBLISHED = {
  publicationState: "published",
  reviewState: "approved",
  observationState: "promoted",
  schemaVersion: "kg-v1",
} as const;

const BUILD_ID = "kg-build-graph-bundle-test";
const PRODUCT_ID = "product:c8d2066067e6582f4e624b739021c1c1";
const SOURCE_ID = "source:SANTE_MSP";
const ALLOWED_URL = "https://example.test/sources/anpp";

class FakeNeo4jClient implements Neo4jClient {
  readonly statements: string[] = [];
  readonly calls: Array<{
    readonly statement: string;
    readonly parameters: Readonly<Record<string, unknown>>;
  }> = [];

  async run(_statements: readonly Neo4jStatement[]): Promise<readonly Neo4jQueryResult[]> {
    return [];
  }

  async query(
    statement: string,
    parameters: Readonly<Record<string, unknown>> = {},
  ): Promise<readonly Readonly<Record<string, unknown>>[]> {
    this.statements.push(statement);
    this.calls.push({ statement, parameters });
    if (statement.includes("evidence.evidenceId IN $evidenceIds")) {
      return [
        {
          entityId: PRODUCT_ID,
          entityBuildId: BUILD_ID,
          evidenceId: "ev_fixture",
          sourceId: "SANTE_MSP",
          artifactId: "ART_1",
          quote: "PARACETAMOL",
          documentSnapshotId: "snapshot_aaaaaaaaaaaaaaaaaaaaaaaa",
          offsetEncoding: "utf16-code-unit",
          localStart: 0,
          localEnd: 11,
          documentStart: 0,
          documentEnd: 11,
          rawContentSha256: "a".repeat(64),
          quoteSha256: "b".repeat(64),
          ...PUBLISHED,
          entityPublicationState: PUBLISHED.publicationState,
          entityReviewState: PUBLISHED.reviewState,
          entityObservationState: PUBLISHED.observationState,
          entitySchemaVersion: PUBLISHED.schemaVersion,
          relationshipPublicationState: PUBLISHED.publicationState,
          relationshipReviewState: PUBLISHED.reviewState,
          relationshipObservationState: PUBLISHED.observationState,
          relationshipSchemaVersion: PUBLISHED.schemaVersion,
          evidencePublicationState: undefined,
          evidenceReviewState: undefined,
          evidenceObservationState: undefined,
          evidenceSchemaVersion: undefined,
        },
      ];
    }
    if (statement.includes("MATCH (seed:GraphEntity)")) {
      return [
        {
          entityId: PRODUCT_ID,
          label: "MedicinalProduct",
          aliases: ["DOLIPRANE"],
          medicineIds: ["MED001"],
          sourceIds: [],
          isSeed: true,
          ...PUBLISHED,
        },
      ];
    }
    if (statement.includes("MATCH (n:GraphEntity)")) {
      return [
        {
          graphId: PRODUCT_ID,
          labels: ["GraphEntity", "MedicinalProduct"],
          // The human `label` property can collide with a schema label. The
          // reader must resolve the node from `labels(n)`, not this text.
          label: "Substance",
          properties: {
            productKey: "doliprane-test-key",
            brand: "DOLIPRANE",
            registrationNumber: "201/03 B 007/00/24",
            registrationStatus: "registered",
            medicineIds: ["MED001"],
          },
          buildId: BUILD_ID,
          ...PUBLISHED,
        },
        {
          graphId: SOURCE_ID,
          labels: ["GraphEntity", "Source"],
          label: "Source",
          properties: {
            sourceId: "SANTE_MSP",
            name: "Ministere de la Sante",
            authorityLevel: 2,
          },
          buildId: BUILD_ID,
          ...PUBLISHED,
        },
      ];
    }
    if (statement.includes("MATCH (p:MedicinalProduct)-[r:REGISTERED_IN]->(s:Source)")) {
      return [
        {
          type: "REGISTERED_IN",
          from: PRODUCT_ID,
          to: SOURCE_ID,
          fromLabel: "MedicinalProduct",
          toLabel: "Source",
          properties: {},
          buildId: BUILD_ID,
          ...PUBLISHED,
        },
      ];
    }
    if (statement.includes("MATCH (a:GraphEntity)-[r]->(b:GraphEntity)")) {
      return [];
    }
    if (statement.includes("HAS_EVIDENCE")) {
      return [
        {
          entityId: PRODUCT_ID,
          evidenceId: "ev_fixture",
          artifactId: "ART_1",
          quote: "PARACETAMOL",
          kind: "text_span",
          ...PUBLISHED,
        },
      ];
    }
    return [];
  }
}

describe("Neo4j reasoning evidence reader", () => {
  it("passes the published lifecycle as the Cypher parameter names", async () => {
    const client = new FakeNeo4jClient();
    const reader = createNeo4jReasoningEvidenceReader({
      client,
      sourceUrls: {
        async load() {
          return new Map([["SANTE_MSP", [ALLOWED_URL]]]);
        },
      },
      warn: () => undefined,
    });
    await reader.loadBundle({
      question: "What is the registration status of DOLIPRANE?",
      principalId: "user_1",
    });

    const lifecycleCalls = client.calls.filter((call) => call.statement.includes("$published"));
    expect(lifecycleCalls.length).toBeGreaterThan(0);
    for (const call of lifecycleCalls) {
      expect(call.parameters).toMatchObject({
        published: "published",
        approved: "approved",
        promoted: "promoted",
      });
    }
  });

  it("drops text evidence when the graph contract omits evidence lifecycle", async () => {
    const client = new FakeNeo4jClient();
    const reader = createNeo4jReasoningEvidenceReader({
      client,
      sourceUrls: {
        async load() {
          return new Map([["SANTE_MSP", [ALLOWED_URL]]]);
        },
      },
      warn: () => undefined,
    });
    const bundle = await reader.loadBundle({
      question: "What is the registration status of DOLIPRANE?",
      principalId: "user_1",
    });
    const validated = validateEvidenceBundle(bundle);

    expect(bundle.facts.length).toBeGreaterThan(0);
    expect(bundle.claims).toHaveLength(1);
    expect(
      client.statements.some(
        (statement) => statement.includes("labels(a)") && statement.includes("$nodeLabels"),
      ),
    ).toBe(true);
    expect(validated.claims[0]?.status).toBe("verified");
    expect(bundle.textEvidence).toHaveLength(0);
    expect(validated.allowedSourceUrls).toContain(ALLOWED_URL);
  });

  it("assigns evidence_only when verified graph evidence exists", async () => {
    const reader = createNeo4jReasoningEvidenceReader({
      client: new FakeNeo4jClient(),
      sourceUrls: {
        async load() {
          return new Map([["SANTE_MSP", [ALLOWED_URL]]]);
        },
      },
      warn: () => undefined,
    });
    const bundle = await reader.loadBundle({
      question: "What is the registration status of DOLIPRANE?",
      principalId: "user_1",
    });

    expect(bundle.facts.length).toBeGreaterThan(0);
    expect(bundle.verdict).toBe("evidence_only");
  });

  it("attaches Person 1's deterministic conclusion when the manifest identity is supplied", async () => {
    const reader = createNeo4jReasoningEvidenceReader({
      client: new FakeNeo4jClient(),
      sourceUrls: {
        async load() {
          return new Map([["SANTE_MSP", [ALLOWED_URL]]]);
        },
      },
      warn: () => undefined,
      conclusionBuild: {
        buildId: BUILD_ID,
        artifactSha256: "a".repeat(64),
        edgeCounts: { HAS_PRODUCT: 1, REGISTERED_IN: 1 },
      },
    });
    const bundle = await reader.loadBundle({
      question: "What is the registration status of DOLIPRANE?",
      principalId: "user_1",
    });

    expect(bundle.verdict).toBe("supported");
    expect(bundle.conclusion?.verdict).toBe("supported");
    expect(bundle.conclusion?.verdictId).toBe("V-01");
    expect(bundle.conclusion?.appliedRule).toBe("R-01");
  });

  it("assigns insufficient_evidence when no published entity resolves", async () => {
    const reader = createNeo4jReasoningEvidenceReader({
      client: {
        async run() {
          return [];
        },
        async query() {
          return [];
        },
      },
      sourceUrls: {
        async load() {
          return new Map();
        },
      },
      warn: () => undefined,
    });
    const bundle = await reader.loadBundle({
      question: "What is the registration status of UNKNOWN?",
      principalId: "user_1",
    });

    expect(bundle.verdict).toBe("insufficient_evidence");
    expect(bundle.buildId).toBeNull();
    expect(bundle.facts).toHaveLength(0);
  });
});
