/**
 * Retrieval contracts.
 *
 * These types are deliberately transport-neutral: the oRPC layer, the Eve
 * tool, and the offline indexer all pass the same shapes. A retrieval
 * principal is resolved server-side; a caller may narrow the corpus, but it
 * may never widen what the principal is allowed to read.
 */

import type { AuthorityOverlap } from "./authority";

export interface RetrievalPrincipal {
  /** Authenticated actor id. Never taken from a request body. */
  readonly actorId: string;
}

/**
 * Today the corpus is global public regulatory text, so every authenticated
 * principal reads the same chunks and there is nothing to scope. That is an
 * assumption, not a guarantee: `RetrievalRequest` filters are semantic and
 * must never be treated as authorization. Before any tenant-owned or patient
 * document is indexed, the principal needs its org/team scope and every arm
 * (dense, lexical, graph, and candidate loading) needs a principal-derived
 * predicate applied inside the query.
 */

export interface RetrievalRequest {
  readonly query: string;
  readonly limit?: number;
  /** Semantic filters, not authorization filters. */
  readonly medicineIds?: readonly string[];
  readonly sectionCodes?: readonly string[];
  readonly languages?: readonly string[];
  readonly sourceIds?: readonly string[];
  /**
   * Offline evaluation only: include the fused candidate ids before the result
   * limit is applied. Never set this from a request path that reaches a model.
   */
  readonly includeCandidateIds?: boolean;
}

export interface RetrievalFilter {
  readonly medicineIds: readonly string[];
  readonly sectionCodes: readonly string[];
  readonly languages: readonly string[];
  readonly sourceIds: readonly string[];
}

export interface RankedCandidate {
  readonly chunkId: string;
  readonly score: number;
  /** One-based rank inside the arm that produced it. */
  readonly rank: number;
}

export interface RetrievalCandidate {
  readonly chunkId: string;
  /**
   * Stable content-addressed identity. Optional so adapters and fixtures that
   * predate it still type-check; the Postgres adapter always supplies it.
   */
  readonly chunkUid?: string;
  readonly documentUid?: string;
  /** Hash of the contextualized text; decides re-embedding. */
  readonly contentHash?: string;
  readonly artifactId: string;
  readonly documentId: string;
  readonly title: string;
  readonly sectionCode: string;
  /** Every section the chunk covers; packed chunks cover more than one. */
  readonly sectionCodes: readonly string[];
  readonly sectionHeading: string;
  readonly sectionPath: string;
  /** `heading` when the code came from a real heading, `fallback` otherwise. */
  readonly sectionSource?: "heading" | "fallback";
  readonly sectionConfidence?: number;
  readonly sectionMixed?: boolean;
  readonly content: string;
  readonly contextualizedContent: string;
  readonly sourceId: string;
  readonly sourceName: string;
  /** Source authority rank; lower wins. Assigned by the source registry. */
  readonly authorityLevel: number;
  readonly authorityTier: string | null;
  readonly documentType: string;
  readonly language: string;
  readonly medicineIds: readonly string[];
  readonly medicineNames: readonly string[];
  readonly sourceUrls: readonly string[];
  /** True when ingest detected instruction-like text in the chunk. */
  readonly injectionRisk: boolean;
  /**
   * When the regulator published or last revised the source document, as a
   * `YYYY-MM-DD` string, or null when the source did not state one.
   *
   * This is the currency of the clinical claim. It is never substituted with an
   * ingestion timestamp: a 2013 label extracted in 2026 is old evidence, and
   * reporting the extraction date in its place would say the opposite.
   */
  readonly publicationDate: string | null;
  /** When the application fetched the source document. */
  readonly collectedAt: string | null;
  /** When the application parsed and normalised the document. */
  readonly extractedAt: string | null;
  /** When the chunk entered the vector index. */
  readonly indexedAt: string | null;
  /** `EXTRACTED`, `PARTIAL`, or null when the source recorded no status. */
  readonly extractionStatus: string | null;
  /** True when the extraction pipeline flagged the document for review. */
  readonly reviewRequired: boolean;
}

export interface RetrievalScores {
  readonly dense?: number;
  readonly denseRank?: number;
  readonly lexical?: number;
  readonly lexicalRank?: number;
  /** Graph evidence score, present only when the optional graph arm ran. */
  readonly graph?: number;
  readonly graphRank?: number;
  readonly rrf: number;
  readonly rerank?: number;
  /** Conservative chars/2.4 token estimate for this chunk (provenance). */
  readonly estimatedTokens?: number;
}

export interface RetrievalCitation {
  /** Stable chunk id; the only citation identifier the model may use. */
  readonly chunkId: string;
  readonly label: string;
}

/** Authority metadata attached to every returned passage. */
export interface RetrievedAuthority {
  readonly level: number;
  readonly tier: string | null;
  readonly label: string;
  readonly official: boolean;
  readonly description: string;
}

export interface RetrievedChunk extends RetrievalCandidate {
  readonly authority: RetrievedAuthority;
  readonly scores: RetrievalScores;
  readonly citation: RetrievalCitation;
}

export type RerankStatus = "applied" | "disabled" | "failed";

/**
 * State of the optional graph arm.
 *
 * `applied` means the arm ran, even if it found nothing. `failed` means the
 * arm was enabled but its Neo4j or bridge query failed, and the hybrid result
 * was returned without it. A failed graph arm never fails retrieval.
 */
export type GraphRetrievalStatus = "applied" | "disabled" | "failed";

export interface RetrievalDiagnostics {
  readonly embeddingModel: string;
  readonly rerankerModel: string | null;
  readonly denseCandidates: number;
  readonly lexicalCandidates: number;
  /** Candidates the graph arm contributed before fusion, after deduplication. */
  readonly graphCandidates: number;
  readonly fusedCandidates: number;
  readonly rerankedCandidates: number;
  readonly returnedChunks: number;
  readonly droppedForInjection: number;
  /** Candidates removed as exact duplicates before reranking. */
  readonly deduplicatedCandidates: number;
  /** Candidates removed by the per-artifact cap. */
  readonly diversityDropped: number;
  readonly rerank: RerankStatus;
  readonly graph: GraphRetrievalStatus;
  /**
   * Build id of the published graph the arm read, or null when the arm was
   * disabled, failed, or matched no published entity. It is the same id the
   * `retrieval:graph:apply` run recorded on every node it wrote.
   */
  readonly graphBuildId: string | null;
  readonly elapsedMs: number;
  /** Number of query variants that ran through both hybrid arms. */
  readonly queryVariants: number;
  /** Terms the alias layer appended to the lexical query, if any. */
  readonly expandedTerms: readonly string[];
  /** Brands that matched more than one substance and were therefore not expanded. */
  readonly ambiguousAliases: readonly string[];
  /**
   * Clinical section the query explicitly named, when one was detected. Null
   * when the query names no section or names a register scope.
   */
  readonly sectionIntent?: string | null;
  /** Register rows moved behind clinical passages by the section-intent policy. */
  readonly sectionIntentDemoted?: number;
  /** Fusion strategy that produced the candidate list. */
  readonly fusionStrategy?: "rrf" | "union" | "reserved-graph";
  /** Distinct candidates handed to the reranker. */
  readonly rerankPool?: number;
  /** Per-stage wall-clock timings, in milliseconds. */
  readonly timings?: RetrievalTimings;
  /**
   * Sum of the conservative per-chunk token estimates (`chars / 2.4`) for the
   * chunks actually returned. Optional so older diagnostics producers stay
   * valid; the service always sets it.
   */
  readonly estimatedContextTokens?: number;
  /** Token budget applied to final selection, or null when disabled. */
  readonly contextTokenBudget?: number | null;
  /** Candidates passed over because they would have exceeded the token budget. */
  readonly droppedForTokenBudget?: number;
  /**
   * Authority-overlap report over the reranked pool (before limit / diversity /
   * token-budget truncation): groups that existed before the report limit.
   */
  readonly authorityOverlapTotal?: number;
  /** True when the overlap report limit cut the returned groups. */
  readonly authorityOverlapTruncated?: boolean;
  /** Resolved overlap-report limit; null means unbounded. */
  readonly authorityOverlapLimit?: number | null;
  /** Eligible (non-injection) reranked-pool chunks fed to the overlap report. */
  readonly authorityOverlapPoolSize?: number;
}

/**
 * Stage timings. `embeddingMs` is the wall time of the query-embedding call;
 * the arm timings are summed over query variants and run in parallel with each
 * other and with the graph, so they do not add up to `elapsedMs`.
 */
export interface RetrievalTimings {
  readonly embeddingMs: number;
  readonly denseMs: number;
  readonly lexicalMs: number;
  readonly graphMs: number;
  readonly loadMs: number;
  readonly fusionMs: number;
  readonly rerankMs: number;
}

/** One arm list as it entered fusion. Evaluation-only diagnostic. */
export interface RetrievalArmTrace {
  readonly arm: "dense" | "lexical" | "graph";
  /** Query variant that produced the list (`original`, `expanded`, ...). */
  readonly variant: string;
  readonly candidates: readonly RankedCandidate[];
}

/** A reranked candidate and its cross-encoder score. Evaluation-only diagnostic. */
export interface RetrievalCandidateTrace {
  readonly chunkId: string;
  readonly rerank?: number;
}

/** How a registry query should be matched. */
export type RegistryQueryKind = "auto" | "brand" | "substance" | "registration";

/**
 * One row of the Algerian product register.
 *
 * These are register facts. `registrationStatus` and `withdrawalReason` are the
 * reason this table exists: a brand that is no longer registered must not be
 * presented as available, and a vector index cannot answer that reliably.
 */
export interface RegistryProduct {
  readonly registrationNumber: string;
  readonly brand: string;
  readonly dci: string | null;
  readonly dciCode: string | null;
  readonly form: string | null;
  readonly dosage: string | null;
  readonly pack: string | null;
  /** `LISTE I`, `LISTE II`, `STUPEFIANT`, or null. */
  readonly schedule: string | null;
  readonly holder: string | null;
  readonly holderCountry: string | null;
  /** `GE` (generic), `RE` (reference), `BIO`, or null. */
  readonly productType: string | null;
  /** `registered`, `withdrawn`, `non_renewed`, or `unknown`. */
  readonly registrationStatus: string;
  readonly withdrawalDate: string | null;
  readonly withdrawalReason: string | null;
  readonly shelfLife: string | null;
  readonly isCombination: boolean;
  readonly inScope: boolean;
  readonly medicineIds: readonly string[];
}

export interface RegistryLookupInput {
  readonly query: string;
  readonly kind: RegistryQueryKind;
  readonly limit: number;
  readonly includeWithdrawn: boolean;
  /** True when the query looks like a registration number rather than a name. */
  readonly registrationShaped: boolean;
}

export interface RegistryPage {
  readonly products: readonly RegistryProduct[];
  /** Rows matching the query, before the page limit. */
  readonly total: number;
  /** True when the register held more rows than the caller asked for. */
  readonly truncated: boolean;
}

/** ANSM's four constraint levels, most severe first. */
export type InteractionSeverity =
  | "contre_indication"
  | "association_deconseillee"
  | "precaution_emploi"
  | "a_prendre_en_compte";

/**
 * One row of the ANSM Thesaurus of drug interactions.
 *
 * `severity` is the most severe level the pair carries and `severityLabels`
 * keeps every ANSM label, so a multi-level entry is never flattened into a
 * weaker warning. The Thesaurus is a foreign institutional reference: it
 * supplements the Algerian SmPC and never replaces it.
 */
export interface InteractionEntry {
  readonly pairKey: string;
  readonly a: string;
  readonly b: string;
  readonly severity: string;
  readonly severityRank: number;
  readonly severityLabels: readonly string[];
  readonly riskText: string | null;
  /**
   * Source PDF page(s) of the passage, as the offline Thesaurus parser
   * recorded them. Empty when no page could be attributed.
   */
  readonly sourcePages: readonly number[];
  readonly sourceId: string;
  readonly sourceUrl: string;
  readonly edition: string;
  readonly medicineIds: readonly string[];
}

export interface InteractionLookupInput {
  readonly aNorm: string;
  /** Null lists every interaction involving `aNorm`. */
  readonly bNorm: string | null;
  readonly limit: number;
}

export interface InteractionPage {
  readonly entries: readonly InteractionEntry[];
  /** Rows matching the lookup, before the page limit. */
  readonly total: number;
  readonly truncated: boolean;
}

export interface RetrievalResult {
  readonly chunks: readonly RetrievedChunk[];
  /**
   * Passages covering the same medicine and section from sources of different
   * authority. The model follows `preferredChunkId` when they disagree.
   */
  readonly authorityOverlaps: readonly AuthorityOverlap[];
  /** Prompt-ready precedence rule, so the model never has to infer it. */
  readonly authorityPolicy: string;
  readonly diagnostics: RetrievalDiagnostics;
  /** Present only when `includeCandidateIds` was requested, for offline evaluation. */
  readonly candidateChunkIds?: readonly string[];
  /**
   * Evaluation-only: the arm lists exactly as they entered fusion. Recorded by
   * the benchmark worker so a fusion policy can be replayed offline without
   * re-running the index. Never returned to a model.
   */
  readonly candidateArms?: readonly RetrievalArmTrace[];
  /** Evaluation-only: every reranked candidate in rerank order, with its score. */
  readonly candidateOrder?: readonly RetrievalCandidateTrace[];
}
