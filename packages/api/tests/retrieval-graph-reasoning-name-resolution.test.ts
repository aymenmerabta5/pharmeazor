import { describe, expect, it } from "bun:test";

import {
  MAX_ENTITY_NAME_INDEX,
  createNeo4jGraphEntityResolver,
  type GraphEntityResolutionRequest,
} from "../src/adapters/retrieval/graph-reasoning";
import type {
  Neo4jClient,
  Neo4jQueryResult,
  Neo4jStatement,
} from "../src/adapters/retrieval/neo4j-http";

/**
 * The production reasoning path resolves entities through the measured
 * register-name resolver, not only through exact folding. These tests pin the
 * wiring: one bounded published read, the resolver's verdict (including
 * ambiguity and near matches) reaching the caller instead of being collapsed
 * to one winner, and the previous exact match kept as a floor.
 */

const PUBLISHED = {
  publicationState: "published",
  reviewState: "approved",
  observationState: "promoted",
} as const;

const PUBLISHED_PARAMETERS = {
  published: "published",
  approved: "approved",
  promoted: "promoted",
} as const;

class FakeNeo4jClient implements Neo4jClient {
  readonly calls: Array<{
    readonly statement: string;
    readonly parameters: Readonly<Record<string, unknown>>;
  }> = [];

  constructor(
    private readonly responses: ReadonlyArray<ReadonlyArray<Readonly<Record<string, unknown>>>>,
  ) {}

  async run(_statements: readonly Neo4jStatement[]): Promise<readonly Neo4jQueryResult[]> {
    return [];
  }

  async query(
    statement: string,
    parameters: Readonly<Record<string, unknown>> = {},
  ): Promise<readonly Readonly<Record<string, unknown>>[]> {
    this.calls.push({ statement, parameters });
    return this.responses[this.calls.length - 1] ?? [];
  }
}

function properties(overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return { aliases: [], ...PUBLISHED, ...overrides };
}

function entityRow(
  id: string,
  label: string,
  nodeLabels: readonly string[],
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    candidate: {
      id,
      labels: [...nodeLabels],
      properties: properties({ label, ...overrides }),
      exactNames: [],
    },
  };
}

function productRow(
  id: string,
  brand: string,
  dosage: string,
  form: string,
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return entityRow(id, brand, ["GraphEntity", "MedicinalProduct"], {
    brand,
    dosage,
    form,
    dci: "PARACETAMOL",
    registrationNumber: `REG-${id}`,
    ...overrides,
  });
}

async function resolve(
  request: GraphEntityResolutionRequest,
  responses: ReadonlyArray<ReadonlyArray<Readonly<Record<string, unknown>>>>,
) {
  const client = new FakeNeo4jClient(responses);
  const result = await createNeo4jGraphEntityResolver(client).resolve(request);
  return { client, result };
}

describe("graph entity resolution through the register-name resolver", () => {
  it("keeps an id request on the exact, id-bounded read", async () => {
    const { client, result } = await resolve({ id: "product:abc" }, [
      [entityRow("product:abc", "Paracétamol", ["GraphEntity", "MedicinalProduct"])],
    ]);

    expect(result.candidates.map((candidate) => candidate.id)).toEqual(["product:abc"]);
    expect(result.nameResolution).toBeUndefined();
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]?.statement).toContain("LIMIT $limit");
    expect(client.calls[0]?.parameters).toMatchObject({
      id: "product:abc",
      term: null,
      ...PUBLISHED_PARAMETERS,
    });
  });

  it("resolves a brand with strength through the bounded name read", async () => {
    const { client, result } = await resolve({ term: "DOLIPRANE 100MG COMPRIME" }, [
      [
        productRow("product:doli-100", "DOLIPRANE", "100MG", "COMPRIME PELLICULE"),
        productRow("product:doli-500", "DOLIPRANE", "500MG", "COMPRIME PELLICULE"),
      ],
    ]);

    expect(result.nameResolution?.verdict).toBe("resolved");
    expect(result.candidates.map((candidate) => candidate.id)).toEqual(["product:doli-100"]);
    expect(result.candidates[0]?.matchBasis).toBe("brand_key");
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]?.statement).toContain("LIMIT $indexLimit");
    expect(client.calls[0]?.parameters).toMatchObject({
      id: null,
      labels: [],
      indexLimit: MAX_ENTITY_NAME_INDEX + 1,
      ...PUBLISHED_PARAMETERS,
    });
  });

  it("surfaces every candidate of an ambiguous name instead of picking one", async () => {
    const { result } = await resolve({ term: "DOLIPRANE" }, [
      [
        productRow("product:doli-100", "DOLIPRANE", "100MG", "COMPRIME PELLICULE"),
        productRow("product:doli-suppo", "DOLIPRANE", "100MG", "SUPPOSITOIRE"),
      ],
    ]);

    expect(result.nameResolution?.verdict).toBe("ambiguous");
    expect(result.candidates.map((candidate) => candidate.id).sort()).toEqual([
      "product:doli-100",
      "product:doli-suppo",
    ]);
  });

  it("reports a fuzzy match with its edit distance and keeps a near rival visible", async () => {
    const { result } = await resolve({ term: "DOLIPRAN" }, [
      [
        productRow("product:doliprane", "DOLIPRANE", "500MG", "COMPRIME"),
        productRow("product:dolicrane", "DOLICRANE", "500MG", "COMPRIME"),
      ],
    ]);

    expect(result.nameResolution?.verdict).toBe("resolved");
    expect(result.candidates[0]).toMatchObject({
      id: "product:doliprane",
      matchBasis: "fuzzy",
      editDistance: 1,
    });
    expect(result.nameResolution?.nearMatches.map((candidate) => candidate.id)).toContain(
      "product:dolicrane",
    );
  });

  it("reports an unresolved name as not_found rather than inventing a winner", async () => {
    const { result } = await resolve({ term: "ZZZZZZZZ" }, [
      [productRow("product:doli-100", "DOLIPRANE", "100MG", "COMPRIME")],
    ]);

    expect(result.candidates).toEqual([]);
    expect(result.nameResolution?.verdict).toBe("not_found");
  });

  it("restricts the read and the resolver to the requested labels", async () => {
    const { client, result } = await resolve({ term: "paracetamol", labels: ["Substance"] }, [
      [
        entityRow("substance:paracetamol", "PARACETAMOL", ["GraphEntity", "Substance"], {
          dci: "PARACETAMOL",
        }),
        entityRow("product:paracetamol", "PARACETAMOL", ["GraphEntity", "MedicinalProduct"], {
          brand: "PARACETAMOL",
          dosage: "500MG",
          form: "COMPRIME",
          dci: "PARACETAMOL",
        }),
      ],
    ]);

    expect(client.calls[0]?.parameters.labels).toEqual(["Substance"]);
    expect(result.candidates.map((candidate) => candidate.id)).toEqual(["substance:paracetamol"]);
    expect(result.candidates[0]?.types).toEqual(["Substance"]);
  });

  it("drops unpublished rows instead of serving them", async () => {
    const { result } = await resolve({ term: "DOLIPRANE" }, [
      [
        productRow("product:published", "DOLIPRANE", "500MG", "COMPRIME"),
        productRow("product:unpublished", "DOLIPRANE", "500MG", "COMPRIME", {
          publicationState: undefined,
          reviewState: "approved_candidate",
          observationState: "quarantined",
        }),
      ],
    ]);

    expect(result.candidates.map((candidate) => candidate.id)).toEqual(["product:published"]);
  });

  it("marks a capped name read as truncated instead of hiding it", async () => {
    const rows = [
      productRow("product:first", "DOLIPRANE", "500MG", "COMPRIME"),
      ...Array.from({ length: MAX_ENTITY_NAME_INDEX }, (_, index) =>
        productRow(`product:extra-${index}`, `PRODUIT ${index}`, "500MG", "COMPRIME"),
      ),
    ];
    const { result } = await resolve({ term: "DOLIPRANE" }, [rows]);

    expect(result.nameResolution?.indexTruncated).toBe(true);
    expect(result.nameResolution?.verdict).toBe("resolved");
    expect(result.truncated).toBe(true);
  });

  it("keeps an exact alias the resolver's strength filter would reject", async () => {
    const { result } = await resolve({ term: "DOLIPRANE 1000MG" }, [
      [
        entityRow("product:alias", "Doliprane", ["GraphEntity", "MedicinalProduct"], {
          aliases: ["DOLIPRANE 1000MG"],
        }),
      ],
    ]);

    expect(result.nameResolution?.verdict).toBe("not_found");
    expect(result.candidates.map((candidate) => candidate.id)).toEqual(["product:alias"]);
    expect(result.candidates[0]?.matchBasis).toBe("exact_alias");
  });

  it("keeps the term as a parameter in the name read", async () => {
    const injection = "x' OR 1=1 //";
    const { client } = await resolve({ term: injection }, [[]]);

    expect(client.calls[0]?.parameters.term).toBe("x' or 1=1 //");
    expect(client.calls[0]?.statement).not.toContain("OR 1=1");
    expect(client.calls[0]?.statement).toContain("$term");
  });
});
