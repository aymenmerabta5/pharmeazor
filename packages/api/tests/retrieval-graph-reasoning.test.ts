import { describe, expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import {
  auditReasoningEvidenceClaims,
  detectMissingReasoningEvidence,
  evaluateReasoningConclusion,
  foldKgText,
  validateReasoningPath,
  type GraphBatch,
  type GraphEdge,
  type GraphNode,
  type ReasoningGraphPath,
} from "@repo/modules/retrieval";

import {
  DEFAULT_ENTITY_CANDIDATE_LIMIT,
  MAX_ENTITY_CANDIDATE_LIMIT,
  GraphReasoningBundleError,
  GraphReasoningDepthError,
  GraphReasoningPatternError,
  assembleGraphReasoningEvidenceBundle,
  createNeo4jGraphEntityResolver,
  createNeo4jGraphPathReader,
  createNeo4jGraphReasoningBundleReader,
  type GraphEntityResolutionRequest,
  type GraphPathReadRequest,
  type GraphReasoningBuildContext,
  type GraphReasoningClaimRequest,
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

const PUBLISHED_PARAMETERS = {
  published: "published",
  approved: "approved",
  promoted: "promoted",
} as const;

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");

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

function membershipRow(
  productId: string,
  medicineId: string,
  edgeOverrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  const dossierId = `med:${medicineId}`;
  return {
    membership: {
      productId,
      dossier: {
        id: dossierId,
        labels: ["GraphEntity", "MedicineGroup"],
        properties: properties(`Dossier ${medicineId}`, [], {
          candidateClusterId: dossierId,
          medicineId,
          medicineIds: [medicineId],
          schemaVersion: "kg-v1",
        }),
      },
      edge: {
        type: "HAS_PRODUCT",
        startNodeId: dossierId,
        endNodeId: productId,
        properties: {
          ...PUBLISHED,
          reviewMethod: "source_registry",
          publicationMethod: "registry_build",
          schemaVersion: "kg-v1",
          ...edgeOverrides,
        },
      },
    },
  };
}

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

async function resolve(
  request: GraphEntityResolutionRequest,
  rows: ReadonlyArray<Readonly<Record<string, unknown>>>,
  membershipRows?: ReadonlyArray<Readonly<Record<string, unknown>>>,
) {
  const responses = membershipRows === undefined ? [rows] : [rows, membershipRows];
  const client = new FakeNeo4jClient(responses);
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
      ...PUBLISHED_PARAMETERS,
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

  it("reports complete multi-dossier memberships for all AUGMENTIN products", async () => {
    const productIds = [
      "product:161c78d99d449153a5d0eaabddc78152",
      "product:23e9619851772b1682933a101a4d3d99",
      "product:679653135fd58e204b28d356e593829a",
      "product:76355371bbe7523452e09b897b8c57c8",
      "product:77af161163e8f72ad934b0c1b8669ccd",
      "product:7bda301ba09496f6473042efe7cdbc21",
      "product:ad8fb392bc4a984aefe75bcace89d5e0",
      "product:bf4a683e7c1381830a108878624eab5f",
      "product:f330a13dbc2a1c3f0d0b937a1c5b2820",
      "product:f5b8d48d7393aebd8aed6ae9ec8c84ac",
    ];
    const productRows = productIds.map((id) =>
      candidateRow(id, "AUGMENTIN", ["GraphEntity", "MedicinalProduct"], ["AUGMENTIN"], {
        candidateClusterId: id,
        medicineIds: ["MED013", "MED014"],
      }),
    );
    const memberships = productIds.flatMap((productId) => [
      membershipRow(productId, "MED013"),
      membershipRow(productId, "MED014"),
    ]);

    const { client, result } = await resolve({ term: "AUGMENTIN" }, productRows, memberships);

    expect(result.truncated).toBe(false);
    expect(result.candidates.map((candidate) => candidate.id)).toEqual([...productIds].sort());
    expect(result.multiMembership).toMatchObject({
      label: "multi_membership",
      productIds: [...productIds].sort(),
      dossierIds: ["med:MED013", "med:MED014"],
    });
    expect(result.multiMembership?.memberships).toHaveLength(20);
    expect(
      result.multiMembership?.memberships.every(
        ({ edge }) =>
          edge.type === "HAS_PRODUCT" &&
          edge.fromLabel === "MedicineGroup" &&
          edge.toLabel === "MedicinalProduct",
      ),
    ).toBe(true);
    expect(client.calls).toHaveLength(2);
    expect(client.calls[1]?.parameters.productIds).toEqual([...productIds].sort());
  });

  it("does not report multi-membership when a membership edge is unpublished", async () => {
    const productId = "product:augmentin";
    const { result } = await resolve(
      { term: "AUGMENTIN" },
      [
        candidateRow(productId, "AUGMENTIN", ["GraphEntity", "MedicinalProduct"], [], {
          medicineIds: ["MED013", "MED014"],
        }),
      ],
      [
        membershipRow(productId, "MED013"),
        membershipRow(productId, "MED014", { publicationState: "unpublished" }),
      ],
    );

    expect(result.multiMembership).toBeUndefined();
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

// ---------------------------------------------------------------------------
// T2 — bounded directed path reading
// ---------------------------------------------------------------------------

const EDGE_META = {
  reviewMethod: "source_registry",
  publicationMethod: "registry_build",
  schemaVersion: "kg-v1",
  ...PUBLISHED,
} as const;

function groupProperties(): Record<string, unknown> {
  return {
    candidateClusterId: "med:MED001",
    label: "Paracétamol",
    aliases: [],
    medicineId: "MED001",
    medicineIds: ["MED001"],
    ...EDGE_META,
  };
}

function productProperties(id = "product:1"): Record<string, unknown> {
  return {
    candidateClusterId: id,
    label: "Doliprane",
    aliases: ["DOLIPRANE"],
    productKey: `doliprane-${id}`,
    registrationNumber: "123/45 A 678/23",
    brand: "Doliprane",
    registrationStatus: "active",
    sourceIds: ["SRC_ANPP_RCP"],
    medicineIds: ["MED001"],
    buildId: "build-1",
    updatedAt: "2026-12-04T10:00:00.000Z",
    ...EDGE_META,
  };
}

function substanceProperties(id: string, dci: string): Record<string, unknown> {
  return {
    candidateClusterId: id,
    label: dci,
    aliases: [dci],
    dci,
    dciNorm: foldKgText(dci),
    ...EDGE_META,
  };
}

function rawReasoningNode(
  id: string,
  nodeLabel: string,
  properties: Record<string, unknown>,
): Record<string, unknown> {
  return { id, labels: ["GraphEntity", nodeLabel], properties };
}

function rawReasoningEdge(
  type: string,
  from: string,
  to: string,
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    type,
    startNodeId: from,
    endNodeId: to,
    properties: { ...EDGE_META, ...overrides },
  };
}

function pathRow(
  nodes: ReadonlyArray<Readonly<Record<string, unknown>>>,
  relationships: ReadonlyArray<Readonly<Record<string, unknown>>>,
): Record<string, unknown> {
  return { path: { nodes: [...nodes], relationships: [...relationships] } };
}

const GROUP = rawReasoningNode("med:MED001", "MedicineGroup", groupProperties());
const PRODUCT = rawReasoningNode("product:1", "MedicinalProduct", productProperties());
const SUBSTANCE = rawReasoningNode(
  "substance:paracetamol",
  "Substance",
  substanceProperties("substance:paracetamol", "Paracétamol"),
);
const HAS_PRODUCT = rawReasoningEdge("HAS_PRODUCT", "med:MED001", "product:1");
const CONTAINS_SUBSTANCE = rawReasoningEdge(
  "CONTAINS_SUBSTANCE",
  "product:1",
  "substance:paracetamol",
);

class FakeNeo4jPathClient implements Neo4jClient {
  readonly calls: Array<{
    readonly statements: readonly Neo4jStatement[];
  }> = [];
  private pathIndex = 0;
  private diagnosticIndex = 0;

  constructor(
    private readonly rowsFor: (
      statement: string,
      index: number,
    ) => ReadonlyArray<Readonly<Record<string, unknown>>>,
    private readonly diagnosticRowsFor: (
      statement: string,
      index: number,
    ) => ReadonlyArray<Readonly<Record<string, unknown>>> = () => [],
  ) {}

  async run(statements: readonly Neo4jStatement[]): Promise<readonly Neo4jQueryResult[]> {
    this.calls.push({ statements });
    return statements.map((statement) => {
      const isPath = statement.statement.includes("AS path");
      const index = isPath ? this.pathIndex++ : this.diagnosticIndex++;
      return {
        columns: [isPath ? "path" : "diagnostics"],
        rows: isPath
          ? this.rowsFor(statement.statement, index)
          : this.diagnosticRowsFor(statement.statement, index),
      };
    });
  }

  async query(): Promise<readonly Readonly<Record<string, unknown>>[]> {
    throw new Error("Path reader must not call query()");
  }
}

async function findPaths(
  request: GraphPathReadRequest,
  rowsFor: (
    statement: string,
    index: number,
  ) => ReadonlyArray<Readonly<Record<string, unknown>>> = () => [],
  diagnosticRowsFor: (
    statement: string,
    index: number,
  ) => ReadonlyArray<Readonly<Record<string, unknown>>> = () => [],
) {
  const client = new FakeNeo4jPathClient(rowsFor, diagnosticRowsFor);
  const result = await createNeo4jGraphPathReader(client).findPaths(request);
  return { client, result };
}

describe("graph reasoning path reader", () => {
  it("returns a complete one-hop forward path", async () => {
    const { client, result } = await findPaths(
      {
        startId: "product:1",
        endId: "substance:paracetamol",
        relationshipTypes: ["CONTAINS_SUBSTANCE"],
        minHops: 1,
        maxHops: 1,
      },
      (statement) =>
        statement.includes("<-[r1") ? [] : [pathRow([PRODUCT, SUBSTANCE], [CONTAINS_SUBSTANCE])],
    );

    expect(client.calls[0]?.statements).toHaveLength(2);
    expect(client.calls[0]?.statements[0]?.parameters).toMatchObject(PUBLISHED_PARAMETERS);
    expect(result.truncated).toBe(false);
    expect(result.returned).toBe(1);
    expect(result.total).toBe(1);
    expect(result.cursor).toBeNull();
    expect(result.paths).toHaveLength(1);
    expect(result.paths[0]?.nodes.map((node) => node.id)).toEqual([
      "product:1",
      "substance:paracetamol",
    ]);
    expect(result.paths[0]?.edges).toEqual([
      {
        type: "CONTAINS_SUBSTANCE",
        from: "product:1",
        to: "substance:paracetamol",
        fromLabel: "MedicinalProduct",
        toLabel: "Substance",
        properties: CONTAINS_SUBSTANCE.properties,
      },
    ]);
  });

  it("supports reverse traversal only through the adopted reverse allowlist", async () => {
    const { client, result } = await findPaths(
      {
        startId: "product:1",
        endId: "med:MED001",
        relationshipTypes: ["HAS_PRODUCT"],
        minHops: 1,
        maxHops: 1,
      },
      (statement) =>
        statement.includes("<-[r1") ? [pathRow([PRODUCT, GROUP], [HAS_PRODUCT])] : [],
    );

    expect(client.calls[0]?.statements).toHaveLength(2);
    expect(client.calls[0]?.statements.some((entry) => entry.statement.includes("<-[r1"))).toBe(
      true,
    );
    expect(result.paths[0]?.nodes.map((node) => node.id)).toEqual(["product:1", "med:MED001"]);
    expect(result.paths[0]?.edges[0]).toMatchObject({
      type: "HAS_PRODUCT",
      from: "med:MED001",
      to: "product:1",
      fromLabel: "MedicineGroup",
      toLabel: "MedicinalProduct",
    });
    expect(validateReasoningPath(result.paths[0]!).valid).toBe(true);
  });

  it("does not generate a reverse branch for a non-reversible edge type", async () => {
    const { client } = await findPaths(
      { startId: "product:1", relationshipTypes: ["HAS_DOSE_FORM"], maxHops: 1 },
      () => [],
    );

    expect(client.calls[0]?.statements).toHaveLength(1);
    expect(client.calls[0]?.statements[0]?.statement).not.toContain("<-[r1");
  });

  it("returns a complete two-hop path accepted by Person 1's validator", async () => {
    const { client, result } = await findPaths(
      {
        startId: "med:MED001",
        endId: "substance:paracetamol",
        relationshipTypes: ["HAS_PRODUCT", "CONTAINS_SUBSTANCE"],
        minHops: 2,
        maxHops: 2,
      },
      (statement, index) =>
        index === 0
          ? [pathRow([GROUP, PRODUCT, SUBSTANCE], [HAS_PRODUCT, CONTAINS_SUBSTANCE])]
          : [],
    );

    expect(client.calls[0]?.statements).toHaveLength(4);
    expect(result.paths).toHaveLength(1);
    expect(result.paths[0]?.nodes).toHaveLength(3);
    expect(result.paths[0]?.edges).toHaveLength(2);
    expect(result.paths[0]?.nodes[1]?.id).toBe("product:1");
    const validation = validateReasoningPath(result.paths[0]!);
    expect(validation.failure).toBeNull();
    expect(validation.valid).toBe(true);
    expect(validation.steps.map((step) => step.direction)).toEqual(["forward", "forward"]);
  });

  it("preserves reverse stored directions in a two-hop path", async () => {
    const { result } = await findPaths(
      {
        startId: "substance:paracetamol",
        endId: "med:MED001",
        relationshipTypes: ["HAS_PRODUCT", "CONTAINS_SUBSTANCE"],
        minHops: 2,
        maxHops: 2,
      },
      (statement) =>
        statement.includes("<-[r1") && statement.includes("<-[r2")
          ? [pathRow([SUBSTANCE, PRODUCT, GROUP], [CONTAINS_SUBSTANCE, HAS_PRODUCT])]
          : [],
    );

    expect(result.paths).toHaveLength(1);
    expect(result.paths[0]?.nodes.map((node) => node.id)).toEqual([
      "substance:paracetamol",
      "product:1",
      "med:MED001",
    ]);
    expect(result.paths[0]?.edges.map((edge) => [edge.type, edge.from, edge.to])).toEqual([
      ["CONTAINS_SUBSTANCE", "product:1", "substance:paracetamol"],
      ["HAS_PRODUCT", "med:MED001", "product:1"],
    ]);
    expect(validateReasoningPath(result.paths[0]!).valid).toBe(true);
  });

  it("excludes provenance-only edge types from non-terminal hops", async () => {
    const { client } = await findPaths(
      {
        startId: "product:1",
        relationshipTypes: ["AUTHORIZATION_HOLDER", "CONTAINS_SUBSTANCE"],
        minHops: 2,
        maxHops: 2,
      },
      () => [],
    );

    const statements = client.calls[0]?.statements ?? [];
    expect(statements.length).toBeGreaterThan(0);
    for (const entry of statements) {
      expect(entry.parameters.types1).toEqual(["CONTAINS_SUBSTANCE"]);
    }
  });

  it("refuses a request deeper than the adopted policy instead of shortening it", async () => {
    const client = new FakeNeo4jPathClient(() => []);

    await expect(
      createNeo4jGraphPathReader(client).findPaths({
        startId: "med:MED001",
        relationshipTypes: ["HAS_PRODUCT"],
        maxHops: 5,
      }),
    ).rejects.toBeInstanceOf(GraphReasoningDepthError);
    expect(client.calls).toHaveLength(0);
  });

  it("generates every directed pattern for three- and four-hop requests", async () => {
    for (const depth of [3, 4]) {
      const { client } = await findPaths({
        startId: "product:1",
        relationshipTypes: ["CONTAINS_SUBSTANCE"],
        minHops: depth,
        maxHops: depth,
      });
      const pathStatements = client.calls
        .flatMap((call) => call.statements)
        .filter((statement) => statement.statement.includes("AS path"));
      expect(pathStatements).toHaveLength(2 ** depth);
    }
  });

  it("returns a complete four-hop path accepted by the validator", async () => {
    const product2 = rawReasoningNode(
      "product:2",
      "MedicinalProduct",
      productProperties("product:2"),
    );
    const product3 = rawReasoningNode(
      "product:3",
      "MedicinalProduct",
      productProperties("product:3"),
    );
    const substance2 = rawReasoningNode(
      "substance:ibuprofen",
      "Substance",
      substanceProperties("substance:ibuprofen", "Ibuprofène"),
    );
    const e1 = rawReasoningEdge("CONTAINS_SUBSTANCE", "product:1", "substance:paracetamol");
    const e2 = rawReasoningEdge("CONTAINS_SUBSTANCE", "product:2", "substance:paracetamol");
    const e3 = rawReasoningEdge("CONTAINS_SUBSTANCE", "product:2", "substance:ibuprofen");
    const e4 = rawReasoningEdge("CONTAINS_SUBSTANCE", "product:3", "substance:ibuprofen");

    const { result } = await findPaths(
      {
        startId: "product:1",
        endId: "product:3",
        relationshipTypes: ["CONTAINS_SUBSTANCE"],
        minHops: 4,
        maxHops: 4,
      },
      (_statement, index) =>
        index === 5
          ? [pathRow([PRODUCT, SUBSTANCE, product2, substance2, product3], [e1, e2, e3, e4])]
          : [],
    );

    expect(result.paths).toHaveLength(1);
    expect(result.paths[0]?.nodes.map((node) => node.id)).toEqual([
      "product:1",
      "substance:paracetamol",
      "product:2",
      "substance:ibuprofen",
      "product:3",
    ]);
    expect(result.paths[0]?.edges).toHaveLength(4);
    expect(validateReasoningPath(result.paths[0]!).valid).toBe(true);
  });

  it("rejects a pattern with no legal first hop", async () => {
    const client = new FakeNeo4jPathClient(() => []);

    await expect(
      createNeo4jGraphPathReader(client).findPaths({
        startId: "product:1",
        relationshipTypes: ["AUTHORIZATION_HOLDER"],
        minHops: 2,
        maxHops: 2,
      }),
    ).rejects.toBeInstanceOf(GraphReasoningPatternError);
    expect(client.calls).toHaveLength(0);
  });

  it("validates ids, types, depth and limits before transport", async () => {
    const client = new FakeNeo4jPathClient(() => []);
    const reader = createNeo4jGraphPathReader(client);
    const valid = {
      startId: "product:1",
      relationshipTypes: ["CONTAINS_SUBSTANCE"],
    } as const;

    await expect(reader.findPaths({ ...valid, startId: "" })).rejects.toThrow("startId");
    await expect(reader.findPaths({ ...valid, endId: " " })).rejects.toThrow("endId");
    await expect(reader.findPaths({ ...valid, relationshipTypes: [] })).rejects.toThrow(
      "relationshipTypes",
    );
    await expect(
      reader.findPaths({ ...valid, relationshipTypes: ["MENTIONS_INVERSE" as never] }),
    ).rejects.toMatchObject({
      code: "edge_type_not_allowed",
      message: expect.stringContaining("Unknown kg-v1 relationship type"),
    });
    await expect(reader.findPaths({ ...valid, minHops: 0 })).rejects.toThrow("minHops");
    await expect(reader.findPaths({ ...valid, minHops: 2, maxHops: 1 })).rejects.toThrow("minHops");
    await expect(reader.findPaths({ ...valid, limit: 0 })).rejects.toThrow("limit");
    await expect(reader.findPaths({ ...valid, limit: 51 })).rejects.toThrow("limit");
    expect(client.calls).toHaveLength(0);
  });

  it("executes RS-06's synthetic disallowed-edge fixture without querying Neo4j", async () => {
    const data = JSON.parse(
      await readFile(
        join(
          REPO_ROOT,
          "tooling",
          "rules",
          "eval",
          "reasoning-scenarios",
          "synthetic-fixtures.json",
        ),
        "utf8",
      ),
    ) as {
      readonly fixtures: readonly {
        readonly scenario_id: string;
        readonly synthetic: boolean;
        readonly edges: readonly {
          readonly type: string;
          readonly from: string;
          readonly expected_gate_decision: string;
        }[];
      }[];
    };
    const fixture = data.fixtures.find((entry) => entry.scenario_id === "RS-06");
    if (!fixture) throw new Error("Missing synthetic reasoning fixture for RS-06");
    const disallowed = fixture.edges.find((candidate) => candidate.type === "TREATS");
    if (!disallowed) throw new Error("RS-06 fixture is missing its TREATS edge");
    const client = new FakeNeo4jPathClient(() => []);
    const reader = createNeo4jGraphPathReader(client);

    await expect(
      reader.findPaths({
        startId: disallowed.from,
        relationshipTypes: [disallowed.type as never],
        maxHops: 1,
      }),
    ).rejects.toMatchObject({ code: disallowed.expected_gate_decision });
    expect(fixture.synthetic).toBe(true);
    expect(client.calls).toHaveLength(0);
  });

  it("filters unpublished nodes and edges in TypeScript", async () => {
    const unpublishedNode = rawReasoningNode("product:bad", "MedicinalProduct", {
      ...productProperties("product:bad"),
      publicationState: undefined,
      reviewState: "approved_candidate",
      observationState: "quarantined",
    });
    const unpublishedEdge = rawReasoningEdge(
      "CONTAINS_SUBSTANCE",
      "product:1",
      "substance:paracetamol",
      {
        publicationState: undefined,
        reviewState: "approved_candidate",
        observationState: "quarantined",
      },
    );

    const { result } = await findPaths(
      { startId: "product:1", relationshipTypes: ["CONTAINS_SUBSTANCE"], maxHops: 1 },
      (statement) =>
        statement.includes("<-[r1")
          ? []
          : [
              pathRow([PRODUCT, unpublishedNode], [CONTAINS_SUBSTANCE]),
              pathRow([PRODUCT, SUBSTANCE], [unpublishedEdge]),
            ],
    );

    expect(result.paths).toEqual([]);
  });

  it("rejects malformed paths and mismatched stored directions", async () => {
    const wrongDirection = rawReasoningEdge(
      "CONTAINS_SUBSTANCE",
      "substance:paracetamol",
      "product:1",
    );
    const wrongType = rawReasoningEdge("MENTIONS", "product:1", "substance:paracetamol");
    const missingEndpoint = rawReasoningEdge(
      "CONTAINS_SUBSTANCE",
      "product:1",
      "substance:missing",
    );

    const { result } = await findPaths(
      { startId: "product:1", relationshipTypes: ["CONTAINS_SUBSTANCE"], maxHops: 1 },
      (statement) =>
        statement.includes("<-[r1")
          ? []
          : [
              pathRow([PRODUCT, SUBSTANCE], [wrongDirection]),
              pathRow([PRODUCT, SUBSTANCE], [wrongType]),
              pathRow([PRODUCT, SUBSTANCE], [missingEndpoint]),
              pathRow([PRODUCT], []),
            ],
    );

    expect(result.paths).toEqual([]);
  });

  it("filters by end id in the query and re-checks it in TypeScript", async () => {
    const { client, result } = await findPaths(
      {
        startId: "product:1",
        endId: "substance:other",
        relationshipTypes: ["CONTAINS_SUBSTANCE"],
        maxHops: 1,
      },
      () => [pathRow([PRODUCT, SUBSTANCE], [CONTAINS_SUBSTANCE])],
    );

    expect(client.calls[0]?.statements[0]?.parameters.endId).toBe("substance:other");
    expect(result.paths).toEqual([]);
  });

  it("deduplicates repeated rows with the same path", async () => {
    const row = pathRow([PRODUCT, SUBSTANCE], [CONTAINS_SUBSTANCE]);
    const { result } = await findPaths(
      { startId: "product:1", relationshipTypes: ["CONTAINS_SUBSTANCE"], maxHops: 1 },
      (statement) => (statement.includes("<-[r1") ? [] : [row, row]),
    );

    expect(result.paths).toHaveLength(1);
  });

  it("returns paths in deterministic depth, end-id and node order", async () => {
    const substanceA = rawReasoningNode(
      "substance:a",
      "Substance",
      substanceProperties("substance:a", "Acide"),
    );
    const substanceB = rawReasoningNode(
      "substance:b",
      "Substance",
      substanceProperties("substance:b", "Base"),
    );
    const edgeA = rawReasoningEdge("CONTAINS_SUBSTANCE", "product:1", "substance:a");
    const edgeB = rawReasoningEdge("CONTAINS_SUBSTANCE", "product:1", "substance:b");

    const { result } = await findPaths(
      { startId: "product:1", relationshipTypes: ["CONTAINS_SUBSTANCE"], maxHops: 1 },
      (statement) =>
        statement.includes("<-[r1")
          ? []
          : [pathRow([PRODUCT, substanceB], [edgeB]), pathRow([PRODUCT, substanceA], [edgeA])],
    );

    expect(result.paths.map((path) => path.nodes.at(-1)?.id)).toEqual([
      "substance:a",
      "substance:b",
    ]);
  });

  it("marks a truncated result when another path may exist", async () => {
    const substanceA = rawReasoningNode(
      "substance:a",
      "Substance",
      substanceProperties("substance:a", "Acide"),
    );
    const substanceB = rawReasoningNode(
      "substance:b",
      "Substance",
      substanceProperties("substance:b", "Base"),
    );
    const substanceC = rawReasoningNode(
      "substance:c",
      "Substance",
      substanceProperties("substance:c", "Citrate"),
    );

    const { result } = await findPaths(
      { startId: "product:1", relationshipTypes: ["CONTAINS_SUBSTANCE"], maxHops: 1, limit: 2 },
      (statement) =>
        statement.includes("<-[r1")
          ? []
          : [
              pathRow(
                [PRODUCT, substanceA],
                [rawReasoningEdge("CONTAINS_SUBSTANCE", "product:1", "substance:a")],
              ),
              pathRow(
                [PRODUCT, substanceB],
                [rawReasoningEdge("CONTAINS_SUBSTANCE", "product:1", "substance:b")],
              ),
              pathRow(
                [PRODUCT, substanceC],
                [rawReasoningEdge("CONTAINS_SUBSTANCE", "product:1", "substance:c")],
              ),
            ],
    );

    expect(result.paths).toHaveLength(2);
    expect(result.truncated).toBe(true);
    expect(result.returned).toBe(2);
    expect(result.total).toBeNull();
    expect(typeof result.cursor).toBe("string");
    expect(result.cursor?.length).toBeGreaterThan(0);
  });

  it("publishes a deterministic continuation cursor for a truncated read", async () => {
    const substanceA = rawReasoningNode(
      "substance:a",
      "Substance",
      substanceProperties("substance:a", "Acide"),
    );
    const substanceB = rawReasoningNode(
      "substance:b",
      "Substance",
      substanceProperties("substance:b", "Base"),
    );
    const rows = [
      pathRow(
        [PRODUCT, substanceA],
        [rawReasoningEdge("CONTAINS_SUBSTANCE", "product:1", "substance:a")],
      ),
      pathRow(
        [PRODUCT, substanceB],
        [rawReasoningEdge("CONTAINS_SUBSTANCE", "product:1", "substance:b")],
      ),
    ];
    const request = {
      startId: "product:1",
      relationshipTypes: ["CONTAINS_SUBSTANCE"],
      maxHops: 1,
      limit: 1,
    } as const;

    const first = await findPaths(request, (statement) =>
      statement.includes("<-[r1") ? [] : rows,
    );
    const second = await findPaths(request, (statement) =>
      statement.includes("<-[r1") ? [] : rows,
    );

    expect(first.result.returned).toBe(1);
    expect(first.result.total).toBeNull();
    expect(first.result.truncated).toBe(true);
    expect(second.result).toEqual(first.result);
    expect(second.result.cursor).toBe(first.result.cursor);
  });

  it("preserves complete properties on every returned node and edge", async () => {
    const { result } = await findPaths(
      { startId: "med:MED001", relationshipTypes: ["HAS_PRODUCT"], maxHops: 1 },
      (statement) =>
        statement.includes("<-[r1") ? [] : [pathRow([GROUP, PRODUCT], [HAS_PRODUCT])],
    );

    expect(result.paths[0]?.nodes[0]?.properties).toMatchObject(groupProperties());
    expect(result.paths[0]?.nodes[1]?.properties).toMatchObject({
      candidateClusterId: "product:1",
      label: "Doliprane",
      brand: "Doliprane",
      sourceIds: ["SRC_ANPP_RCP"],
      medicineIds: ["MED001"],
    });
    expect(result.paths[0]?.nodes[1]?.properties).not.toHaveProperty("buildId");
    expect(result.paths[0]?.nodes[1]?.properties).not.toHaveProperty("updatedAt");
    expect(result.paths[0]?.edges[0]?.properties).toMatchObject(EDGE_META);
    expect(result.provenance[0]).toMatchObject({
      buildIds: ["build-1"],
      updatedAts: ["2026-12-04T10:00:00.000Z"],
      sourceIds: ["SRC_ANPP_RCP"],
    });
  });

  it("returns an empty result when no path exists", async () => {
    const { result } = await findPaths(
      { startId: "product:1", relationshipTypes: ["HAS_DOSE_FORM"], maxHops: 1 },
      () => [],
    );

    expect(result).toEqual({
      paths: [],
      provenance: [],
      returned: 0,
      total: 0,
      truncated: false,
      cursor: null,
      diagnostics: {
        candidatePaths: 0,
        evaluatedPatterns: 1,
        filteredByPublication: { paths: 0, nodes: 0, edges: 0 },
        allowlistSkippedPatterns: 1,
        reasonCodes: ["edge_type_not_allowed"],
      },
    });
  });

  it("reports publication-filter counts and reason codes without content", async () => {
    const { result } = await findPaths(
      { startId: "product:1", relationshipTypes: ["HAS_DOSE_FORM"], maxHops: 1 },
      () => [],
      () => [
        {
          candidatePaths: 4,
          filteredPaths: 3,
          unpublishedNodes: 2,
          unpublishedEdges: 1,
        },
      ],
    );

    expect(result.diagnostics).toEqual({
      candidatePaths: 4,
      evaluatedPatterns: 1,
      filteredByPublication: { paths: 3, nodes: 2, edges: 1 },
      allowlistSkippedPatterns: 1,
      reasonCodes: ["filtered_by_publication_gate", "edge_type_not_allowed"],
    });
    expect(Object.keys(result.diagnostics).sort()).toEqual([
      "allowlistSkippedPatterns",
      "candidatePaths",
      "evaluatedPatterns",
      "filteredByPublication",
      "reasonCodes",
    ]);
  });

  it("counts direction and allowlist patterns skipped by policy", async () => {
    const { result } = await findPaths({
      startId: "product:1",
      relationshipTypes: ["AUTHORIZATION_HOLDER", "HAS_DOSE_FORM"],
      minHops: 2,
      maxHops: 2,
    });

    expect(result.diagnostics.evaluatedPatterns).toBe(1);
    expect(result.diagnostics.allowlistSkippedPatterns).toBe(3);
    expect(result.diagnostics.reasonCodes).toEqual(["edge_type_not_allowed"]);
  });

  it("is deterministic across repeated reads", async () => {
    const rows = [pathRow([PRODUCT, SUBSTANCE], [CONTAINS_SUBSTANCE])];
    const first = await findPaths(
      { startId: "product:1", relationshipTypes: ["CONTAINS_SUBSTANCE"], maxHops: 1 },
      (statement) => (statement.includes("<-[r1") ? [] : rows),
    );
    const second = await findPaths(
      { startId: "product:1", relationshipTypes: ["CONTAINS_SUBSTANCE"], maxHops: 1 },
      (statement) => (statement.includes("<-[r1") ? [] : rows),
    );

    expect(second.result).toEqual(first.result);
  });
});

// ---------------------------------------------------------------------------
// T3 — runtime evidence bundle
// ---------------------------------------------------------------------------

const BUILD_CONTEXT: GraphReasoningBuildContext = {
  buildId: "build-1",
  artifactSha256: "a".repeat(64),
  edgeCounts: {
    HAS_PRODUCT: 1,
    CONTAINS_SUBSTANCE: 1,
    REGISTERED_IN: 1,
    HAS_ROUTE: 0,
  },
};

const CLAIM_REQUEST: GraphReasoningClaimRequest = {
  medicineId: "MED001",
  sectionCode: "indications",
  field: "indication",
  value: "Traitement de la douleur",
  rowId: "row-1",
  observedAt: "2026-12-04T10:00:00.000Z",
};

function withoutWriterProperties(
  properties: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const copy = { ...properties };
  delete copy.id;
  delete copy.buildId;
  delete copy.updatedAt;
  return copy;
}

function typedNode(
  id: string,
  label: GraphNode["label"],
  properties: Record<string, unknown>,
): GraphNode {
  return {
    id,
    label,
    properties: withoutWriterProperties(properties) as GraphNode["properties"],
  };
}

function typedEdge(
  type: GraphEdge["type"],
  from: string,
  to: string,
  fromLabel: GraphNode["label"],
  toLabel: GraphNode["label"],
): GraphEdge {
  return {
    type,
    from,
    to,
    fromLabel,
    toLabel,
    properties: { ...EDGE_META },
  };
}

const TYPED_GROUP = typedNode("med:MED001", "MedicineGroup", groupProperties());
const TYPED_PRODUCT = typedNode("product:1", "MedicinalProduct", productProperties());
const TYPED_SUBSTANCE = typedNode(
  "substance:paracetamol",
  "Substance",
  substanceProperties("substance:paracetamol", "Paracétamol"),
);
const TYPED_PATH: ReasoningGraphPath = {
  nodes: [TYPED_GROUP, TYPED_PRODUCT, TYPED_SUBSTANCE],
  edges: [
    typedEdge("HAS_PRODUCT", "med:MED001", "product:1", "MedicineGroup", "MedicinalProduct"),
    typedEdge(
      "CONTAINS_SUBSTANCE",
      "product:1",
      "substance:paracetamol",
      "MedicinalProduct",
      "Substance",
    ),
  ],
};

const SOURCE_PROPERTIES: Record<string, unknown> = {
  candidateClusterId: "source:SRC_ANPP_RCP",
  label: "ANPP",
  aliases: ["ANPP"],
  sourceId: "SRC_ANPP_RCP",
  name: "ANPP",
  authorityLevel: 1,
  ...EDGE_META,
};
const TYPED_SOURCE = typedNode("source:SRC_ANPP_RCP", "Source", SOURCE_PROPERTIES);
const TYPED_REGISTERED_IN = typedEdge(
  "REGISTERED_IN",
  "product:1",
  "source:SRC_ANPP_RCP",
  "MedicinalProduct",
  "Source",
);
const TYPED_GRAPH: GraphBatch = {
  nodes: [TYPED_GROUP, TYPED_PRODUCT, TYPED_SUBSTANCE, TYPED_SOURCE],
  edges: [...TYPED_PATH.edges, TYPED_REGISTERED_IN],
};

function chainRow(): Record<string, unknown> {
  return {
    chain: {
      product: PRODUCT,
      relationship: rawReasoningEdge("REGISTERED_IN", "product:1", "source:SRC_ANPP_RCP"),
      source: rawReasoningNode("source:SRC_ANPP_RCP", "Source", SOURCE_PROPERTIES),
    },
  };
}

class FakeBundleClient implements Neo4jClient {
  readonly runs: Array<readonly Neo4jStatement[]> = [];
  readonly queries: Array<{
    readonly statement: string;
    readonly parameters: Readonly<Record<string, unknown>>;
  }> = [];

  constructor(
    private readonly pathRows: ReadonlyArray<Readonly<Record<string, unknown>>>,
    private readonly chainRows: ReadonlyArray<Readonly<Record<string, unknown>>> = [chainRow()],
    private readonly absenceRows: ReadonlyArray<Readonly<Record<string, unknown>>> = [],
  ) {}

  async run(statements: readonly Neo4jStatement[]): Promise<readonly Neo4jQueryResult[]> {
    this.runs.push(statements);
    return statements.map((_statement, index) => ({
      columns: ["path"],
      rows: index === 0 ? this.pathRows : [],
    }));
  }

  async query(
    statement: string,
    parameters: Readonly<Record<string, unknown>> = {},
  ): Promise<readonly Readonly<Record<string, unknown>>[]> {
    this.queries.push({ statement, parameters });
    if (statement.includes("REGISTERED_IN")) return this.chainRows;
    if (statement.includes("type(r) = $edgeType")) return this.absenceRows;
    throw new Error(`Unexpected query in bundle test: ${statement.slice(0, 40)}`);
  }
}

describe("graph reasoning evidence bundle", () => {
  it("builds claims, stable evidence ids and edge references", () => {
    const bundle = assembleGraphReasoningEvidenceBundle({
      question: "Which fact is supported?",
      path: TYPED_PATH,
      graph: TYPED_GRAPH,
      build: BUILD_CONTEXT,
      claim: CLAIM_REQUEST,
    });

    expect(bundle.input.question).toBe("Which fact is supported?");
    expect(bundle.input.path).toBe(TYPED_PATH);
    expect(bundle.input.claims).toHaveLength(1);
    const claim = bundle.input.claims[0]!;
    expect(claim).toMatchObject({
      medicineId: "MED001",
      sectionCode: "indications",
      field: "indication",
      value: "Traitement de la douleur",
      claimScope: "clinical",
      source: {
        sourceId: "SRC_ANPP_RCP",
        sourceName: "ANPP",
        authorityLevel: 1,
        rowId: "row-1",
        observedAt: "2026-12-04T10:00:00.000Z",
      },
    });
    expect(claim.claimId).toMatch(/^reasoning-claim:/);

    const evidence = claim.evidence[0]!;
    expect(evidence.evidenceId).toMatch(/^reasoning-evidence:/);
    expect(evidence.evidence).toMatchObject({
      kind: "registry_fact",
      sourceId: "SRC_ANPP_RCP",
      productKey: "doliprane-product:1",
      build: { buildId: "build-1", artifactSha256: "a".repeat(64) },
    });
    expect(bundle.evidenceItems).toEqual([
      {
        evidenceId: evidence.evidenceId,
        claimId: claim.claimId,
        kind: "registry_fact",
        edgeReferences: [
          {
            type: "CONTAINS_SUBSTANCE",
            from: "product:1",
            to: "substance:paracetamol",
            direction: "forward",
          },
          {
            type: "HAS_PRODUCT",
            from: "med:MED001",
            to: "product:1",
            direction: "forward",
          },
          {
            type: "REGISTERED_IN",
            from: "product:1",
            to: "source:SRC_ANPP_RCP",
            direction: "forward",
          },
        ],
      },
    ]);
  });

  it("produces evidence complete enough for Person 1 to conclude supported", () => {
    const bundle = assembleGraphReasoningEvidenceBundle({
      path: TYPED_PATH,
      graph: TYPED_GRAPH,
      build: BUILD_CONTEXT,
      claim: CLAIM_REQUEST,
    });

    const audit = auditReasoningEvidenceClaims(bundle.input.claims);
    expect(audit.claims[0]?.status).toBe("complete");
    expect(audit.conflicts).toEqual([]);

    const conclusion = evaluateReasoningConclusion(bundle.input);
    expect(conclusion.verdict).toBe("supported");
    expect(conclusion.verdictId).toBe("V-01");
    expect(conclusion.pathValidation?.valid).toBe(true);
  });

  it("keeps claim and evidence ids deterministic", () => {
    const first = assembleGraphReasoningEvidenceBundle({
      path: TYPED_PATH,
      graph: TYPED_GRAPH,
      build: BUILD_CONTEXT,
      claim: CLAIM_REQUEST,
    });
    const second = assembleGraphReasoningEvidenceBundle({
      path: TYPED_PATH,
      graph: TYPED_GRAPH,
      build: BUILD_CONTEXT,
      claim: CLAIM_REQUEST,
    });

    expect(second.input.claims[0]?.claimId).toBe(first.input.claims[0]?.claimId);
    expect(second.evidenceItems[0]?.evidenceId).toBe(first.evidenceItems[0]?.evidenceId);
  });

  it("retains an absence proof with the build identity and edge counts", () => {
    const bundle = assembleGraphReasoningEvidenceBundle({
      path: TYPED_PATH,
      graph: TYPED_GRAPH,
      build: BUILD_CONTEXT,
      claim: CLAIM_REQUEST,
      absence: {
        request: { edgeType: "HAS_ROUTE", from: "product:1" },
        graph: { nodes: [TYPED_PRODUCT], edges: [] },
      },
    });

    expect(bundle.input.absence).toMatchObject({
      request: { edgeType: "HAS_ROUTE", from: "product:1" },
      buildEdgeCounts: { HAS_ROUTE: 0 },
      build: { buildId: "build-1", artifactSha256: "a".repeat(64) },
    });
    const absence = detectMissingReasoningEvidence(bundle.input.absence!);
    expect(absence.verdict).toBe("not_recorded");
    expect(absence.reasonCode).toBe("edge_type_unpopulated");
  });

  it("distinguishes edge_not_present from edge_type_unpopulated", () => {
    const bundle = assembleGraphReasoningEvidenceBundle({
      path: TYPED_PATH,
      graph: TYPED_GRAPH,
      build: {
        ...BUILD_CONTEXT,
        edgeCounts: { ...BUILD_CONTEXT.edgeCounts, HAS_ROUTE: 1 },
      },
      claim: CLAIM_REQUEST,
      absence: {
        request: { edgeType: "HAS_ROUTE", from: "product:1" },
        graph: { nodes: [TYPED_PRODUCT], edges: [] },
      },
    });

    const absence = detectMissingReasoningEvidence(bundle.input.absence!);
    expect(absence.verdict).toBe("not_recorded");
    expect(absence.reasonCode).toBe("edge_not_present");
  });

  it("does not assume a missing build edge count means zero", () => {
    const bundle = assembleGraphReasoningEvidenceBundle({
      path: TYPED_PATH,
      graph: TYPED_GRAPH,
      build: { ...BUILD_CONTEXT, edgeCounts: {} },
      claim: CLAIM_REQUEST,
      absence: {
        request: { edgeType: "HAS_ROUTE", from: "product:1" },
        graph: { nodes: [TYPED_PRODUCT], edges: [] },
      },
    });

    const absence = detectMissingReasoningEvidence(bundle.input.absence!);
    expect(absence.verdict).toBeNull();
    expect(absence.reasonCode).toBeNull();
    expect(absence.issues.map((issue) => issue.code)).toContain("missing_build_edge_count");
  });

  it("does not claim registry evidence is complete without the source chain", () => {
    const bundle = assembleGraphReasoningEvidenceBundle({
      path: TYPED_PATH,
      graph: {
        nodes: TYPED_PATH.nodes,
        edges: TYPED_PATH.edges,
      },
      build: BUILD_CONTEXT,
      claim: CLAIM_REQUEST,
    });

    const audit = auditReasoningEvidenceClaims(bundle.input.claims);
    expect(audit.claims[0]?.status).not.toBe("complete");
    expect(audit.issues.map((issue) => issue.code)).toContain("missing_registered_in_chain");
  });

  it("rejects an invalid build context or incomplete claim", () => {
    expect(() =>
      assembleGraphReasoningEvidenceBundle({
        path: TYPED_PATH,
        graph: TYPED_GRAPH,
        build: { ...BUILD_CONTEXT, artifactSha256: "not-a-hash" },
        claim: CLAIM_REQUEST,
      }),
    ).toThrow(GraphReasoningBundleError);

    expect(() =>
      assembleGraphReasoningEvidenceBundle({
        path: TYPED_PATH,
        graph: TYPED_GRAPH,
        build: BUILD_CONTEXT,
        claim: { ...CLAIM_REQUEST, value: " " },
      }),
    ).toThrow("non-empty");
  });

  it("loads path, registry chain and absence from Neo4j", async () => {
    const client = new FakeBundleClient([
      pathRow([GROUP, PRODUCT, SUBSTANCE], [HAS_PRODUCT, CONTAINS_SUBSTANCE]),
    ]);
    const reader = createNeo4jGraphReasoningBundleReader(client, { build: BUILD_CONTEXT });

    const result = await reader.readBundles({
      startId: "med:MED001",
      relationshipTypes: ["HAS_PRODUCT", "CONTAINS_SUBSTANCE"],
      minHops: 2,
      maxHops: 2,
      question: "Which fact is supported?",
      claim: CLAIM_REQUEST,
      absence: { edgeType: "HAS_ROUTE", from: "product:1" },
    });

    expect(result.bundles).toHaveLength(1);
    expect(result.returned).toBe(1);
    expect(result.total).toBe(1);
    expect(result.truncated).toBe(false);
    expect(result.cursor).toBeNull();
    const bundle = result.bundles[0]!;
    expect(bundle.input.claims[0]?.source).toMatchObject({
      sourceId: "SRC_ANPP_RCP",
      sourceName: "ANPP",
      authorityLevel: 1,
    });
    expect(bundle.evidenceItems[0]?.edgeReferences.map((reference) => reference.type)).toEqual([
      "CONTAINS_SUBSTANCE",
      "HAS_PRODUCT",
      "REGISTERED_IN",
    ]);
    expect(bundle.input.absence?.buildEdgeCounts).toEqual(BUILD_CONTEXT.edgeCounts);
    expect(client.queries.map((query) => query.statement.includes("REGISTERED_IN"))).toContain(
      true,
    );
    const chainQuery = client.queries.find((query) => query.statement.includes("REGISTERED_IN"));
    expect(chainQuery?.parameters).toMatchObject(PUBLISHED_PARAMETERS);
    expect(client.queries.some((query) => query.statement.includes("type(r) = $edgeType"))).toBe(
      true,
    );
  });

  it("caps the bundle request path at two hops", async () => {
    const client = new FakeBundleClient([]);
    const reader = createNeo4jGraphReasoningBundleReader(client, { build: BUILD_CONTEXT });

    const result = await reader.readBundles({
      startId: "med:MED001",
      relationshipTypes: ["HAS_PRODUCT"],
      maxHops: 4,
      claim: CLAIM_REQUEST,
    });

    expect(result.diagnostics.evaluatedPatterns).toBe(6);
  });

  it("returns no bundles and runs no evidence query when the path is absent", async () => {
    const client = new FakeBundleClient([]);
    const reader = createNeo4jGraphReasoningBundleReader(client, { build: BUILD_CONTEXT });

    const result = await reader.readBundles({
      startId: "med:MED001",
      relationshipTypes: ["HAS_PRODUCT"],
      maxHops: 1,
      claim: CLAIM_REQUEST,
    });

    expect(result).toEqual({
      bundles: [],
      returned: 0,
      total: 0,
      truncated: false,
      cursor: null,
      diagnostics: {
        candidatePaths: 0,
        evaluatedPatterns: 2,
        filteredByPublication: { paths: 0, nodes: 0, edges: 0 },
        allowlistSkippedPatterns: 0,
        reasonCodes: [],
      },
    });
    expect(client.queries).toHaveLength(0);
  });

  it("rejects an invalid build context before reading the graph", () => {
    const client = new FakeBundleClient([]);
    expect(() =>
      createNeo4jGraphReasoningBundleReader(client, {
        build: { ...BUILD_CONTEXT, artifactSha256: "invalid" },
      }),
    ).toThrow(GraphReasoningBundleError);
    expect(client.runs).toHaveLength(0);
  });
});
