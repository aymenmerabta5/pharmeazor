import {
  extractCitations,
  missingImposedSections,
  numericClaimSet,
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
export interface PassageNumbers {
  /** A chunk id the retrieval tool returned in this turn. */
  readonly chunkId: string;
  /**
   * Every number that passage's text and citation stamp state. Entries are
   * the comparable forms `numericClaimSet` produces — plain values and
   * `value|dimension` keys — so the check is unit-aware; plain entries keep
   * working for callers that only recorded values.
   */
  readonly numbers: readonly string[];
  /** The citation stamp(s) returned for this passage, verbatim. */
  readonly citationStamp?: string;
  /** Every stamp seen for this chunk id when a later search refreshed it. */
  readonly citationStamps?: readonly string[];
}

export interface GroundingInput {
  readonly answer: string;
  readonly retrievedChunkIds: readonly string[];
  /**
   * Numbers per retrieved passage. Only the passages the answer cites ground
   * its numbers; the others are kept for the diagnostic below.
   */
  readonly passageNumbers: readonly PassageNumbers[];
  /**
   * Numbers a deterministic evidence tool produced: the dose calculation or
   * the graph answer the reasoning service already validated.
   */
  readonly evidenceNumbers: readonly string[];
  readonly questionNumbers: readonly string[];
  readonly sawCorpusSearch: boolean;
  readonly sawEvidenceTool: boolean;
  /** True when this turn is the single corrective continuation of a failed answer. */
  readonly correctiveTurn?: boolean;
}

export interface GroundingDecision {
  readonly citation: CitationValidation;
  /** Significant numbers the cited passages do not state. */
  readonly unsupportedNumbers: readonly string[];
  /**
   * Diagnostic only: numbers the union of every retrieved passage would accept
   * but the cited passages do not. They are never treated as grounded; they
   * name a number the answer took from a passage it did not cite.
   */
  readonly unionOnlyNumbers: readonly string[];
  /** An evidence turn retrieved passages, did not abstain, and cited none. */
  readonly missingCitation: boolean;
  /**
   * Cited chunk ids whose expected citation stamp does not appear verbatim
   * in the answer. A stamp that says `published unknown` is compared as
   * literal text like any other: the check never parses a date out of it.
   */
  readonly missingStamps: readonly string[];
  /** The answer explicitly says the corpus does not hold the answer. */
  readonly abstention: boolean;
  readonly missingParts: readonly AgentAnswerLetter[];
  /**
   * A corrective turn that still fails on citation or numbers. The answer must
   * never be presented as fact; the hook only reports it.
   */
  readonly blocked: boolean;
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

/** The delivery fields `questionNumbersFrom` reads. */
export interface QuestionDeliveryLike {
  readonly source?: DeliverySourceLike;
  readonly parts?: readonly { readonly kind: string; readonly text?: string }[];
}

/**
 * The numbers the user's own words stated, across the deliveries of a turn.
 *
 * Only user-origin deliveries count. A hook continuation is the guard's own
 * text, and the corrective message quotes the offending numbers back; treating
 * those as the user's would ground exactly the number the correction is about.
 */
export function questionNumbersFrom(deliveries: readonly QuestionDeliveryLike[]): string[] {
  const texts: string[] = [];
  for (const entry of deliveries) {
    if (entry.source?.hook !== undefined) continue;
    for (const part of entry.parts ?? []) {
      if (part.kind === "text" && part.text) texts.push(part.text);
    }
  }
  return [...numericClaimSet(texts)];
}

/**
 * Phrases that explicitly state the corpus does not hold the answer.
 *
 * This is a conservative text rule, not a semantic judge: an answer counts as
 * an abstention only when one of these markers is present, it cites no chunk,
 * and it states no significant number that the question or an evidence tool
 * did not already ground. An answer that hedges and then makes a numeric claim
 * is therefore still an evidence answer and still owes a citation.
 */
const ABSTENTION_MARKERS: readonly RegExp[] = [
  // French
  /\b(?:je\s+)?ne\s+(?:trouve|contiens|dispose|sais|peux|connais)\s+pas\b/iu,
  /\b(?:aucune?|pas\s+d['’])\s*(?:information|donn[ée]e|passage|r[ée]ponse|document)\b/iu,
  /\bcorpus\s+ne\s+(?:contient|r[ée]pond|dispose)\b/iu,
  /\bimpossible\s+de\s+r[ée]pondre\b/iu,
  // English
  /\b(?:i\s+)?(?:cannot|can['’]t|can\s+not|could\s+not|couldn['’]t)\s+(?:find|answer|locate|confirm)\b/iu,
  /\b(?:does|do)\s+not\s+(?:contain|have|include)\b/iu,
  /\bno\s+(?:relevant\s+)?(?:information|passage|answer|evidence)\b/iu,
  /\bnot\s+available\s+in\s+the\s+corpus\b/iu,
  /\bunable\s+to\s+(?:answer|find)\b/iu,
  /\bi\s+don['’]t\s+know\b/iu,
  // Arabic
  /لا\s+(?:يحتوي|توجد|أجد|يمكن|أعرف|أملك)/u,
  /لم\s+أجد/u,
  /المعلومات\s+غير\s+متوفرة/u,
  /غير\s+متوفر/u,
];

/**
 * True when the answer is an explicit, claim-free abstention.
 *
 * `allowedNumbers` is what the question and deterministic tools already
 * grounded: repeating one of them inside a refusal ("je ne trouve pas 12 mg")
 * does not turn the refusal into a clinical claim.
 */
export function isExplicitAbstention(
  answer: string,
  allowedNumbers: Iterable<string> = [],
): boolean {
  if (answer.trim().length === 0) return false;
  if (extractCitations(answer).length > 0) return false;
  const allowed = allowedNumbers instanceof Set ? allowedNumbers : new Set(allowedNumbers);
  if (unsupportedNumericClaims(answer, allowed).length > 0) {
    return false;
  }
  return ABSTENTION_MARKERS.some((marker) => marker.test(answer));
}

export function evaluateGrounding(input: GroundingInput): GroundingDecision {
  const citation = validateCitations(input.answer, input.retrievedChunkIds);

  // A number is grounded by the passage the answer cites, not by any passage
  // the search happened to return. Citing a passage is the answer's claim that
  // it used that passage, so an uncited passage cannot launder a number.
  const cited = new Set(citation.citedChunkIds);
  const citedNumbers = new Set<string>();
  const unionNumbers = new Set<string>();
  for (const passage of input.passageNumbers) {
    for (const number of passage.numbers) {
      unionNumbers.add(number);
      if (cited.has(passage.chunkId)) citedNumbers.add(number);
    }
  }
  // The question's own numbers and a deterministic tool's result are not
  // corpus claims and stay valid whatever the answer cites.
  const nonCorpus = new Set([...input.evidenceNumbers, ...input.questionNumbers]);
  const stripped = stripCitationReferences(input.answer);

  // The numeric rule is always on. A significant number must be supported by
  // a passage the answer cites, a deterministic tool result, a validated
  // reasoning answer, or the user's own question — whether or not this turn
  // happened to run a corpus search. Without that, an invented dose in a
  // no-search answer (or one built only from a non-corpus evidence tool)
  // would pass unchecked precisely where no passage could contradict it.
  const unsupportedNumbers = unsupportedNumericClaims(
    stripped,
    new Set([...citedNumbers, ...nonCorpus]),
  );
  // Diagnostic only: what the union check would have accepted. A number
  // listed here came from a passage the answer did not cite.
  const unionUnsupported = unsupportedNumericClaims(
    stripped,
    new Set([...unionNumbers, ...nonCorpus]),
  );
  const unionOnlyNumbers = unsupportedNumbers.filter((value) => !unionUnsupported.includes(value));

  // A cited passage owes its stamp verbatim: the model is required to copy
  // `source · published · extracted` next to the chunk id, and the reader
  // checking currency can only do so if the stamp that survives is the one
  // the tool returned. Comparison is a literal substring test, so a stamp
  // stating `published unknown` is handled as text, never parsed.
  const stampsByChunk = new Map<string, string[]>();
  for (const passage of input.passageNumbers) {
    const stamps = [
      ...(passage.citationStamps ?? []),
      ...(passage.citationStamp ? [passage.citationStamp] : []),
    ]
      .map((stamp) => stamp.trim())
      .filter((stamp) => stamp.length > 0);
    if (stamps.length === 0) continue;
    const known = stampsByChunk.get(passage.chunkId) ?? [];
    for (const stamp of stamps) if (!known.includes(stamp)) known.push(stamp);
    stampsByChunk.set(passage.chunkId, known);
  }
  const missingStamps = citation.citedChunkIds.filter((chunkId) => {
    const stamps = stampsByChunk.get(chunkId) ?? [];
    return stamps.length > 0 && !stamps.some((stamp) => input.answer.includes(stamp));
  });

  const abstention = isExplicitAbstention(input.answer, nonCorpus);
  // The brief's hard rule: retrieved passages and a non-abstaining answer
  // require at least one citation. An invalid attempted citation is already
  // reported by `citation.valid`; this rule is about no citation at all.
  const missingCitation =
    input.retrievedChunkIds.length > 0 && !abstention && citation.citations.length === 0;

  // The imposed format is checked only when an evidence tool ran, so a
  // greeting or a clarification question is not forced into a medical shape.
  const missingParts = input.sawEvidenceTool ? missingImposedSections(input.answer) : [];

  // After the one corrective continuation, a citation or number failure
  // blocks the answer: it is reported, never marked verified and never
  // continued again.
  const blocked =
    input.correctiveTurn === true &&
    (citation.unknown.length > 0 ||
      unsupportedNumbers.length > 0 ||
      missingCitation ||
      missingStamps.length > 0);

  return {
    citation,
    unsupportedNumbers,
    unionOnlyNumbers,
    missingCitation,
    missingStamps,
    abstention,
    missingParts,
    blocked,
    ok:
      citation.valid &&
      !missingCitation &&
      missingStamps.length === 0 &&
      unsupportedNumbers.length === 0 &&
      missingParts.length === 0,
  };
}

const MAX_REPORTED = 8;

function listed(values: readonly string[], format: (value: string) => string): string {
  const shown = values.slice(0, MAX_REPORTED).map(format).join(", ");
  const omitted = values.length - MAX_REPORTED;
  return omitted > 0 ? `${shown} (+${omitted} more)` : shown;
}

/** The counts an operator sees when a guard action is reported. */
export interface GuardFailureCounts {
  readonly unknownCitations: number;
  readonly unsupportedNumbers: number;
  readonly missingCitation: boolean;
  readonly missingStamps: number;
  readonly missingParts: number;
}

/**
 * What the hook must do with one finished answer.
 *
 * This is the state machine extracted from the Eve hook so it can be tested
 * without a session: a passing answer is left alone, a first failure gets one
 * corrective continuation, and a corrective turn that still fails is only
 * reported - an error when it is blocked, a warning otherwise. No action but
 * `continue` can start another turn, and `continue` is never returned for a
 * corrective turn.
 */
export type GuardAction =
  | { readonly kind: "none" }
  | { readonly kind: "continue"; readonly message: string }
  | { readonly kind: "block"; readonly counts: GuardFailureCounts }
  | { readonly kind: "report"; readonly counts: GuardFailureCounts };

export interface GuardActionInput {
  readonly decision: GroundingDecision;
  /** True when this turn is the single corrective continuation. */
  readonly correctiveTurn: boolean;
  /** Whether the corpus search ran, for the corrective wording. */
  readonly sawCorpusSearch: boolean;
}

function failureCounts(decision: GroundingDecision): GuardFailureCounts {
  return {
    unknownCitations: decision.citation.unknown.length,
    unsupportedNumbers: decision.unsupportedNumbers.length,
    missingCitation: decision.missingCitation,
    missingStamps: decision.missingStamps.length,
    missingParts: decision.missingParts.length,
  };
}

/** The one corrective message: every failure in the answer, and how to repair it. */
function correctiveMessage(decision: GroundingDecision, sawCorpusSearch: boolean): string {
  const { citation, unsupportedNumbers, missingParts, missingCitation, missingStamps } = decision;
  const findings: string[] = [];
  if (missingCitation) {
    findings.push("no citation, although passages were retrieved for this answer");
  }
  if (missingStamps.length > 0) {
    findings.push(
      `cited passage(s) without their exact citationStamp: ${listed(
        missingStamps,
        (chunkId) => `[${chunkId}]`,
      )}`,
    );
  }
  if (!citation.valid) {
    findings.push(
      sawCorpusSearch
        ? `passage ids that search_medical_corpus did not return: ${listed(
            citation.unknown,
            (chunkId) => `[${chunkId}]`,
          )}`
        : `passage ids cited without any search_medical_corpus result in this conversation: ${listed(
            citation.unknown,
            (chunkId) => `[${chunkId}]`,
          )}`,
    );
  }
  if (unsupportedNumbers.length > 0) {
    findings.push(
      `numbers that the cited passages do not state: ${listed(unsupportedNumbers, (value) => value)}`,
    );
  }
  if (missingParts.length > 0) {
    findings.push(
      `missing imposed answer parts: ${missingParts.map((letter) => `(${letter})`).join(", ")}`,
    );
  }
  return (
    `Your answer has ${findings.join("; and ")}. ` +
    (missingCitation
      ? "Cite at least one chunk id that search_medical_corpus returned, or reply with an explicit abstention and no clinical claim. "
      : "") +
    (citation.valid
      ? ""
      : sawCorpusSearch
        ? "Cite only chunk ids the tool returned in this conversation, and reproduce each citationStamp exactly. "
        : "No passage was retrieved in this conversation, so those ids cannot exist. Call search_medical_corpus first and cite only the chunk ids it returns, or remove the citations. Never invent an id. ") +
    (missingStamps.length > 0
      ? "Reproduce each cited passage's citationStamp exactly as returned, next to its [chunkId] — including `published unknown` when the stamp says so. Never write a date that is not in the stamp. "
      : "") +
    (unsupportedNumbers.length > 0
      ? "State only numbers that appear in the passages you cite, in that stamp, or in the user's question, in the same unit the passage states. If you cannot ground a number, drop the claim or abstain. "
      : "") +
    (missingParts.length > 0
      ? "Use the four imposed parts: (a) short answer, (b) explanation, (c) sources with authority level and collection date, (d) confidence and limits. "
      : "") +
    "Rewrite the answer now."
  );
}

export function decideGuardAction(input: GuardActionInput): GuardAction {
  const { decision } = input;
  if (decision.ok) return { kind: "none" };
  const counts = failureCounts(decision);
  if (input.correctiveTurn) {
    return decision.blocked ? { kind: "block", counts } : { kind: "report", counts };
  }
  return { kind: "continue", message: correctiveMessage(decision, input.sawCorpusSearch) };
}
