import { describe, expect, it } from "bun:test";

import type { RetrievalFilter } from "@repo/services/retrieval";

import {
  bridgeGraphEvidence,
  bridgeGraphAnchors,
  mergeGraphCandidates,
  type GraphChunkSource,
} from "../src/adapters/retrieval/graph-bridge";
import {
  readPublishedGraph,
  readPublishedGraphEvidence,
} from "../src/adapters/retrieval/graph-evidence";
import { createNeo4jGraphRetrieval } from "../src/adapters/retrieval/graph";
import type {
  Neo4jClient,
  Neo4jQueryResult,
  Neo4jStatement,
} from "../src/adapters/retrieval/neo4j-http";

/**
 * The graph arm is only allowed to serve fully published records. The reader
 * checks the Cypher predicate and re-checks every row in code, so these tests
 * feed it candidate rows that the query should have excluded and assert that
 * they never reach the bridge.
 */

const PUBLISHED = {
  publicationState: "published",
  reviewState: "approved",
  observationState: "promoted",
} as const;

const BUILD_ID = "d13453fd874c7d97866a40dfd9033b5d2e39b947802441cff3e9df61d6238b3a";

const FILTER: RetrievalFilter = {
  medicineIds: [],
  sectionCodes: [],
  languages: [],
  sourceIds: [],
};

function entityRow(
  entityId: string,
  label: string,
  isSeed: boolean,
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    entityId,
    label,
    aliases: [],
    isSeed,
    schemaVersion: "kg-v1",
    buildId: BUILD_ID,
    ...PUBLISHED,
    ...overrides,
  };
}

function evidenceRow(
  entityId: string,
  evidenceId: string,
  artifactId: string,
  quote: string,
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    entityId,
    evidenceId,
    artifactId,
    quote,
    kind: "text_span",
    ...PUBLISHED,
    evidencePublicationState: PUBLISHED.publicationState,
    evidenceReviewState: PUBLISHED.reviewState,
    evidenceObservationState: PUBLISHED.observationState,
    evidenceSchemaVersion: "kg-v1",
    relationshipPublicationState: PUBLISHED.publicationState,
    relationshipReviewState: PUBLISHED.reviewState,
    relationshipObservationState: PUBLISHED.observationState,
    relationshipSchemaVersion: "kg-v1",
    ...overrides,
  };
}

class FakeNeo4jClient implements Neo4jClient {
  readonly calls: Array<{
    readonly statement: string;
    readonly parameters: Readonly<Record<string, unknown>>;
  }> = [];

  constructor(
    private readonly entityRows: ReadonlyArray<Readonly<Record<string, unknown>>>,
    private readonly evidenceRows: ReadonlyArray<Readonly<Record<string, unknown>>>,
  ) {}

  async run(_statements: readonly Neo4jStatement[]): Promise<readonly Neo4jQueryResult[]> {
    return [];
  }

  async query(
    statement: string,
    parameters: Readonly<Record<string, unknown>> = {},
  ): Promise<readonly Readonly<Record<string, unknown>>[]> {
    this.calls.push({ statement, parameters });
    return statement.includes("HAS_EVIDENCE") ? this.evidenceRows : this.entityRows;
  }
}

describe("published graph evidence reader", () => {
  it("drops candidate entities and evidence even when the fake returns them", async () => {
    const client = new FakeNeo4jClient(
      [
        entityRow("e1", "Paracétamol", true),
        entityRow("e2", "Paracétamol", true, {
          publicationState: undefined,
          reviewState: "approved_candidate",
          observationState: "quarantined",
        }),
      ],
      [
        evidenceRow("e1", "ev1", "art1", "Doliprane est indiqué chez l'adulte."),
        evidenceRow("e2", "ev2", "art1", "Candidate evidence must not leak.", {
          publicationState: undefined,
          reviewState: "approved_candidate",
          observationState: "quarantined",
        }),
      ],
    );

    const evidence = await readPublishedGraphEvidence(client, { terms: ["paracetamol"] });

    expect(evidence).toHaveLength(1);
    expect(evidence[0]?.evidenceId).toBe("ev1");
    expect(evidence[0]?.score).toBe(1);
    expect(client.calls).toHaveLength(2);
    expect(client.calls[1]?.parameters.entityIds).toEqual(["e1"]);
  });

  it("drops published entities written under another schema version", async () => {
    const client = new FakeNeo4jClient(
      [entityRow("e1", "Paracétamol", true, { schemaVersion: "kg-v0" })],
      [evidenceRow("e1", "ev1", "art1", "Doliprane est indiqué.")],
    );

    const evidence = await readPublishedGraphEvidence(client, { terms: ["paracetamol"] });

    expect(evidence).toEqual([]);
  });

  it("drops evidence whose Evidence node or HAS_EVIDENCE edge is not published", async () => {
    const client = new FakeNeo4jClient(
      [entityRow("e1", "Paracétamol", true)],
      [
        evidenceRow("e1", "ev1", "art1", "Published evidence.", {
          evidencePublicationState: "candidate",
          evidenceReviewState: "unreviewed",
          evidenceObservationState: "candidate",
        }),
        evidenceRow("e1", "ev2", "art1", "Published evidence with a candidate edge.", {
          relationshipReviewState: "approved_candidate",
        }),
        evidenceRow("e1", "ev3", "art1", "Published evidence."),
      ],
    );

    const evidence = await readPublishedGraphEvidence(client, { terms: ["paracetamol"] });

    expect(evidence.map((entry) => entry.evidenceId)).toEqual(["ev3"]);
  });

  it("expands one hop through a published relationship and halves the neighbour score", async () => {
    const client = new FakeNeo4jClient(
      [
        entityRow("e1", "Paracétamol", true),
        entityRow("e3", "Douleur", false),
        entityRow("e4", "Douleur", false, {
          publicationState: undefined,
          reviewState: "approved_candidate",
          observationState: "quarantined",
        }),
      ],
      [
        evidenceRow("e1", "ev1", "art1", "Paracétamol indiqué."),
        evidenceRow("e3", "ev3", "art2", "Douleur légère à modérée."),
        evidenceRow("e4", "ev4", "art2", "Candidate neighbour evidence."),
      ],
    );

    const evidence = await readPublishedGraphEvidence(client, { terms: ["paracetamol"] });

    expect(evidence.find((entry) => entry.evidenceId === "ev1")?.score).toBe(1);
    expect(evidence.find((entry) => entry.evidenceId === "ev3")?.score).toBe(0.5);
    expect(evidence.find((entry) => entry.evidenceId === "ev4")).toBeUndefined();
  });

  it("counts the same quote once at the strongest entity score", async () => {
    const client = new FakeNeo4jClient(
      [entityRow("e1", "Paracétamol", true), entityRow("e3", "Douleur", false)],
      [
        evidenceRow("e1", "ev1", "art1", "Shared quote."),
        evidenceRow("e3", "ev3", "art1", "Shared quote."),
      ],
    );

    const evidence = await readPublishedGraphEvidence(client, { terms: ["paracetamol"] });

    expect(evidence).toHaveLength(1);
    expect(evidence[0]?.evidenceId).toBe("ev1");
    expect(evidence[0]?.score).toBe(1);
  });

  it("escapes the apostrophe in the accent-folding Cypher", async () => {
    // The fold table normalises the curly apostrophe to a straight one. An
    // unescaped `'` closes the Cypher string literal and the whole statement
    // fails at parse time, so the literal must carry a backslash escape.
    const client = new FakeNeo4jClient([], []);
    await readPublishedGraph(client, { terms: ["d'olive"] });

    const statement = client.calls[0]?.statement ?? "";
    expect(statement).toContain("'\\''");
    expect(statement).not.toContain("''')");
  });

  it("does not seed the graph with a bare strength", async () => {
    const client = new FakeNeo4jClient([], []);
    await readPublishedGraph(client, { terms: ["1000", "doliprane"] });

    // "1000" appears in dozens of document titles. Matching it would fill the
    // seed cap with documents that are merely about that dosage, so only the
    // name reaches the Cypher parameters.
    expect(client.calls[0]?.parameters.terms).toEqual(["doliprane"]);
  });

  it("drops function words before seeding the graph", async () => {
    const client = new FakeNeo4jClient([], []);
    await readPublishedGraph(client, {
      terms: ["anti", "inflammatoire", "mal", "de", "dent"],
    });

    // `de` is a substring of `acide`, `codéine` and `hydrochlorothiazide`;
    // `mal` is a substring of `MALEATE`. Keeping either turns a substring seed
    // into a register-wide match, so only the content words survive.
    expect(client.calls[0]?.parameters.terms).toEqual(["anti", "inflammatoire", "dent"]);
  });

  it("does not query Neo4j when every term is a function word", async () => {
    const client = new FakeNeo4jClient([], []);
    await readPublishedGraph(client, { terms: ["de", "la", "pour", "traitement"] });
    expect(client.calls).toHaveLength(0);
  });

  it("does not query Neo4j when every term is a measurement", async () => {
    const client = new FakeNeo4jClient([], []);
    await readPublishedGraph(client, { terms: ["1000", "500"] });
    expect(client.calls).toHaveLength(0);
  });

  it("does not query Neo4j when the query has no usable terms", async () => {
    const client = new FakeNeo4jClient([], []);
    const evidence = await readPublishedGraphEvidence(client, { terms: ["a", " "] });
    expect(evidence).toEqual([]);
    expect(client.calls).toHaveLength(0);
  });

  it("does not query evidence when no published entity survives", async () => {
    const client = new FakeNeo4jClient(
      [
        entityRow("e2", "Paracétamol", true, {
          publicationState: undefined,
          reviewState: "approved_candidate",
          observationState: "quarantined",
        }),
      ],
      [],
    );

    const evidence = await readPublishedGraphEvidence(client, { terms: ["paracetamol"] });

    expect(evidence).toEqual([]);
    expect(client.calls).toHaveLength(1);
  });

  it("drops non-text-span evidence even when the fake returns it", async () => {
    const client = new FakeNeo4jClient(
      [entityRow("e1", "Paracétamol", true)],
      [
        evidenceRow("e1", "ev1", "art1", "Text span quote."),
        evidenceRow("e1", "ev2", "art1", "", {
          kind: "structured_row",
          quote: "registers carry no quote",
        }),
        evidenceRow("e1", "ev3", "art1", "", {
          kind: "metadata",
          quote: "metadata carries no quote",
        }),
      ],
    );

    const evidence = await readPublishedGraphEvidence(client, { terms: ["paracetamol"] });

    expect(evidence.map((entry) => entry.evidenceId)).toEqual(["ev1"]);
  });

  it("drops evidence rows missing a quote, artifact id, or evidence id", async () => {
    const client = new FakeNeo4jClient(
      [entityRow("e1", "Paracétamol", true)],
      [
        evidenceRow("e1", "ev1", "art1", ""),
        evidenceRow("e1", "ev2", "", "Doliprane est indiqué."),
        evidenceRow("e1", "", "art1", "Doliprane est indiqué."),
        evidenceRow("e1", "ev4", "art1", "Doliprane est indiqué."),
      ],
    );

    const evidence = await readPublishedGraphEvidence(client, { terms: ["paracetamol"] });

    expect(evidence.map((entry) => entry.evidenceId)).toEqual(["ev4"]);
  });
});

describe("graph evidence to chunk bridge", () => {
  it("matches the exact quote inside the same artifact only", () => {
    const ranked = bridgeGraphEvidence(
      [{ evidenceId: "ev1", entityId: "e1", artifactId: "art1", quote: "exact quote", score: 1 }],
      [
        { chunkId: "c1", artifactId: "art1", content: "prefix exact quote suffix" },
        { chunkId: "c2", artifactId: "art1", content: "EXACT QUOTE" },
        { chunkId: "c3", artifactId: "art2", content: "exact quote" },
      ],
      10,
    );

    expect(ranked.map((entry) => entry.chunkId)).toEqual(["c1"]);
  });

  it("sums distinct quotes that land in the same chunk", () => {
    const ranked = bridgeGraphEvidence(
      [
        { evidenceId: "ev1", entityId: "e1", artifactId: "art1", quote: "first", score: 0.5 },
        { evidenceId: "ev2", entityId: "e1", artifactId: "art1", quote: "second", score: 0.25 },
      ],
      [{ chunkId: "c1", artifactId: "art1", content: "first and second" }],
      10,
    );

    expect(ranked).toEqual([{ chunkId: "c1", score: 0.75, rank: 1 }]);
  });

  it("deduplicates, ranks by score, and applies the candidate limit", () => {
    const ranked = bridgeGraphEvidence(
      [
        { evidenceId: "ev1", entityId: "e1", artifactId: "art1", quote: "low", score: 0.2 },
        { evidenceId: "ev2", entityId: "e1", artifactId: "art1", quote: "high", score: 0.9 },
      ],
      [
        { chunkId: "c1", artifactId: "art1", content: "low" },
        { chunkId: "c2", artifactId: "art1", content: "high" },
        { chunkId: "c3", artifactId: "art1", content: "high low" },
      ],
      2,
    );

    expect(ranked.map((entry) => entry.chunkId)).toEqual(["c3", "c2"]);
    expect(ranked[0]?.rank).toBe(1);
    expect(ranked[1]?.rank).toBe(2);
  });
});

describe("Neo4j graph retrieval composition", () => {
  it("passes the request filter, model, and published evidence to the bridge", async () => {
    const client = new FakeNeo4jClient(
      [entityRow("e1", "Paracétamol", true)],
      [evidenceRow("e1", "ev1", "art1", "Doliprane est indiqué.")],
    );
    let seen: Parameters<GraphChunkSource["loadChunks"]>[0] | null = null;
    const source: GraphChunkSource = {
      async loadChunks(query) {
        seen = query;
        return [
          {
            chunkId: "chunk-1",
            artifactId: "art1",
            content: "Doliprane est indiqué. Chez l'adulte.",
          },
        ];
      },
    };
    const filter: RetrievalFilter = {
      medicineIds: ["MED001"],
      sectionCodes: ["indications"],
      languages: ["fr"],
      sourceIds: ["ANPP_RCP"],
    };
    const adapter = createNeo4jGraphRetrieval({ client, chunks: source, model: "BAAI/bge-m3" });

    const outcome = await adapter.search({
      query: "paracetamol",
      terms: ["paracetamol"],
      limit: 10,
      filter,
    });

    expect(outcome.candidates).toEqual([{ chunkId: "chunk-1", score: 1, rank: 1 }]);
    expect(outcome.buildId).toBe(BUILD_ID);
    expect(seen).not.toBeNull();
    expect(seen!.filter).toEqual(filter);
    expect(seen!.model).toBe("BAAI/bge-m3");
    expect(seen!.artifactIds).toEqual(["art1"]);
    expect(seen!.quotes).toEqual(["Doliprane est indiqué."]);
  });

  it("returns an empty list when no published graph evidence exists", async () => {
    const client = new FakeNeo4jClient([], []);
    const source: GraphChunkSource = {
      async loadChunks() {
        throw new Error("the bridge must not run without evidence");
      },
    };
    const adapter = createNeo4jGraphRetrieval({ client, chunks: source, model: "BAAI/bge-m3" });

    const outcome = await adapter.search({
      query: "paracetamol",
      terms: ["paracetamol"],
      limit: 10,
      filter: FILTER,
    });

    expect(outcome.candidates).toEqual([]);
    expect(outcome.buildId).toBeNull();
  });
});

describe("graph dossier anchors", () => {
  it("keeps the dossier ids a seed and its neighbour carry", async () => {
    const client = new FakeNeo4jClient(
      [
        entityRow("substance:PARACETAMOL", "PARACETAMOL", true, {
          medicineIds: ["MED001", "MED031"],
        }),
        entityRow("product:dolko", "DOLKO", false, { medicineIds: ["MED031"] }),
      ],
      [],
    );

    const graph = await readPublishedGraph(client, { terms: ["paracetamol"] });

    expect(graph.evidence).toEqual([]);
    expect(graph.anchors).toEqual([
      {
        entityId: "substance:PARACETAMOL",
        score: 1,
        medicineIds: ["MED001", "MED031"],
      },
      { entityId: "product:dolko", score: 0.5, medicineIds: ["MED031"] },
    ]);
  });

  it("maps dossier chunks to the strongest anchor and keeps SQL order for ties", () => {
    const chunks = [
      { chunkId: "c1", artifactId: "art1", content: "first", medicineIds: ["MED001"] },
      { chunkId: "c2", artifactId: "art1", content: "second", medicineIds: ["MED001"] },
      { chunkId: "c3", artifactId: "art2", content: "third", medicineIds: ["MED999"] },
    ];
    const ranked = bridgeGraphAnchors(
      [
        { entityId: "e1", score: 0.5, medicineIds: ["MED001"] },
        { entityId: "e2", score: 0.9, medicineIds: ["MED031"] },
      ],
      chunks,
      10,
    );

    expect(ranked).toEqual([
      { chunkId: "c1", score: 0.5, rank: 1 },
      { chunkId: "c2", score: 0.5, rank: 2 },
    ]);
  });

  it("merges evidence and anchor candidates without double counting", () => {
    const merged = mergeGraphCandidates(
      [
        [{ chunkId: "c1", score: 0.4, rank: 1 }],
        [
          { chunkId: "c1", score: 0.9, rank: 1 },
          { chunkId: "c2", score: 0.5, rank: 2 },
        ],
      ],
      10,
    );

    expect(merged).toEqual([
      { chunkId: "c1", score: 0.9, rank: 1 },
      { chunkId: "c2", score: 0.5, rank: 2 },
    ]);
  });

  it("serves a registry anchor even when the graph has no document evidence", async () => {
    const client = new FakeNeo4jClient(
      [
        entityRow("med:MED031", "paracetamol", true, {
          medicineIds: ["MED031"],
        }),
      ],
      [],
    );
    let seenMedicineIds: readonly string[] = [];
    let seenTerms: readonly string[] = [];
    const source: GraphChunkSource = {
      async loadChunks() {
        return [];
      },
      async loadChunksByMedicineIds(query) {
        seenMedicineIds = query.medicineIds;
        seenTerms = query.terms;
        return [
          {
            chunkId: "chunk-31",
            artifactId: "art31",
            content: "Paracétamol, voie orale.",
            medicineIds: ["MED031"],
          },
        ];
      },
    };
    const adapter = createNeo4jGraphRetrieval({ client, chunks: source, model: "BAAI/bge-m3" });

    const outcome = await adapter.search({
      query: "paracetamol",
      terms: ["paracetamol"],
      limit: 10,
      filter: FILTER,
    });

    expect(seenMedicineIds).toEqual(["MED031"]);
    expect(seenTerms).toEqual(["paracetamol"]);
    expect(outcome.candidates).toEqual([{ chunkId: "chunk-31", score: 1, rank: 1 }]);
    expect(outcome.buildId).toBe(BUILD_ID);
  });
});
