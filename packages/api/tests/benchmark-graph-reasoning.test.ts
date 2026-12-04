import { describe, expect, it } from "bun:test";

import {
  benchmarkGraphReasoning,
  parseBenchmarkArgs,
  summarizeLatencies,
} from "../src/workers/retrieval/benchmark-graph-reasoning";
import type {
  Neo4jClient,
  Neo4jQueryResult,
  Neo4jStatement,
} from "../src/adapters/retrieval/neo4j-http";

class CountingClient implements Neo4jClient {
  queries = 0;

  async run(statements: readonly Neo4jStatement[]): Promise<readonly Neo4jQueryResult[]> {
    this.queries += 1;
    return statements.map(() => ({ columns: [], rows: [] }));
  }

  async query(): Promise<readonly Readonly<Record<string, unknown>>[]> {
    this.queries += 1;
    return [];
  }
}

describe("graph reasoning benchmark", () => {
  it("summarizes nearest-rank percentiles deterministically", () => {
    expect(summarizeLatencies([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).toEqual({
      runs: 10,
      minMs: 1,
      p50Ms: 5,
      p95Ms: 10,
      maxMs: 10,
      meanMs: 5.5,
    });
  });

  it("rejects empty samples", () => {
    expect(() => summarizeLatencies([])).toThrow("At least one");
  });

  it("parses and validates a bounded four-hop request", () => {
    expect(
      parseBenchmarkArgs([
        "--start-id",
        "med:MED013",
        "--relationship-types",
        "HAS_PRODUCT,CONTAINS_SUBSTANCE",
        "--max-hops",
        "4",
        "--iterations",
        "5",
      ]),
    ).toMatchObject({
      startId: "med:MED013",
      relationshipTypes: ["HAS_PRODUCT", "CONTAINS_SUBSTANCE"],
      minHops: 1,
      maxHops: 4,
      limit: 20,
      warmup: 1,
      iterations: 5,
    });
    expect(() =>
      parseBenchmarkArgs([
        "--start-id",
        "x",
        "--relationship-types",
        "HAS_PRODUCT",
        "--max-hops",
        "5",
      ]),
    ).toThrow("at most 4");
    expect(() => parseBenchmarkArgs(["--start-id", "x"])).toThrow("relationship-types");
  });

  it("counts the fixed directed query budget and reports returned paths", async () => {
    const client = new CountingClient();
    const result = await benchmarkGraphReasoning(client, {
      startId: "med:MED013",
      relationshipTypes: ["HAS_PRODUCT", "CONTAINS_SUBSTANCE"],
      minHops: 1,
      maxHops: 4,
      limit: 20,
      warmup: 1,
      iterations: 2,
    });

    // One warmup plus two measured runs, each over four depths with the
    // publication diagnostics counted in by the path reader.
    expect(result.queryBudget).toBe(60);
    expect(result.latency.runs).toBe(2);
    expect(client.queries).toBeGreaterThan(0);
  });
});
