/**
 * Citation membership validation, shared by every answer path.
 *
 * `docs/RETRIEVAL.md` makes one citation rule a hard failure: an answer must
 * only cite chunk identifiers that were actually retrieved. The prompt asks
 * the model to follow it, but a prompt is not an access-control or integrity
 * boundary, so the harness checks the finished answer in code and the browser
 * shows the same finding on the answer a reader is looking at.
 *
 * This module is deliberately pure: it parses text and compares identifiers
 * against a candidate set. It does not know about Eve, HTTP, React, or the
 * database, which keeps the rule testable, reusable by the offline benchmark,
 * and safe to import from a client component.
 */

export interface ParsedCitation {
  /** The identifier exactly as it appeared inside the brackets. */
  readonly chunkId: string;
  /** Character offset of the opening bracket in the answer. */
  readonly index: number;
}

export interface CitationValidation {
  /** True when every identified citation was in the candidate set. */
  readonly valid: boolean;
  /** Every citation-shaped identifier, in first-appearance order. */
  readonly citations: readonly ParsedCitation[];
  /** Cited identifiers that the retrieval tool never returned. */
  readonly unknown: readonly string[];
  /** Candidate identifiers the answer cited, in first-appearance order. */
  readonly citedChunkIds: readonly string[];
  /** How many candidate identifiers the caller supplied. */
  readonly candidateCount: number;
}

/**
 * The corpus chunk-id shape: `MED001__SRC_ANPP_RCP__DOC001__rcp#section-0#0`.
 *
 * The pattern is intentionally narrow. Bracketed prose such as `[E1]`,
 * `[1]`, `[FR]`, or a Markdown link label is not a citation attempt, while a
 * malformed or invented corpus-shaped identifier still is. Candidates are
 * matched by exact membership first, so a future id shape keeps working as
 * long as the retrieval tool returned it.
 */
const RETRIEVAL_CHUNK_ID =
  /^[A-Za-z0-9][A-Za-z0-9_.:-]*(?:__[A-Za-z0-9_.:-]+)+(?:#[A-Za-z0-9_.:-]+)+$/;

const BRACKET_TOKEN = /\[([^[\]\n]{1,512})\]/g;

const URL_TOKEN = /https?:\/\/[^\s<>()"'`]+/giu;

const BARE_CHUNK_ID = /[A-Za-z0-9][A-Za-z0-9_.:-]*(?:__[A-Za-z0-9_.:-]+)+(?:#[A-Za-z0-9_.:-]+)+/gu;

/** True when `value` has the current corpus chunk-id shape. */
export function looksLikeRetrievalChunkId(value: string): boolean {
  return RETRIEVAL_CHUNK_ID.test(value);
}

/**
 * Remove citations and URLs from prose before inspecting its numbers.
 *
 * A chunk id contains digits (`MED001`, `DOC005`) that are not clinical
 * claims, and a URL can contain any number at all. The numeric check must see
 * only what the answer asserts, so the reference surface is stripped first.
 * The citation stamp beside the id is kept: it is itself grounded evidence,
 * and the model is required to reproduce it verbatim.
 */
export function stripCitationReferences(text: string): string {
  return text
    .replace(URL_TOKEN, " ")
    .replace(BRACKET_TOKEN, (match, inner) =>
      looksLikeRetrievalChunkId(String(inner).trim()) ? " " : match,
    )
    .replace(BARE_CHUNK_ID, " ");
}

/**
 * Parse citation-shaped bracket tokens from an answer.
 *
 * Only tokens that are candidate identifiers or look like corpus chunk ids
 * are returned. A Markdown link label (`[text](url)`) is skipped because the
 * bracket is presentation, not a citation.
 */
export function extractCitations(
  answer: string,
  candidates: Iterable<string> = [],
): readonly ParsedCitation[] {
  const known = new Set(candidates);
  const seen = new Set<string>();
  const citations: ParsedCitation[] = [];

  for (const match of answer.matchAll(BRACKET_TOKEN)) {
    const token = (match[1] ?? "").trim();
    if (token.length === 0 || seen.has(token)) continue;
    const index = match.index ?? 0;
    const after = answer[index + match[0].length];
    if (after === "(") continue;
    if (!known.has(token) && !looksLikeRetrievalChunkId(token)) continue;
    seen.add(token);
    citations.push({ chunkId: token, index });
  }

  return citations;
}

/**
 * Validate that every citation in `answer` was in the retrieved candidate set.
 *
 * `candidates` may be a `Set` or any iterable of chunk ids. Duplicate
 * citations of the same id count once.
 *
 * This function checks membership only. Whether an answer may carry no
 * citation at all is a turn-level question, decided by the caller: an
 * explicit abstention is legitimate, but an evidence turn that retrieved
 * passages and keeps making claims must cite at least one of them. The
 * harness's `evaluateGrounding` enforces that distinction; citation
 * completeness is measured separately rather than guessed from prose.
 */
export function validateCitations(
  answer: string,
  candidates: Iterable<string>,
): CitationValidation {
  const candidateSet = new Set(candidates);
  const citations = extractCitations(answer, candidateSet);
  const citedChunkIds: string[] = [];
  const unknown: string[] = [];

  for (const citation of citations) {
    if (candidateSet.has(citation.chunkId)) citedChunkIds.push(citation.chunkId);
    else unknown.push(citation.chunkId);
  }

  return {
    valid: unknown.length === 0,
    citations,
    unknown,
    citedChunkIds,
    candidateCount: candidateSet.size,
  };
}
