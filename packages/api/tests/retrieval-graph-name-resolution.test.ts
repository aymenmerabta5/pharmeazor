import { describe, expect, it } from "bun:test";

import { readPublishedGraph } from "../src/adapters/retrieval/graph-evidence";
import type {
  Neo4jClient,
  Neo4jQueryResult,
  Neo4jStatement,
} from "../src/adapters/retrieval/neo4j-http";

/**
 * The live reasoning path resolves its seed terms with the measured register
 * name resolver, not only with a folded CONTAINS test. These tests pin the
 * observable contract of the graph-evidence adapter: the resolver runs on that
 * path, ambiguity is returned, and a typo the substring test missed can still
 * seed the graph.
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

describe("live graph seed resolution", () => {
  it("surfaces an ambiguous term instead of silently choosing one", async () => {
    const client = new FakeNeo4jClient({
      exact: [
        entityRow("substance:paracetamol", "PARACETAMOL", ["GraphEntity", "Substance"]),
        entityRow("med:MED001", "Paracétamol", ["GraphEntity", "MedicineGroup"]),
      ],
    });

    const graph = await readPublishedGraph(client, { terms: ["paracetamol"] });

    expect(graph.nameResolution.ambiguousTerms).toEqual(["paracetamol"]);
    expect(graph.nameResolution.terms[0]?.verdict).toBe("ambiguous");
    expect([...(graph.nameResolution.terms[0]?.candidateIds ?? [])].sort()).toEqual([
      "med:MED001",
      "substance:paracetamol",
    ]);
  });

  it("keeps exact hits resolved and does not pay for the name index", async () => {
    const client = new FakeNeo4jClient({
      exact: [entityRow("substance:paracetamol", "PARACETAMOL", ["GraphEntity", "Substance"])],
      index: [indexRow("product:unused", "UNUSED", ["GraphEntity", "MedicinalProduct"])],
    });

    const graph = await readPublishedGraph(client, { terms: ["paracetamol"] });

    expect(graph.nameResolution.terms[0]).toMatchObject({
      term: "paracetamol",
      verdict: "resolved",
      candidateIds: ["substance:paracetamol"],
    });
    expect(client.calls.some((call) => call.statement.includes("LIMIT $indexLimit"))).toBe(false);
  });

  it("reports a resolver candidate cap instead of claiming every candidate was kept", async () => {
    const client = new FakeNeo4jClient({
      exact: [
        entityRow("substance:paracetamol", "PARACETAMOL", ["GraphEntity", "Substance"]),
        entityRow("med:MED001", "Paracétamol", ["GraphEntity", "MedicineGroup"]),
      ],
    });

    const graph = await readPublishedGraph(client, { terms: ["paracetamol"] }, { entityLimit: 1 });

    expect(graph.nameResolution.terms[0]?.truncated).toBe(true);
    expect(graph.nameResolution.truncated).toBe(true);
  });

  it("recovers a typo through the bounded name index and a second seed read", async () => {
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

    const graph = await readPublishedGraph(client, { terms: ["dolipran"] });

    const seedCalls = client.calls.filter((call) =>
      call.statement.includes("MATCH (seed:GraphEntity)"),
    );
    expect(seedCalls).toHaveLength(2);
    expect(seedCalls[1]?.parameters.resolvedIds).toEqual(["product:1"]);
    expect(graph.anchors.map((anchor) => anchor.entityId)).toContain("product:1");
    expect(graph.nameResolution.terms[0]).toMatchObject({
      term: "dolipran",
      verdict: "resolved",
      candidateIds: ["product:1"],
    });
  });
});
