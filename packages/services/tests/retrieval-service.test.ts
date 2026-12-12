import { describe, expect, it } from "bun:test";
import { retrieval } from "@repo/services";

const {
  CONTEXT_TOKEN_CHARS_PER_TOKEN,
  DEFAULT_CONTEXT_TOKEN_BUDGET,
  authorityDescriptor,
  createRetrievalService,
  estimateChunkTokens,
  isRetrievalError,
  resolveContextTokenBudget,
} = retrieval;
type EmbeddingPort = retrieval.EmbeddingPort;
type RankedCandidate = retrieval.RankedCandidate;
type RerankPort = retrieval.RerankPort;
type RetrievalCandidate = retrieval.RetrievalCandidate;
type RetrievalIndexPort = retrieval.RetrievalIndexPort;

const PRINCIPAL = { actorId: "user_123" };

function candidate(
  chunkId: string,
  overrides: Partial<RetrievalCandidate> = {},
): RetrievalCandidate {
  return {
    chunkId,
    artifactId: `artifact_${chunkId}`,
    documentId: `doc_${chunkId}`,
    title: `Document ${chunkId}`,
    sectionCode: "dosage",
    sectionCodes: ["dosage"],
    sectionHeading: "Posologie",
    sectionPath: "Résumé > Posologie",
    content: `Content for ${chunkId}`,
    contextualizedContent: `Context for ${chunkId}`,
    sourceId: "ANPP_RCP",
    sourceName: "ANPP",
    authorityLevel: 1,
    authorityTier: "official_algerian_smpc",
    documentType: "rcp",
    language: "fr",
    medicineIds: ["MED031"],
    medicineNames: ["Paracetamol"],
    sourceUrls: [`https://example.test/${chunkId}`],
    injectionRisk: false,
    ...overrides,
  };
}

function ranked(...ids: string[]): RankedCandidate[] {
  return ids.map((chunkId, index) => ({ chunkId, score: 1 / (index + 1), rank: index + 1 }));
}

function embedding(overrides: Partial<EmbeddingPort> = {}): EmbeddingPort {
  return {
    model: "BAAI/bge-m3",
    dimensions: 1024,
    async embedQuery() {
      return [0.1, 0.2];
    },
    async embedDocuments(texts) {
      return texts.map(() => [0.1, 0.2]);
    },
    ...overrides,
  };
}

function index(
  candidates: readonly RetrievalCandidate[],
  overrides: Partial<RetrievalIndexPort> = {},
) {
  const byId = new Map(candidates.map((entry) => [entry.chunkId, entry]));
  return {
    denseSearch: async () => ranked(...candidates.map((entry) => entry.chunkId)),
    lexicalSearch: async () => ranked(...candidates.map((entry) => entry.chunkId)),
    loadCandidates: async (ids: readonly string[]) =>
      ids.map((id) => byId.get(id)).filter((entry): entry is RetrievalCandidate => Boolean(entry)),
    ...overrides,
  } satisfies RetrievalIndexPort;
}

describe("retrieval service", () => {
  it("requires an authenticated principal", async () => {
    const service = createRetrievalService({
      index: index([]),
      embedding: embedding(),
    });
    await expect(service.search({ actorId: "  " }, { query: "paracetamol" })).rejects.toMatchObject(
      {
        code: "RETRIEVAL_UNAUTHENTICATED",
      },
    );
  });

  it("rejects a query that is too short or too long", async () => {
    const service = createRetrievalService({ index: index([]), embedding: embedding() });
    await expect(service.search(PRINCIPAL, { query: " a " })).rejects.toMatchObject({
      code: "RETRIEVAL_INVALID_REQUEST",
    });
    await expect(service.search(PRINCIPAL, { query: "x".repeat(513) })).rejects.toMatchObject({
      code: "RETRIEVAL_INVALID_REQUEST",
    });
  });

  it("runs both arms, fuses them, and reranks the fused candidates", async () => {
    const candidates = [candidate("a"), candidate("b"), candidate("c")];
    const seen: number[] = [];
    const reranker: RerankPort = {
      model: "BAAI/bge-reranker-v2-m3",
      async rerank(input) {
        seen.push(input.documents.length);
        return [
          { index: 2, score: 0.9 },
          { index: 0, score: 0.5 },
        ];
      },
    };
    const service = createRetrievalService({
      index: index(candidates),
      embedding: embedding(),
      reranker,
      now: () => 0,
    });

    const result = await service.search(PRINCIPAL, { query: "paracetamol dose", limit: 2 });

    expect(seen).toEqual([3]);
    expect(result.chunks.map((chunk) => chunk.chunkId)).toEqual(["c", "a"]);
    expect(result.chunks[0]?.citation).toEqual({
      chunkId: "c",
      label: "ANPP · rcp · Posologie (autorité 1/4)",
    });
    expect(result.chunks[0]?.scores.rerank).toBe(0.9);
    expect(result.chunks[0]?.scores.denseRank).toBe(3);
    expect(result.chunks[0]?.scores.lexicalRank).toBe(3);
    expect(result.diagnostics.rerank).toBe("applied");
    expect(result.diagnostics.returnedChunks).toBe(2);
  });

  it("reports reranking as not applied when the pool has a single candidate", async () => {
    let called = false;
    const service = createRetrievalService({
      index: index([candidate("only")]),
      embedding: embedding(),
      reranker: {
        model: "BAAI/bge-reranker-v2-m3",
        async rerank() {
          called = true;
          return [];
        },
      },
    });
    const result = await service.search(PRINCIPAL, { query: "paracetamol" });
    expect(called).toBe(false);
    expect(result.diagnostics.rerank).toBe("disabled");
  });

  it("attaches authority metadata and reports cross-source overlaps", async () => {
    const candidates = [
      candidate("anpp", {
        sourceId: "ANPP_RCP",
        sourceName: "ANPP",
        authorityLevel: 1,
        authorityTier: "official_algerian_smpc",
      }),
      candidate("bdpm", {
        sourceId: "BDPM_FR",
        sourceName: "BDPM",
        authorityLevel: 3,
        authorityTier: "foreign_institutional",
      }),
    ];
    const service = createRetrievalService({ index: index(candidates), embedding: embedding() });
    const result = await service.search(PRINCIPAL, { query: "paracetamol dose", limit: 2 });

    expect(result.chunks[0]?.authority).toEqual({
      ...authorityDescriptor(1),
      tier: "official_algerian_smpc",
    });
    expect(result.chunks[1]?.authority.official).toBe(false);
    expect(result.authorityOverlaps).toHaveLength(1);
    expect(result.authorityOverlaps[0]?.preferredChunkId).toBe("anpp");
    expect(result.authorityPolicy).toContain("lower wins");
  });

  it("keeps the authority rank when the citation label is truncated", async () => {
    const longHeading = "Posologie ".repeat(40).trim();
    const candidates = [candidate("long", { sectionHeading: longHeading })];
    const service = createRetrievalService({ index: index(candidates), embedding: embedding() });
    const result = await service.search(PRINCIPAL, { query: "paracetamol" });

    const label = result.chunks[0]?.citation.label ?? "";
    expect(label.length).toBeLessThanOrEqual(180);
    expect(label.endsWith("(autorité 1/4)")).toBe(true);
    expect(label).toContain("...");
  });

  it("keeps the authority rank when the source prefix alone fills the citation", async () => {
    const candidates = [
      candidate("long-source", {
        sourceName: "S".repeat(200),
        sectionHeading: "Posologie",
      }),
    ];
    const service = createRetrievalService({ index: index(candidates), embedding: embedding() });
    const result = await service.search(PRINCIPAL, { query: "paracetamol" });

    const label = result.chunks[0]?.citation.label ?? "";
    expect(label.length).toBeLessThanOrEqual(180);
    expect(label.endsWith("(autorité 1/4)")).toBe(true);
  });

  it("drops chunks flagged as instruction injection", async () => {
    const candidates = [candidate("clean"), candidate("poisoned", { injectionRisk: true })];
    const service = createRetrievalService({ index: index(candidates), embedding: embedding() });
    const result = await service.search(PRINCIPAL, { query: "paracetamol" });
    expect(result.chunks.map((chunk) => chunk.chunkId)).toEqual(["clean"]);
    expect(result.diagnostics.droppedForInjection).toBe(1);
  });

  it("caps how many chunks one document may contribute", async () => {
    const candidates = Array.from({ length: 5 }, (_, position) =>
      candidate(`chunk_${position}`, { artifactId: "artifact_shared" }),
    );
    const service = createRetrievalService({ index: index(candidates), embedding: embedding() });
    const result = await service.search(PRINCIPAL, { query: "paracetamol", limit: 12 });
    expect(result.chunks).toHaveLength(3);
    expect(new Set(result.chunks.map((chunk) => chunk.artifactId))).toEqual(
      new Set(["artifact_shared"]),
    );
  });

  it("keeps one medicine's chunks even when they span many parts", async () => {
    const candidates = Array.from({ length: 6 }, (_, position) =>
      candidate(`chunk_${position}`, {
        artifactId: `artifact_${position}`,
        medicineIds: ["MED031"],
        content: `Distinct passage number ${position} about paracetamol posology.`,
      }),
    );
    const service = createRetrievalService({ index: index(candidates), embedding: embedding() });
    const result = await service.search(PRINCIPAL, { query: "paracetamol", limit: 12 });
    // A single-medicine question must not be diluted with other dossiers; the
    // per-artifact cap already prevents one document part from dominating.
    expect(result.chunks).toHaveLength(6);
    expect(result.diagnostics.diversityDropped).toBe(0);
  });

  it("drops an exact duplicate before spending reranker slots on it", async () => {
    const shared =
      "Traitement symptomatique des douleurs d'intensité légère à modérée chez l'adulte.";
    const candidates = [
      candidate("original", { artifactId: "artifact_a", content: shared }),
      candidate("mirror", { artifactId: "artifact_b", content: shared }),
      candidate("other", {
        artifactId: "artifact_c",
        content: "Insuffisance hépatocellulaire sévère. Ne pas dépasser 3 g par jour.",
      }),
    ];
    const seen: number[] = [];
    const service = createRetrievalService({
      index: index(candidates),
      embedding: embedding(),
      reranker: {
        model: "BAAI/bge-reranker-v2-m3",
        async rerank(input) {
          seen.push(input.documents.length);
          return input.documents.map((_, index) => ({ index, score: 1 - index / 10 }));
        },
      },
    });
    const result = await service.search(PRINCIPAL, { query: "paracetamol", limit: 12 });
    expect(seen).toEqual([2]);
    expect(result.diagnostics.deduplicatedCandidates).toBe(1);
    expect(result.chunks.map((chunk) => chunk.chunkId)).toEqual(["original", "other"]);
  });

  it("does not collapse identical boilerplate across different medicines", async () => {
    const shared = "Ne pas dépasser la dose prescrite sans avis médical.";
    const candidates = [
      candidate("med_a", {
        artifactId: "artifact_a",
        medicineIds: ["MED031"],
        content: shared,
      }),
      candidate("med_b", {
        artifactId: "artifact_b",
        medicineIds: ["MED032"],
        content: shared,
      }),
    ];
    const service = createRetrievalService({ index: index(candidates), embedding: embedding() });
    const result = await service.search(PRINCIPAL, { query: "dose", limit: 12 });
    expect(result.diagnostics.deduplicatedCandidates).toBe(0);
    expect(result.chunks).toHaveLength(2);
  });

  it("keeps two near-duplicate passages that differ clinically", async () => {
    const candidates = [
      candidate("adult", {
        artifactId: "artifact_a",
        content: "Chez l'adulte, la dose maximale est de 3 g par jour en trois prises réparties.",
      }),
      candidate("child", {
        artifactId: "artifact_b",
        content:
          "Chez l'enfant, la dose maximale est de 60 mg par kilogramme par jour en quatre prises.",
      }),
    ];
    const service = createRetrievalService({ index: index(candidates), embedding: embedding() });
    const result = await service.search(PRINCIPAL, { query: "paracetamol", limit: 12 });
    expect(result.diagnostics.deduplicatedCandidates).toBe(0);
    expect(result.chunks).toHaveLength(2);
  });

  it("runs an Arabic question through a second, translated query variant", async () => {
    const embedded: string[] = [];
    const lexicalTerms: string[][] = [];
    const candidates = [
      candidate("dose", {
        artifactId: "artifact_dose",
        content: "La dose maximale quotidienne du paracétamol est de 3 g chez l'adulte.",
      }),
    ];
    const service = createRetrievalService({
      index: index(candidates, {
        lexicalSearch: async (input) => {
          lexicalTerms.push([...input.terms]);
          return ranked("dose");
        },
      }),
      embedding: embedding({
        async embedQuery(text) {
          embedded.push(text);
          return [0.1, 0.2];
        },
      }),
    });
    const result = await service.search(PRINCIPAL, {
      query: "ما هي الجرعة اليومية القصوى للباراسيتامول؟",
    });
    expect(embedded).toHaveLength(2);
    expect(result.diagnostics.queryVariants).toBe(2);
    expect(lexicalTerms[1]).toContain("paracetamol");
    expect(result.chunks.map((chunk) => chunk.chunkId)).toEqual(["dose"]);
  });

  it("accepts explicit translation variants and reranks with the translated query", async () => {
    const embedded: string[] = [];
    const rerankQueries: string[] = [];
    const candidates = [candidate("dose"), candidate("max")];
    const service = createRetrievalService({
      index: index(candidates),
      embedding: embedding({
        async embedQuery(text) {
          embedded.push(text);
          return [0.1, 0.2];
        },
      }),
      reranker: {
        model: "BAAI/bge-reranker-v2-m3",
        async rerank(input) {
          rerankQueries.push(input.query);
          return input.documents.map((_, index) => ({ index, score: 1 - index / 10 }));
        },
      },
    });
    const result = await service.search(
      PRINCIPAL,
      {
        query: "ما هي الجرعة اليومية القصوى للباراسيتامول؟",
        includeCandidateIds: true,
      },
      {
        queryVariants: [
          { id: "fr", query: "Quelle est la dose quotidienne maximale de paracétamol ?" },
          { id: "en", query: "What is the maximum daily dose of paracetamol?" },
        ],
        rerankQuery: "dose quotidienne maximale paracétamol",
      },
    );
    expect(embedded).toEqual([
      "Quelle est la dose quotidienne maximale de paracétamol ?",
      "What is the maximum daily dose of paracetamol?",
    ]);
    expect(result.diagnostics.queryVariants).toBe(2);
    expect(result.candidateArms?.map((arm) => arm.variant)).toEqual(["fr", "fr", "en", "en"]);
    expect(rerankQueries).toEqual(["dose quotidienne maximale paracétamol"]);
  });

  it("does not run a second variant for a Latin question", async () => {
    const service = createRetrievalService({
      index: index([candidate("a")]),
      embedding: embedding(),
    });
    const result = await service.search(PRINCIPAL, { query: "paracetamol" });
    expect(result.diagnostics.queryVariants).toBe(1);
  });

  it("falls back to fusion order when the reranker fails", async () => {
    const warnings: string[] = [];
    const service = createRetrievalService({
      index: index([candidate("a"), candidate("b")]),
      embedding: embedding(),
      reranker: {
        model: "BAAI/bge-reranker-v2-m3",
        async rerank() {
          throw new Error("reranker offline");
        },
      },
      warn: (message) => warnings.push(message),
    });
    const result = await service.search(PRINCIPAL, { query: "paracetamol" });
    expect(result.chunks.map((chunk) => chunk.chunkId)).toEqual(["a", "b"]);
    expect(result.diagnostics.rerank).toBe("failed");
    expect(warnings).toHaveLength(1);
  });

  it("fails closed when reranking is required", async () => {
    const service = createRetrievalService({
      index: index([candidate("a"), candidate("b")]),
      embedding: embedding(),
      requireRerank: true,
      reranker: {
        model: "BAAI/bge-reranker-v2-m3",
        async rerank() {
          throw new Error("reranker offline");
        },
      },
    });
    try {
      await service.search(PRINCIPAL, { query: "paracetamol" });
      throw new Error("expected retrieval to fail");
    } catch (error) {
      expect(isRetrievalError(error)).toBe(true);
      expect((error as { code: string }).code).toBe("RETRIEVAL_RERANK_FAILED");
    }
  });

  it("reports an embedding outage as a typed failure", async () => {
    const service = createRetrievalService({
      index: index([candidate("a")]),
      embedding: embedding({
        async embedQuery() {
          throw new Error("connection refused");
        },
      }),
    });
    await expect(service.search(PRINCIPAL, { query: "paracetamol" })).rejects.toMatchObject({
      code: "RETRIEVAL_EMBEDDING_FAILED",
    });
  });

  it("moves register rows behind clinical passages for a section-intent query", async () => {
    const candidates = [
      candidate("register", {
        sectionCode: "nomenclature_registered",
        sectionCodes: ["nomenclature_registered"],
      }),
      candidate("clinical", {
        sectionCode: "contraindications",
        sectionCodes: ["contraindications"],
      }),
    ];
    const service = createRetrievalService({ index: index(candidates), embedding: embedding() });
    const result = await service.search(PRINCIPAL, {
      query: "AUGMENTIN contre-indications",
      limit: 2,
    });

    expect(result.chunks.map((chunk) => chunk.chunkId)).toEqual(["clinical", "register"]);
    expect(result.diagnostics.sectionIntent).toBe("contraindications");
    expect(result.diagnostics.sectionIntentDemoted).toBe(1);
  });

  it("leaves register rows in place when the query is about the register", async () => {
    const candidates = [
      candidate("register", {
        sectionCode: "nomenclature_registered",
        sectionCodes: ["nomenclature_registered"],
      }),
      candidate("clinical", {
        sectionCode: "dosage",
        sectionCodes: ["dosage"],
      }),
    ];
    const service = createRetrievalService({ index: index(candidates), embedding: embedding() });
    const result = await service.search(PRINCIPAL, {
      query: "La fiche Pharm'Net peut-elle remplacer un RCP pour la posologie ?",
      limit: 2,
    });

    expect(result.chunks.map((chunk) => chunk.chunkId)).toEqual(["register", "clinical"]);
    expect(result.diagnostics.sectionIntent).toBeNull();
    expect(result.diagnostics.sectionIntentDemoted).toBe(0);
  });

  it("returns an empty result when neither arm finds a candidate", async () => {
    const service = createRetrievalService({
      index: index([], {
        denseSearch: async () => [],
        lexicalSearch: async () => [],
      }),
      embedding: embedding(),
    });
    const result = await service.search(PRINCIPAL, { query: "unindexed" });
    expect(result.chunks).toEqual([]);
    expect(result.diagnostics.fusedCandidates).toBe(0);
    expect(result.diagnostics.estimatedContextTokens).toBe(0);
    expect(result.diagnostics.contextTokenBudget).toBe(DEFAULT_CONTEXT_TOKEN_BUDGET);
  });

  it("keeps the benchmark chunk limit at 12 while bounding composed tokens separately", () => {
    expect(retrieval.RETRIEVAL_LIMITS.maxLimit).toBe(12);
    expect(DEFAULT_CONTEXT_TOKEN_BUDGET).toBe(4000);
    expect(retrieval.RETRIEVAL_LIMITS.contextTokenBudget).toBe(4000);
    expect(estimateChunkTokens("x".repeat(240))).toBe(100);
    expect(estimateChunkTokens("")).toBe(0);
    expect(resolveContextTokenBudget(undefined)).toBe(4000);
    expect(resolveContextTokenBudget(null)).toBeNull();
    expect(resolveContextTokenBudget(250.9)).toBe(250);
    expect(CONTEXT_TOKEN_CHARS_PER_TOKEN).toBe(2.4);
  });

  it("enforces the token budget after ordering and reports drops in diagnostics", async () => {
    // Each chunk estimates to 100 tokens (240 chars / 2.4).
    const candidates = [
      candidate("a", { content: "a".repeat(240) }),
      candidate("b", { content: "b".repeat(240) }),
      candidate("c", { content: "c".repeat(240) }),
    ];
    const service = createRetrievalService({
      index: index(candidates),
      embedding: embedding(),
      contextTokenBudget: 250,
    });
    const result = await service.search(PRINCIPAL, { query: "paracetamol", limit: 12 });
    expect(result.chunks.map((chunk) => chunk.chunkId)).toEqual(["a", "b"]);
    expect(result.diagnostics.estimatedContextTokens).toBe(200);
    expect(result.diagnostics.contextTokenBudget).toBe(250);
    expect(result.diagnostics.droppedForTokenBudget).toBe(1);
    expect(result.chunks[0]?.scores.estimatedTokens).toBe(100);
  });

  it("always keeps the top-1 chunk even when it alone exceeds the token budget", async () => {
    const candidates = [
      candidate("big", { content: "x".repeat(2400) }),
      candidate("small", { content: "y".repeat(24) }),
    ];
    const service = createRetrievalService({
      index: index(candidates),
      embedding: embedding(),
      contextTokenBudget: 10,
    });
    const result = await service.search(PRINCIPAL, { query: "paracetamol", limit: 12 });
    expect(result.chunks.map((chunk) => chunk.chunkId)).toEqual(["big"]);
    expect(result.diagnostics.estimatedContextTokens).toBe(1000);
    expect(result.diagnostics.droppedForTokenBudget).toBe(1);
  });

  it("passes over an over-budget chunk so a smaller later chunk can still fit", async () => {
    const candidates = [
      candidate("a", { content: "a".repeat(240) }),
      candidate("huge", { content: "h".repeat(2400) }),
      candidate("c", { content: "c".repeat(240) }),
    ];
    const service = createRetrievalService({
      index: index(candidates),
      embedding: embedding(),
      contextTokenBudget: 250,
    });
    const result = await service.search(PRINCIPAL, { query: "paracetamol", limit: 12 });
    expect(result.chunks.map((chunk) => chunk.chunkId)).toEqual(["a", "c"]);
    expect(result.diagnostics.droppedForTokenBudget).toBe(1);
    expect(result.diagnostics.estimatedContextTokens).toBe(200);
  });

  it("disables the token cap when the budget is null (offline evaluation mode)", async () => {
    // Distinct texts avoid dedupe collapsing the identical-length fixtures.
    const candidates = Array.from({ length: 4 }, (_, position) =>
      candidate(`chunk_${position}`, { content: String(position + 1).repeat(2400) }),
    );
    const service = createRetrievalService({
      index: index(candidates),
      embedding: embedding(),
      contextTokenBudget: null,
    });
    const result = await service.search(PRINCIPAL, { query: "paracetamol", limit: 12 });
    expect(result.chunks).toHaveLength(4);
    expect(result.diagnostics.contextTokenBudget).toBeNull();
    expect(result.diagnostics.droppedForTokenBudget).toBe(0);
    expect(result.diagnostics.estimatedContextTokens).toBe(4000);
  });

  it("fails closed at construction when reranking is required but missing", () => {
    let caught: unknown;
    try {
      createRetrievalService({
        index: index([candidate("a")]),
        embedding: embedding(),
        requireRerank: true,
      });
    } catch (error) {
      caught = error;
    }
    expect(isRetrievalError(caught)).toBe(true);
    expect((caught as { code: string }).code).toBe("RETRIEVAL_NOT_CONFIGURED");
    expect((caught as Error).message).toContain("requireRerank=true");
  });

  it("keeps fusion order with rerank disabled when reranking is not required", async () => {
    const service = createRetrievalService({
      index: index([candidate("a"), candidate("b")]),
      embedding: embedding(),
      requireRerank: false,
    });
    const result = await service.search(PRINCIPAL, { query: "paracetamol" });
    expect(result.chunks.map((chunk) => chunk.chunkId)).toEqual(["a", "b"]);
    expect(result.diagnostics.rerank).toBe("disabled");
    expect(result.diagnostics.rerankerModel).toBeNull();
  });

  it("computes authority overlaps over the reranked pool, not only selected chunks", async () => {
    const candidates = [
      candidate("anpp", {
        sourceId: "ANPP_RCP",
        sourceName: "ANPP",
        authorityLevel: 1,
        authorityTier: "official_algerian_smpc",
      }),
      candidate("bdpm", {
        sourceId: "BDPM_FR",
        sourceName: "BDPM",
        authorityLevel: 3,
        authorityTier: "foreign_institutional",
      }),
    ];
    const service = createRetrievalService({ index: index(candidates), embedding: embedding() });
    // limit=1 truncates bdpm out of the selection, but the pool overlap remains.
    const result = await service.search(PRINCIPAL, { query: "paracetamol dose", limit: 1 });
    expect(result.chunks.map((chunk) => chunk.chunkId)).toEqual(["anpp"]);
    expect(result.authorityOverlaps).toHaveLength(1);
    expect(result.authorityOverlaps[0]?.preferredChunkId).toBe("anpp");
    expect(result.diagnostics.authorityOverlapTotal).toBe(1);
    expect(result.diagnostics.authorityOverlapTruncated).toBe(false);
    expect(result.diagnostics.authorityOverlapPoolSize).toBe(2);
  });
});
