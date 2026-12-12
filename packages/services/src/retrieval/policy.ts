import type { RetrievalFilter, RetrievalRequest } from "./contracts";
import { RetrievalError } from "./errors";

/**
 * Retrieval budgets and fusion constants.
 *
 * The candidate depth follows the measured reranking evidence: 30 to 50 fused
 * candidates in, a handful out. Raising these numbers increases latency on
 * every call, so they are service policy rather than tool input.
 *
 * The rerank window covers the whole fusion window on purpose. A chunk that
 * only one arm found sits low in the fused order by construction, so a window
 * narrower than the fusion list silently discards exactly the identifier and
 * paraphrase hits the two arms exist to catch. Measured: an English question
 * put the correct French chunk at fused position 33 of 50; the reranker scored
 * it 0.99, but a 30-candidate window never showed it to the reranker.
 */
/**
 * Default token budget for the composed context returned to a model.
 *
 * Anthropic's contextual-retrieval guidance keeps the passages actually sent
 * to the model small and ranked (rerank a wide pool, pass a handful on), and
 * RAG context-window guidance commonly allocates roughly 2,000-8,000 tokens
 * to retrieved knowledge out of a much larger window. 4,000 sits in that
 * range and in this project's retrieval contract ("3-5 chunks,
 * 2,000-4,000 tokens"). It bounds composed tokens, not the requested chunk
 * count: `maxLimit` stays 12 so small chunks (or an offline `limit=12`
 * benchmark request) are still honoured when they fit.
 */
export const DEFAULT_CONTEXT_TOKEN_BUDGET = 4000;

/**
 * Conservative characters-per-token estimate. English/French prose is usually
 * closer to 4 chars/token; 2.4 deliberately over-estimates tokens (especially
 * for Arabic and digit-heavy clinical text) so the budget fails safe.
 */
export const CONTEXT_TOKEN_CHARS_PER_TOKEN = 2.4;

export function estimateChunkTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / CONTEXT_TOKEN_CHARS_PER_TOKEN);
}

/**
 * Resolve a caller budget: `null` disables the cap, `undefined` selects the
 * default, a positive finite number is floored, anything else falls back to
 * the default rather than silently disabling the bound.
 */
export function resolveContextTokenBudget(value?: number | null): number | null {
  if (value === null) return null;
  if (value === undefined) return DEFAULT_CONTEXT_TOKEN_BUDGET;
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_CONTEXT_TOKEN_BUDGET;
  return Math.max(1, Math.floor(value));
}

export const RETRIEVAL_LIMITS = {
  minQueryChars: 2,
  maxQueryChars: 512,
  defaultLimit: 6,
  maxLimit: 12,
  contextTokenBudget: DEFAULT_CONTEXT_TOKEN_BUDGET,
  contextTokenCharsPerToken: CONTEXT_TOKEN_CHARS_PER_TOKEN,
  denseCandidates: 50,
  lexicalCandidates: 50,
  /**
   * The graph arm is a precision-oriented expansion, not a second full-text
   * search. A small candidate set keeps its contribution from flooding fusion
   * when a broad entity matches many documents.
   */
  graphCandidates: 30,
  fusionCandidates: 50,
  rerankCandidates: 50,
  rrfK: 60,
  bm25K1: 1.2,
  bm25B: 0.75,
  maxQueryTerms: 32,
  maxChunksPerArtifact: 3,
} as const;

/**
 * pgvector's HNSW scan returns at most `hnsw.ef_search` tuples, regardless of
 * the SQL `LIMIT`. The default of 40 silently truncated a 50-candidate arm to
 * 40 rows on 47 of the 50 benchmark questions, and at 40 the approximate graph
 * missed a chunk whose exact rank was 6. A scan with a filter also underfills
 * when neighbours are rejected, which is exactly the authorization case.
 *
 * Keep the candidate list at least twice the requested limit, and let the
 * iterative scan continue past rejected neighbours until the limit is met.
 * pgvector rejects a value above 1000, so a deeper request must not become a
 * failed query.
 */
export function hnswEfSearch(limit: number): number {
  return Math.min(Math.max(limit * 2, 100), 1000);
}

const MEDICINE_ID = /^MED\d{3}$/;
const SECTION_CODE = /^[a-z][a-z0-9_]{1,47}$/;
const LANGUAGE = /^(en|fr|ar)$/;
const SOURCE_ID = /^[A-Z][A-Z0-9_]{1,47}$/;

function normalizeList(
  values: readonly string[] | undefined,
  pattern: RegExp,
  field: string,
): string[] {
  if (!values || values.length === 0) return [];
  const normalized: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (!pattern.test(trimmed)) {
      throw new RetrievalError(
        "RETRIEVAL_INVALID_REQUEST",
        `${field} contains an invalid value: ${trimmed || "(empty)"}`,
      );
    }
    if (!normalized.includes(trimmed)) normalized.push(trimmed);
  }
  return normalized;
}

export function normalizeRetrievalRequest(request: RetrievalRequest): {
  query: string;
  limit: number;
  filter: RetrievalFilter;
  includeCandidateIds: boolean;
} {
  if (!request || typeof request.query !== "string") {
    throw new RetrievalError("RETRIEVAL_INVALID_REQUEST", "A retrieval query is required");
  }
  const query = request.query.trim();
  if (query.length < RETRIEVAL_LIMITS.minQueryChars) {
    throw new RetrievalError("RETRIEVAL_INVALID_REQUEST", "The retrieval query is too short");
  }
  if (query.length > RETRIEVAL_LIMITS.maxQueryChars) {
    throw new RetrievalError(
      "RETRIEVAL_INVALID_REQUEST",
      `The retrieval query exceeds ${RETRIEVAL_LIMITS.maxQueryChars} characters`,
    );
  }

  const requestedLimit = request.limit ?? RETRIEVAL_LIMITS.defaultLimit;
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1) {
    throw new RetrievalError(
      "RETRIEVAL_INVALID_REQUEST",
      "The result limit must be a positive integer",
    );
  }
  const limit = Math.min(requestedLimit, RETRIEVAL_LIMITS.maxLimit);

  return {
    query,
    limit,
    includeCandidateIds: request.includeCandidateIds === true,
    filter: {
      medicineIds: normalizeList(request.medicineIds, MEDICINE_ID, "medicineIds"),
      sectionCodes: normalizeList(request.sectionCodes, SECTION_CODE, "sectionCodes"),
      languages: normalizeList(request.languages, LANGUAGE, "languages"),
      sourceIds: normalizeList(request.sourceIds, SOURCE_ID, "sourceIds"),
    },
  };
}
