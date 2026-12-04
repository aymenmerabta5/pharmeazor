import { describe, expect, it } from "bun:test";

import {
  DEFAULT_ENTITY_CANDIDATE_LIMIT,
  MAX_ENTITY_CANDIDATE_LIMIT,
  createNeo4jGraphEntityResolver,
  type GraphEntityResolutionRequest,
} from "../src/adapters/retrieval/graph-reasoning";
import type {
  Neo4jClient,
  Neo4jQueryResult,
  Neo4jStatement,
} from "../src/adapters/retrieval/neo4j-http";

const PUBLISHED = {
  publicationState: "published",
  reviewState: "approved",
  observationState: "promoted",
} as const;

function properties(
  label: string,
  aliases: readonly string[] = [],
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return { label, aliases: [...aliases], ...PUBLISHED, ...overrides };
}

function candidateRow(
  id: string,
  label: string,
  nodeLabels: readonly string[],
  aliases: readonly string[] = [],
  propertyOverrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    candidate: {
      id,
      labels: [...nodeLabels],
      properties: properties(label, aliases, propertyOverrides),
      exactNames: [],
    },
  };
}

class FakeNeo4jClient implements Neo4jClient {
  readonly calls: Array<{
    readonly statement: string;
    readonly parameters: Readonly<Record<string, unknown>>;
  }> = [];

  constructor(private readonly rows: ReadonlyArray<Readonly<Record<string, unknown>>>) {}

  async run(_statements: readonly Neo4jStatement[]): Promise<readonly Neo4jQueryResult[]> {
    return [];
  }

  async query(
    statement: string,
    parameters: Readonly<Record<string, unknown>> = {},
  ): Promise<readonly Readonly<Record<string, unknown>>[]> {
    this.calls.push({ statement, parameters });
    return this.rows;
  }
}

async function resolve(
  request: GraphEntityResolutionRequest,
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>,
) {
  const client = new FakeNeo4jClient(rows);
  const result = await createNeo4jGraphEntityResolver(client).resolve(request);
  return { client, result };
}

describe("graph entity resolution", () => {
  it("resolves a canonical id and records the exact-id basis", async () => {
    const { client, result } = await resolve({ id: "product:abc" }, [
      candidateRow("product:abc", "Paracétamol", ["GraphEntity", "MedicinalProduct"]),
    ]);

    expect(result.truncated).toBe(false);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      id: "product:abc",
      label: "Paracétamol",
      matchBasis: "exact_id",
      matchedName: null,
      types: ["MedicinalProduct"],
    });
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]?.parameters).toMatchObject({
      id: "product:abc",
      term: null,
      labels: [],
      limit: DEFAULT_ENTITY_CANDIDATE_LIMIT + 1,
      ...PUBLISHED,
    });
    expect(client.calls[0]?.statement).toContain("ORDER BY entityId ASC");
    expect(client.calls[0]?.statement).toContain("LIMIT $limit");
  });

  it("matches an exact folded label and preserves the raw label", async () => {
    const { result } = await resolve({ term: "paracetamol" }, [
      candidateRow("substance:paracetamol", "Paracétamol", ["GraphEntity", "Substance"]),
    ]);

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      matchBasis: "exact_label",
      matchedName: "Paracétamol",
    });
  });

  it("matches an exact folded alias and records the raw alias", async () => {
    const { result } = await resolve({ term: "doliprane 1000 mg" }, [
      candidateRow(
        "product:doliprane",
        "Doliprane",
        ["GraphEntity", "MedicinalProduct"],
        ["DOLIPRANE", "Doliprane 1000 MG"],
      ),
    ]);

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      matchBasis: "exact_alias",
      matchedName: "Doliprane 1000 MG",
    });
  });

  it("folds Arabic alef variants for an exact label match", async () => {
    const { result } = await resolve({ term: "اديوكس" }, [
      candidateRow("product:adiox", "أديوكس", ["GraphEntity", "MedicinalProduct"]),
    ]);

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      matchBasis: "exact_label",
      matchedName: "أديوكس",
    });
  });

  it("prefers the label basis when the label and an alias fold to the same term", async () => {
    const { result } = await resolve({ term: "paracetamol" }, [
      candidateRow(
        "substance:paracetamol",
        "Paracétamol",
        ["GraphEntity", "Substance"],
        ["paracetamol"],
      ),
    ]);

    expect(result.candidates[0]).toMatchObject({
      matchBasis: "exact_label",
      matchedName: "Paracétamol",
    });
  });

  it("never accepts a substring match", async () => {
    const { result } = await resolve({ term: "doli" }, [
      candidateRow("product:doliprane", "Doliprane", ["GraphEntity", "MedicinalProduct"]),
    ]);

    expect(result.candidates).toEqual([]);
  });

  it("returns every exact candidate so ambiguity remains visible", async () => {
    const { result } = await resolve({ term: "doliprane" }, [
      candidateRow("product:2", "Doliprane", ["GraphEntity", "MedicinalProduct"]),
      candidateRow("product:1", "DOLIPRANE", ["GraphEntity", "MedicinalProduct"]),
    ]);

    expect(result.candidates.map((entry) => entry.id)).toEqual(["product:1", "product:2"]);
    expect(result.candidates.every((entry) => entry.matchBasis === "exact_label")).toBe(true);
  });

  it("applies the label filter in the query and re-checks it in TypeScript", async () => {
    const { client, result } = await resolve(
      { term: "paracetamol", labels: ["MedicinalProduct"] },
      [
        candidateRow("product:1", "Paracétamol", ["GraphEntity", "MedicinalProduct"]),
        candidateRow("substance:1", "Paracétamol", ["GraphEntity", "Substance"]),
      ],
    );

    expect(result.candidates.map((entry) => entry.id)).toEqual(["product:1"]);
    expect(client.calls[0]?.parameters.labels).toEqual(["MedicinalProduct"]);
  });

  it("rejects an unknown node label before any query", async () => {
    const client = new FakeNeo4jClient([]);
    const resolver = createNeo4jGraphEntityResolver(client);

    await expect(resolver.resolve({ term: "x", labels: ["Medicine" as never] })).rejects.toThrow(
      "Unknown kg-v1 entity label",
    );
    expect(client.calls).toHaveLength(0);
  });

  it("reports truncation when the bounded read returns an extra match", async () => {
    const { client, result } = await resolve({ term: "paracetamol", limit: 2 }, [
      candidateRow("product:1", "Paracétamol", ["GraphEntity", "MedicinalProduct"]),
      candidateRow("product:2", "Paracétamol", ["GraphEntity", "MedicinalProduct"]),
      candidateRow("product:3", "Paracétamol", ["GraphEntity", "MedicinalProduct"]),
    ]);

    expect(result.candidates).toHaveLength(2);
    expect(result.truncated).toBe(true);
    expect(client.calls[0]?.parameters.limit).toBe(3);
  });

  it("rejects an invalid limit before any query", async () => {
    const client = new FakeNeo4jClient([]);
    const resolver = createNeo4jGraphEntityResolver(client);
    const invalid = [0, -1, 1.5, MAX_ENTITY_CANDIDATE_LIMIT + 1];

    for (const limit of invalid) {
      await expect(resolver.resolve({ term: "x", limit })).rejects.toThrow(
        "Entity resolution limit",
      );
    }
    expect(client.calls).toHaveLength(0);
  });

  it("requires exactly one of id or term", async () => {
    const client = new FakeNeo4jClient([]);
    const resolver = createNeo4jGraphEntityResolver(client);

    await expect(resolver.resolve({})).rejects.toThrow("exactly one");
    await expect(resolver.resolve({ id: "a", term: "b" })).rejects.toThrow("exactly one");
    await expect(resolver.resolve({ id: "   " })).rejects.toThrow("non-empty");
    await expect(resolver.resolve({ term: "   " })).rejects.toThrow("non-empty");
    expect(client.calls).toHaveLength(0);
  });

  it("drops unpublished candidates even when the fake returns them", async () => {
    const { result } = await resolve({ term: "paracetamol" }, [
      candidateRow("product:published", "Paracétamol", ["GraphEntity", "MedicinalProduct"]),
      candidateRow("product:candidate", "Paracétamol", ["GraphEntity", "MedicinalProduct"], [], {
        publicationState: undefined,
        reviewState: "approved_candidate",
        observationState: "quarantined",
      }),
    ]);

    expect(result.candidates.map((entry) => entry.id)).toEqual(["product:published"]);
  });

  it("skips malformed rows instead of serving them", async () => {
    const { result } = await resolve({ term: "paracetamol" }, [
      candidateRow("product:ok", "Paracétamol", ["GraphEntity", "MedicinalProduct"]),
      { candidate: null },
      { candidate: { id: "", labels: ["GraphEntity"], properties: properties("x") } },
      { candidate: { id: "product:no-labels", properties: properties("x") } },
      { candidate: { id: "product:no-properties", labels: ["GraphEntity"] } },
      {
        candidate: {
          id: "product:no-type",
          labels: ["GraphEntity"],
          properties: properties("Paracétamol"),
        },
      },
      {
        candidate: {
          id: "product:id-mismatch",
          labels: ["GraphEntity", "MedicinalProduct"],
          properties: properties("Paracétamol", [], { id: "product:other" }),
        },
      },
    ]);

    expect(result.candidates.map((entry) => entry.id)).toEqual(["product:ok"]);
  });

  it("keeps ids and terms as parameters, never in the statement text", async () => {
    const injection = "x' OR 1=1 //";
    const { client, result } = await resolve({ term: injection }, []);

    expect(result.candidates).toEqual([]);
    expect(client.calls[0]?.parameters.term).toBe("x' or 1=1 //");
    expect(client.calls[0]?.statement).not.toContain("OR 1=1");
    expect(client.calls[0]?.statement).toContain("$term");
  });

  it("deduplicates repeated rows for the same canonical id", async () => {
    const { result } = await resolve({ term: "paracetamol" }, [
      candidateRow("product:1", "Paracétamol", ["GraphEntity", "MedicinalProduct"]),
      candidateRow("product:1", "Paracétamol", ["GraphEntity", "MedicinalProduct"]),
    ]);

    expect(result.candidates.map((entry) => entry.id)).toEqual(["product:1"]);
  });

  it("preserves the full properties record for downstream evidence", async () => {
    const { result } = await resolve({ id: "product:1" }, [
      candidateRow("product:1", "Doliprane", ["GraphEntity", "MedicinalProduct"], ["DOLIPRANE"], {
        sourceIds: ["SRC_ANPP_RCP"],
        medicineIds: ["MED001"],
        buildId: "build-1",
      }),
    ]);

    expect(result.candidates[0]?.properties).toMatchObject({
      label: "Doliprane",
      aliases: ["DOLIPRANE"],
      sourceIds: ["SRC_ANPP_RCP"],
      medicineIds: ["MED001"],
      buildId: "build-1",
      ...PUBLISHED,
    });
  });

  it("is deterministic for the same input rows", async () => {
    const rows = [
      candidateRow("product:2", "Doliprane", ["GraphEntity", "MedicinalProduct"]),
      candidateRow("product:1", "Doliprane", ["GraphEntity", "MedicinalProduct"]),
    ];

    const first = await resolve({ term: "doliprane" }, rows);
    const second = await resolve({ term: "doliprane" }, rows);

    expect(second.result).toEqual(first.result);
  });
});
