import type {
  InteractionLookupInput,
  InteractionPage,
  RankedCandidate,
  RegistryLookupInput,
  RegistryPage,
  RetrievalCandidate,
  RetrievalFilter,
} from "./contracts";

/**
 * Inward-facing retrieval ports. Adapters live in `packages/api`; domain code
 * never imports an HTTP client, a vector SDK, or a database driver.
 */

export interface EmbeddingPort {
  readonly model: string;
  readonly dimensions: number;
  embedQuery(text: string, signal?: AbortSignal): Promise<number[]>;
  embedDocuments(texts: readonly string[], signal?: AbortSignal): Promise<number[][]>;
}

export interface DenseSearchInput {
  readonly embedding: readonly number[];
  readonly model: string;
  readonly limit: number;
  readonly filter: RetrievalFilter;
}

export interface LexicalSearchInput {
  readonly terms: readonly string[];
  readonly model: string;
  readonly limit: number;
  readonly filter: RetrievalFilter;
}

export interface RetrievalIndexPort {
  denseSearch(input: DenseSearchInput): Promise<RankedCandidate[]>;
  lexicalSearch(input: LexicalSearchInput): Promise<RankedCandidate[]>;
  loadCandidates(chunkIds: readonly string[]): Promise<RetrievalCandidate[]>;
}

export interface GraphRetrievalInput {
  readonly query: string;
  /** Folded query terms, already bounded by service policy. */
  readonly terms: readonly string[];
  readonly limit: number;
  readonly filter: RetrievalFilter;
}

/**
 * One graph-arm result: the fused candidates plus the identity of the graph
 * they were read from.
 *
 * `buildId` is the published registry build the arm served. It is null only
 * when the adapter cannot name one (no published entity matched, or the graph
 * is unreachable); a successful read always carries it so the answer can show
 * which graph produced its evidence.
 */
export interface GraphRetrievalOutcome {
  readonly candidates: readonly RankedCandidate[];
  readonly buildId: string | null;
}

/**
 * Optional third retrieval arm over published graph evidence.
 *
 * The adapter owns both the Neo4j read and the exact-quote bridge back to
 * `retrieval_chunks`. It must return only chunk ids that exist in the hybrid
 * index and must apply `RetrievalFilter` before ranking. `candidates: []` is
 * the normal state while no published graph exists.
 */
export interface GraphRetrievalPort {
  search(input: GraphRetrievalInput): Promise<GraphRetrievalOutcome>;
}

export interface RerankInput {
  readonly query: string;
  readonly documents: readonly string[];
  readonly topN: number;
  readonly signal?: AbortSignal;
}

export interface RerankResult {
  /** Zero-based index into `RerankInput.documents`. */
  readonly index: number;
  readonly score: number;
}

export interface RerankPort {
  readonly model: string;
  rerank(input: RerankInput): Promise<RerankResult[]>;
}

/** One brand alias and the substance terms it stands for. */
export interface AliasMatch {
  /** Folded alias, space-joined; the key the lookup matched. */
  readonly aliasNorm: string;
  /** Display form, quoted back to the agent for disambiguation. */
  readonly aliasRaw: string;
  /** Folded substance labels. More than one means the brand is ambiguous. */
  readonly dciNorms: readonly string[];
  readonly dciLabels: readonly string[];
  readonly ambiguous: boolean;
}

/**
 * Brand lookup for query expansion.
 *
 * Optional: when it is absent or fails, retrieval runs on the original query.
 * Expansion raises recall but is not a correctness requirement, so its outage
 * must not take the corpus offline.
 */
export interface AliasPort {
  resolveAliases(keys: readonly string[]): Promise<readonly AliasMatch[]>;
}

/**
 * Deterministic lookup over the Algerian product register.
 *
 * Deliberately separate from `RetrievalIndexPort`: this answers a row question
 * (`is this brand registered, on which schedule, by whom`) and must not be
 * satisfied by a nearest-neighbour search over prose.
 */
export interface RegistryPort {
  lookupProducts(input: RegistryLookupPageInput): Promise<RegistryPage>;
  /**
   * Bounded slim name index for candidate generation.
   *
   * Returns only the fields name resolution needs (registration number,
   * brand / substance in display and folded form, dosage, form, status and
   * the ATC code when present), capped server-side. The caller resolves the
   * query over the full index with the staged deterministic resolver and
   * then loads full rows for the resolved registration numbers; the index
   * itself is never ranked by SQL similarity.
   */
  listNameIndex(input: RegistryNameIndexInput): Promise<RegistryNameIndexPage>;
}

/** A register lookup plus its page offset. The page size stays server-capped. */
export interface RegistryLookupPageInput extends RegistryLookupInput {
  readonly offset: number;
}

/** One slim register row for name-index candidate generation. */
export interface RegistryNameIndexEntry {
  readonly registrationNumber: string;
  readonly brand: string;
  /** Accent- and case-folded brand (`brand_norm`). */
  readonly brandNorm: string;
  readonly dci: string | null;
  /** Accent- and case-folded substance (`dci_norm`), when present. */
  readonly dciNorm: string | null;
  /** ATC code of the substance, when the register carries one. */
  readonly dciCode: string | null;
  readonly dosage: string | null;
  readonly form: string | null;
  /** `registered`, `withdrawn`, `non_renewed`, or `unknown`. */
  readonly registrationStatus: string;
}

export interface RegistryNameIndexInput {
  readonly includeWithdrawn: boolean;
  /** Server-bounded row cap; the adapter reads one extra row for `truncated`. */
  readonly limit: number;
}

export interface RegistryNameIndexPage {
  readonly entries: readonly RegistryNameIndexEntry[];
  /** Rows in the index before the cap, when the adapter can count them. */
  readonly total: number;
  /** True when the register held more index rows than the cap returned. */
  readonly truncated: boolean;
}

/**
 * Deterministic lookup over the ANSM Thesaurus of drug interactions.
 *
 * Like the register, this is a row question ("is this pair listed, at which
 * level"), not a similarity search. The adapter must expand a substance to its
 * Thesaurus classes before matching, or class-level interactions are missed.
 */
export interface InteractionPort {
  lookupInteractions(input: InteractionLookupInput): Promise<InteractionPage>;
}
