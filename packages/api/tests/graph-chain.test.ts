import { describe, expect, it } from "bun:test";

import { graphCommonEdgeProperties, graphCommonProperties } from "@repo/modules/retrieval";

import { createNeo4jChainStepReader } from "../src/adapters/retrieval/graph-chain";
import type {
  Neo4jClient,
  Neo4jQueryResult,
  Neo4jStatement,
} from "../src/adapters/retrieval/neo4j-http";

class FakeNeo4jClient implements Neo4jClient {
  readonly calls: Array<{
    readonly statement: string;
    readonly parameters: Readonly<Record<string, unknown>>;
  }> = [];

  constructor(private readonly responses: Neo4jQueryResult[]) {}

  async run(_statements: readonly Neo4jStatement[]): Promise<readonly Neo4jQueryResult[]> {
    return [];
  }

  async query(
    statement: string,
    parameters: Readonly<Record<string, unknown>> = {},
  ): Promise<readonly Readonly<Record<string, unknown>>[]> {
    this.calls.push({ statement, parameters });
    return this.responses.shift()?.rows ?? [];
  }
}

const BUILD_ID = "d13453fd874c7d97866a40dfd9033b5d2e39b947802441cff3e9df61d6238b3a";

function nodeRow(id: string, label: string, properties: Record<string, unknown> = {}) {
  return {
    id,
    labels: ["GraphEntity", label],
    properties: { ...graphCommonProperties(id, label, [id]), ...properties },
  };
}

function edgeRow(type: string, from: string, to: string, overrides: Record<string, unknown> = {}) {
  return {
    type,
    startNodeId: from,
    endNodeId: to,
    properties: { ...graphCommonEdgeProperties(), ...overrides },
  };
}

describe("Neo4j chain step reader", () => {
  it("reads a published node with the full lifecycle gate", async () => {
    const client = new FakeNeo4jClient([
      {
        columns: ["node"],
        rows: [
          {
            node: nodeRow("med:MED001", "MedicineGroup", {
              medicineId: "MED001",
              medicineIds: ["MED001"],
            }),
          },
        ],
      },
    ]);
    const reader = createNeo4jChainStepReader(client, { buildId: BUILD_ID });
    const node = await reader.readNode("med:MED001");

    expect(node?.id).toBe("med:MED001");
    expect(node?.label).toBe("MedicineGroup");
    expect(node?.properties.medicineId).toBe("MED001");
    expect(node?.properties.id).toBeUndefined();
    expect(client.calls[0]?.statement).toContain("entity.buildId = $buildId");
    expect(client.calls[0]?.statement).toContain("entity.publicationState = $published");
    expect(client.calls[0]?.parameters).toMatchObject({
      id: "med:MED001",
      buildId: BUILD_ID,
      published: "published",
      approved: "approved",
      promoted: "promoted",
    });
  });

  it("returns null for an unpublished start node", async () => {
    const client = new FakeNeo4jClient([
      {
        columns: ["node"],
        rows: [
          {
            node: {
              ...nodeRow("med:MED001", "MedicineGroup"),
              properties: {
                ...graphCommonProperties("med:MED001", "MedicineGroup", []),
                publicationState: "draft",
              },
            },
          },
        ],
      },
    ]);
    const reader = createNeo4jChainStepReader(client, { buildId: BUILD_ID });
    expect(await reader.readNode("med:MED001")).toBeNull();
  });

  it("expands forward neighbours with one bounded typed statement", async () => {
    const client = new FakeNeo4jClient([
      {
        columns: ["fromId", "node", "edge"],
        rows: [
          {
            fromId: "med:MED001",
            node: nodeRow("product:P1", "MedicinalProduct", {
              productKey: "P1",
              registrationNumber: "REG-P1",
              brand: "BRAND P1",
              registrationStatus: "registered",
            }),
            relationship: edgeRow("HAS_PRODUCT", "med:MED001", "product:P1"),
          },
          {
            fromId: "med:MED001",
            node: nodeRow("product:P2", "MedicinalProduct", {
              productKey: "P2",
              registrationNumber: "REG-P2",
              brand: "BRAND P2",
              registrationStatus: "registered",
            }),
            relationship: edgeRow("HAS_PRODUCT", "med:MED001", "product:P2"),
          },
        ],
      },
    ]);
    const reader = createNeo4jChainStepReader(client, { buildId: BUILD_ID });
    const expansion = await reader.expand({
      fromIds: ["med:MED001"],
      edgeType: "HAS_PRODUCT",
      direction: "forward",
      toLabel: "MedicinalProduct",
      limit: 5,
    });

    expect(expansion.edges.map((entry) => entry.node.id)).toEqual(["product:P1", "product:P2"]);
    expect(expansion.truncated).toBe(false);
    expect(client.calls[0]?.statement).toContain("-[edge]->");
    expect(client.calls[0]?.statement).toContain("from.buildId = $buildId");
    expect(client.calls[0]?.statement).toContain("to.buildId = $buildId");
    expect(client.calls[0]?.statement).toContain("edge.buildId = $buildId");
    expect(client.calls[0]?.statement).toContain("type(edge) = $edgeType");
    expect(client.calls[0]?.statement).toContain("labels(to) WHERE label = $toLabel");
    expect(client.calls[0]?.parameters).toMatchObject({
      fromIds: ["med:MED001"],
      buildId: BUILD_ID,
      edgeType: "HAS_PRODUCT",
      toLabel: "MedicinalProduct",
      limit: 6,
      published: "published",
    });
  });

  it("refuses to read without a pinned buildId", () => {
    const client = new FakeNeo4jClient([]);
    expect(() => createNeo4jChainStepReader(client, { buildId: "   " })).toThrow(
      /non-empty buildId pin/u,
    );
    expect(client.calls).toHaveLength(0);
  });

  it("uses a reverse pattern and reports truncation without a total", async () => {
    const client = new FakeNeo4jClient([
      {
        columns: ["fromId", "node", "edge"],
        rows: [
          {
            fromId: "product:P1",
            node: nodeRow("med:MED001", "MedicineGroup", {
              medicineId: "MED001",
              medicineIds: ["MED001"],
            }),
            relationship: edgeRow("HAS_PRODUCT", "med:MED001", "product:P1"),
          },
          {
            fromId: "product:P1",
            node: nodeRow("med:MED002", "MedicineGroup", {
              medicineId: "MED002",
              medicineIds: ["MED002"],
            }),
            relationship: edgeRow("HAS_PRODUCT", "med:MED002", "product:P1"),
          },
        ],
      },
    ]);
    const reader = createNeo4jChainStepReader(client, { buildId: BUILD_ID });
    const expansion = await reader.expand({
      fromIds: ["product:P1"],
      edgeType: "HAS_PRODUCT",
      direction: "reverse",
      toLabel: "MedicineGroup",
      limit: 1,
    });

    expect(expansion.edges).toHaveLength(1);
    expect(expansion.truncated).toBe(true);
    expect(client.calls[0]?.statement).toContain("<-[edge]-");
  });

  it("drops rows that do not attach to a requested frontier node", async () => {
    const client = new FakeNeo4jClient([
      {
        columns: ["fromId", "node", "edge"],
        rows: [
          {
            fromId: "med:OTHER",
            node: nodeRow("product:P9", "MedicinalProduct", {
              productKey: "P9",
              registrationNumber: "REG-P9",
              brand: "BRAND P9",
              registrationStatus: "registered",
            }),
            relationship: edgeRow("HAS_PRODUCT", "med:OTHER", "product:P9"),
          },
        ],
      },
    ]);
    const reader = createNeo4jChainStepReader(client, { buildId: BUILD_ID });
    const expansion = await reader.expand({
      fromIds: ["med:MED001"],
      edgeType: "HAS_PRODUCT",
      direction: "forward",
      toLabel: "MedicinalProduct",
      limit: 5,
    });

    expect(expansion.edges).toEqual([]);
  });

  it("returns no statement for an empty frontier", async () => {
    const client = new FakeNeo4jClient([]);
    const reader = createNeo4jChainStepReader(client, { buildId: BUILD_ID });
    const expansion = await reader.expand({
      fromIds: [],
      edgeType: "HAS_PRODUCT",
      direction: "forward",
      toLabel: "MedicinalProduct",
      limit: 5,
    });

    expect(expansion).toEqual({ edges: [], truncated: false });
    expect(client.calls).toHaveLength(0);
  });
});
