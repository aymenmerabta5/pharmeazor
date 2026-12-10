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

/** The part of a `SessionView` content observation the reply composer reads. */
export interface ReplyPartLike {
  readonly partId: string;
  readonly kind: string;
  readonly value?: unknown;
}

/**
 * The text a finished turn actually replied with.
 *
 * `turn.settled.reply` carries part ids, not text. Joining those ids and
 * treating them as the answer validates a string such as `wrun_…:0.2`, which
 * has no imposed parts and no meaningful numbers. Resolve each id through the
 * session view first; fall back to the turn's reply parts when an id is gone.
 */
export function composeReplyText(
  replyPartIds: readonly string[] | undefined,
  partById: (partId: string) => ReplyPartLike | undefined,
  allReplyParts: readonly ReplyPartLike[],
): string {
  const textOf = (parts: readonly ReplyPartLike[]): string =>
    parts
      .filter((part) => part.kind === "text" && typeof part.value === "string")
      .map((part) => part.value as string)
      .filter((text) => text.length > 0)
      .join("\n");

  const named = (replyPartIds ?? [])
    .map((partId) => partById(partId))
    .filter((part): part is ReplyPartLike => part !== undefined);
  const fromIds = textOf(named);
  return fromIds.length > 0 ? fromIds : textOf(allReplyParts);
}

/** The `turn.started` cause fields the evidence-retention rule reads. */
export interface TurnCauseLike {
  readonly deliveryId?: string;
  readonly hook?: string;
  readonly turnId?: string;
  readonly taskId?: string;
  readonly callId?: string;
  readonly interactionId?: string;
  readonly responseId?: string;
  readonly changeId?: string;
  readonly policy?: string;
}

/** The delivery source fields the evidence-retention rule reads. */
export interface DeliverySourceLike {
  readonly channel?: string;
  readonly hook?: string;
  readonly control?: string;
  readonly callback?: string;
}

/**
 * True when a turn starts from a new user message.
 *
 * Evidence (the candidate chunk set, the retrieved numbers) belongs to the
 * question, not to a single model turn. A hook continuation or a control
 * delivery still answers the same question, so it must keep that evidence;
 * only a new user delivery starts a clean state.
 */
export function startsFromUser(
  cause: TurnCauseLike | undefined,
  sourceOf: (deliveryId: string) => DeliverySourceLike | undefined,
): boolean {
  if (!cause) return true;
  const { deliveryId } = cause;
  if (deliveryId === undefined) return false;
  const source = sourceOf(deliveryId);
  // A delivery without a recorded source is an API call by the user; a
  // delivery whose source names a channel is the same user writing again.
  return source === undefined || source.channel !== undefined;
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
