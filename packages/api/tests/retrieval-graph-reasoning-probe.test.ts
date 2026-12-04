import { describe, expect, it } from "bun:test";

import {
  parseProbeArgs,
  probeGraphReasoning,
  type ProbeOptions,
} from "../src/workers/retrieval/probe-graph-reasoning";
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

const META = {
  reviewMethod: "source_registry",
  publicationMethod: "registry_build",
  schemaVersion: "kg-v1",
  ...PUBLISHED,
} as const;

function common(id: string, label: string): Record<string, unknown> {
  return { candidateClusterId: id, label, aliases: [], ...META };
}

const GROUP = {
  id: "med:MED001",
  labels: ["GraphEntity", "MedicineGroup"],
  properties: {
    ...common("med:MED001", "Paracétamol"),
    medicineId: "MED001",
    medicineIds: ["MED001"],
  },
};
const PRODUCT = {
  id: "product:1",
  labels: ["GraphEntity", "MedicinalProduct"],
  properties: {
    ...common("product:1", "Doliprane"),
    productKey: "doliprane-1",
    registrationNumber: "123/45 A 678/23",
    brand: "Doliprane",
    registrationStatus: "active",
  },
};
const HAS_PRODUCT = {
  type: "HAS_PRODUCT",
  startNodeId: "med:MED001",
  endNodeId: "product:1",
  properties: { ...META },
};

function pathRow(): Record<string, unknown> {
  return { path: { nodes: [GROUP, PRODUCT], relationships: [HAS_PRODUCT] } };
}

function candidateRow(id: string, label: string): Record<string, unknown> {
  return {
    candidate: {
      id,
      labels: ["GraphEntity", "MedicinalProduct"],
      properties: { ...common(id, label) },
      exactNames: [label],
    },
  };
}

class FakeProbeClient implements Neo4jClient {
  readonly queries: string[] = [];
  readonly runs: number[] = [];
  private runCount = 0;

  constructor(
    private readonly graph: { readonly nodes: number; readonly edges: number },
    private readonly candidates: ReadonlyArray<Readonly<Record<string, unknown>>> = [],
    private readonly pathRows: ReadonlyArray<Readonly<Record<string, unknown>>> = [],
  ) {}

  async run(statements: readonly Neo4jStatement[]): Promise<readonly Neo4jQueryResult[]> {
    const diagnostic = this.runCount > 0;
    this.runCount += 1;
    this.runs.push(statements.length);
    return statements.map((_statement, index) => ({
      columns: [diagnostic ? "diagnostics" : "path"],
      rows:
        diagnostic && index === 0
          ? [{ candidatePaths: 0, filteredPaths: 0, unpublishedNodes: 0, unpublishedEdges: 0 }]
          : !diagnostic && index === 0
            ? this.pathRows
            : [],
    }));
  }

  async query(
    statement: string,
    _parameters: Readonly<Record<string, unknown>> = {},
  ): Promise<readonly Readonly<Record<string, unknown>>[]> {
    this.queries.push(statement);
    if (statement.includes("count(n)")) return [{ nodes: this.graph.nodes }];
    if (statement.includes("count(r)")) return [{ edges: this.graph.edges }];
    if (statement.includes("exactNames")) return this.candidates;
    throw new Error(`Unexpected probe query: ${statement}`);
  }
}

function options(overrides: Partial<ProbeOptions> = {}): ProbeOptions {
  return {
    startId: "med:MED001",
    relationshipTypes: ["HAS_PRODUCT"],
    minHops: 1,
    maxHops: 1,
    limit: 20,
    json: false,
    ...overrides,
  };
}

describe("graph reasoning live probe", () => {
  it("parses explicit start, target, types, depth and limit", () => {
    const parsed = parseProbeArgs([
      "--start-id",
      "med:MED001",
      "--end-id",
      "product:1",
      "--relationship-types",
      "HAS_PRODUCT,CONTAINS_SUBSTANCE",
      "--min-hops",
      "1",
      "--max-hops",
      "2",
      "--limit",
      "5",
      "--json",
    ]);

    expect(parsed).toEqual({
      startId: "med:MED001",
      endId: "product:1",
      relationshipTypes: ["HAS_PRODUCT", "CONTAINS_SUBSTANCE"],
      minHops: 1,
      maxHops: 2,
      limit: 5,
      json: true,
    });
  });

  it("parses a term probe with optional labels", () => {
    const parsed = parseProbeArgs(["--term", "doliprane", "--labels", "MedicinalProduct"]);
    expect(parsed).toEqual({
      term: "doliprane",
      labels: ["MedicinalProduct"],
      relationshipTypes: [],
      minHops: 1,
      maxHops: 2,
      limit: 20,
      json: false,
    });
  });

  it("rejects invalid probe arguments", () => {
    expect(parseProbeArgs(["--help"])).toEqual({ help: true });
    expect(() => parseProbeArgs([])).toThrow("exactly one");
    expect(() => parseProbeArgs(["--start-id", "a", "--term", "b"])).toThrow("exactly one");
    expect(() => parseProbeArgs(["--start-id", "a"])).toThrow("--relationship-types");
    expect(() => parseProbeArgs(["--term", "x", "--labels", "Substance"])).not.toThrow();
    expect(() => parseProbeArgs(["--labels", "Substance"])).toThrow("--term");
    expect(() => parseProbeArgs(["--start-id", "a", "--wat"])).toThrow("Missing value");
    expect(() =>
      parseProbeArgs(["--start-id", "a", "--relationship-types", "HAS_PRODUCT", "--limit", "x"]),
    ).toThrow("non-negative integer");
  });

  it("returns complete validated paths, counts, provenance and diagnostics", async () => {
    const client = new FakeProbeClient({ nodes: 2, edges: 1 }, [], [pathRow()]);

    const result = await probeGraphReasoning(client, options());

    expect(result.status).toBe("ok");
    expect(result.graph).toEqual({ nodes: 2, edges: 1 });
    expect(result.returned).toBe(1);
    expect(result.total).toBe(1);
    expect(result.truncated).toBe(false);
    expect(result.paths).toHaveLength(1);
    expect(result.paths[0]?.path.nodes.map((node) => node.id)).toEqual(["med:MED001", "product:1"]);
    expect(result.paths[0]?.path.edges).toHaveLength(1);
    expect(result.paths[0]?.validation).toEqual({
      valid: true,
      failureCode: null,
      steps: ["forward"],
    });
    expect(result.paths[0]?.provenance.sourceIds).toEqual([]);
    expect(result.diagnostics).toMatchObject({
      candidatePaths: 0,
      filteredByPublication: { paths: 0, nodes: 0, edges: 0 },
    });
  });

  it("surfaces ambiguous term resolution without traversing", async () => {
    const client = new FakeProbeClient({ nodes: 2, edges: 0 }, [
      candidateRow("product:1", "Doliprane"),
      candidateRow("product:2", "DOLIPRANE"),
    ]);
    const result = await probeGraphReasoning(
      client,
      options({ startId: undefined, term: "doliprane", relationshipTypes: [] }),
    );

    expect(result.status).toBe("ambiguous");
    expect(result.resolution?.candidates).toHaveLength(2);
    expect(result.paths).toEqual([]);
    expect(client.runs).toHaveLength(0);
  });

  it("resolves a unique term and uses it as the path start", async () => {
    const client = new FakeProbeClient(
      { nodes: 2, edges: 1 },
      [candidateRow("med:MED001", "Paracétamol")],
      [pathRow()],
    );
    const result = await probeGraphReasoning(
      client,
      options({ startId: undefined, term: "paracetamol", relationshipTypes: ["HAS_PRODUCT"] }),
    );

    expect(result.status).toBe("ok");
    expect(result.startId).toBe("med:MED001");
    expect(result.resolution?.candidates).toHaveLength(1);
    expect(result.paths).toHaveLength(1);
  });

  it("reports a missing term without inventing a path", async () => {
    const client = new FakeProbeClient({ nodes: 0, edges: 0 }, []);
    const result = await probeGraphReasoning(
      client,
      options({ startId: undefined, term: "unknown", relationshipTypes: [] }),
    );

    expect(result.status).toBe("not_found");
    expect(result.paths).toEqual([]);
    expect(client.runs).toHaveLength(0);
  });

  it("returns an empty successful probe when no path exists", async () => {
    const client = new FakeProbeClient({ nodes: 2, edges: 0 });
    const result = await probeGraphReasoning(client, options());

    expect(result.status).toBe("ok");
    expect(result.paths).toEqual([]);
    expect(result.returned).toBe(0);
    expect(result.total).toBe(0);
    expect(result.truncated).toBe(false);
    expect(result.diagnostics?.candidatePaths).toBe(0);
  });
});
