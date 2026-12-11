import { describe, expect, it } from "bun:test";

import { createNeo4jReasoningEvidenceReader } from "../src/adapters/reasoning/graph-bundle";
import type {
  Neo4jClient,
  Neo4jQueryResult,
  Neo4jStatement,
} from "../src/adapters/retrieval/neo4j-http";

/**
 * The live `reason_with_verified_evidence` path must carry the name resolver's
 * ambiguity and gaps into the bundle limitations the model reads.
 *
 * This file imports the reasoning adapter, which pulls the server-only
 * application config, so it needs the same environment as
 * `reasoning-graph-bundle.test.ts` (see the repository's CI env preparation).
 */

const PUBLISHED = {
  publicationState: "published",
  reviewState: "approved",
  observationState: "promoted",
  schemaVersion: "kg-v1",
} as const;

const BUILD_ID = "kg-build-name-resolution-test";

function entityRow(
  entityId: string,
  label: string,
  labels: readonly string[],
  aliases: readonly string[] = [],
): Record<string, unknown> {
  return {
    entityId,
    label,
    labels: [...labels],
    aliases: [...aliases],
    medicineIds: ["MED001"],
    isSeed: true,
    buildId: BUILD_ID,
    ...PUBLISHED,
  };
}

function indexRow(
  id: string,
  label: string,
  labels: readonly string[],
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    candidate: {
      id,
      labels: [...labels],
      properties: {
        label,
        aliases: [label],
        candidateClusterId: id,
        ...PUBLISHED,
        ...overrides,
      },
      exactNames: [],
    },
  };
}

interface FakeOptions {
  readonly exact?: ReadonlyArray<Record<string, unknown>>;
  readonly index?: ReadonlyArray<Record<string, unknown>>;
  readonly resolved?: ReadonlyArray<Record<string, unknown>>;
}

class FakeNeo4jClient implements Neo4jClient {
  readonly calls: Array<{
    readonly statement: string;
    readonly parameters: Readonly<Record<string, unknown>>;
  }> = [];

  constructor(private readonly options: FakeOptions = {}) {}

  async run(_statements: readonly Neo4jStatement[]): Promise<readonly Neo4jQueryResult[]> {
    return [];
  }

  async query(
    statement: string,
    parameters: Readonly<Record<string, unknown>> = {},
  ): Promise<readonly Readonly<Record<string, unknown>>[]> {
    this.calls.push({ statement, parameters });
    if (statement.includes("LIMIT $indexLimit")) return this.options.index ?? [];
    if (statement.includes("MATCH (seed:GraphEntity)")) {
      const resolvedIds = Array.isArray(parameters.resolvedIds) ? parameters.resolvedIds : [];
      return resolvedIds.length > 0 ? (this.options.resolved ?? []) : (this.options.exact ?? []);
    }
    return [];
  }
}

function reader(client: Neo4jClient) {
  return createNeo4jReasoningEvidenceReader({
    client,
    sourceUrls: {
      async load() {
        return new Map();
      },
    },
    warn: () => undefined,
  });
}

describe("reasoning bundle name-resolution limits", () => {
  it("puts an ambiguous seed term in the bundle limitations", async () => {
    const client = new FakeNeo4jClient({
      exact: [
        entityRow("substance:paracetamol", "PARACETAMOL", ["GraphEntity", "Substance"]),
        entityRow("med:MED001", "Paracétamol", ["GraphEntity", "MedicineGroup"]),
      ],
    });

    const bundle = await reader(client).loadBundle({
      question: "What is the status of PARACETAMOL?",
      principalId: "user_1",
    });

    expect(
      bundle.limitations.some(
        (line) => line.includes("Ambiguous graph terms") && line.includes("paracetamol"),
      ),
    ).toBe(true);
  });

  it("discloses a resolver candidate cap in the bundle limitations", async () => {
    const client = new FakeNeo4jClient({
      exact: [
        entityRow("substance:paracetamol", "PARACETAMOL", ["GraphEntity", "Substance"]),
        entityRow("med:MED001", "Paracétamol", ["GraphEntity", "MedicineGroup"]),
      ],
    });

    const bundle = await createNeo4jReasoningEvidenceReader({
      client,
      limits: { entityLimit: 1 },
      sourceUrls: {
        async load() {
          return new Map();
        },
      },
      warn: () => undefined,
    }).loadBundle({
      question: "What is the status of PARACETAMOL?",
      principalId: "user_1",
    });

    expect(
      bundle.limitations.some(
        (line) => line.includes("candidate cap") && line.includes("paracetamol"),
      ),
    ).toBe(true);
  });

  it("reports a typo term as resolved, not unresolved, after the index fallback", async () => {
    const client = new FakeNeo4jClient({
      exact: [],
      index: [
        indexRow("product:1", "DOLIPRANE", ["GraphEntity", "MedicinalProduct"], {
          brand: "DOLIPRANE",
          dosage: "500MG",
          form: "COMPRIME",
          dci: "PARACETAMOL",
        }),
      ],
      resolved: [entityRow("product:1", "DOLIPRANE", ["GraphEntity", "MedicinalProduct"])],
    });

    const bundle = await reader(client).loadBundle({
      question: "What is the status of DOLIPRAN?",
      principalId: "user_1",
    });

    expect(
      bundle.limitations.some(
        (line) => line.includes("resolved these terms") && line.includes("dolipran"),
      ),
    ).toBe(false);
    expect(
      client.calls.some((call) => {
        const ids = call.parameters.resolvedIds;
        return Array.isArray(ids) && ids.includes("product:1");
      }),
    ).toBe(true);
  });
});
