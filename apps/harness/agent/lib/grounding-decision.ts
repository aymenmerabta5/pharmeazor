import {
  missingImposedSections,
  stripCitationReferences,
  unsupportedNumericClaims,
  validateCitations,
  type AgentAnswerLetter,
  type CitationValidation,
} from "@repo/contracts";

/**
 * The grounding decision for one finished answer.
 *
 * Kept pure and separate from the Eve hook so the rules can be tested without a
 * session: citation membership, numeric support and the imposed (a)-(d) parts.
 * The hook only gathers the turn's evidence and acts on this verdict.
 */
export interface GroundingInput {
  readonly answer: string;
  readonly retrievedChunkIds: readonly string[];
  readonly retrievedNumbers: readonly string[];
  readonly questionNumbers: readonly string[];
  readonly sawCorpusSearch: boolean;
  readonly sawEvidenceTool: boolean;
}

export interface GroundingDecision {
  readonly citation: CitationValidation;
  readonly unsupportedNumbers: readonly string[];
  readonly missingParts: readonly AgentAnswerLetter[];
  readonly ok: boolean;
}

export function evaluateGrounding(input: GroundingInput): GroundingDecision {
  const citation = validateCitations(input.answer, input.retrievedChunkIds);
  const allowed = new Set([...input.retrievedNumbers, ...input.questionNumbers]);
  // The numeric rule needs retrieved evidence to compare against, so it stays
  // scoped to turns that actually searched the corpus.
  const unsupportedNumbers = input.sawCorpusSearch
    ? unsupportedNumericClaims(stripCitationReferences(input.answer), allowed)
    : [];
  // The imposed format is checked only when an evidence tool ran, so a
  // greeting or a clarification question is not forced into a medical shape.
  const missingParts = input.sawEvidenceTool ? missingImposedSections(input.answer) : [];
  return {
    citation,
    unsupportedNumbers,
    missingParts,
    ok: citation.valid && unsupportedNumbers.length === 0 && missingParts.length === 0,
  };
}
