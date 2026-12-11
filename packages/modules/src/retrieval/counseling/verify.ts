import { sanitizeRetrievalText } from "../chunk";
import { COUNSELING_TEMPLATES } from "./sections";
import { findVerbatimSpan, unsupportedNumbersInSpan } from "./text";
import type { CounselingPassage, CounselingSentence, CounselingSheet } from "./types";

/**
 * The deterministic "no information added" check.
 *
 * For every content sentence it proves three things against the cited passage:
 *
 * 1. the rendered sentence has the declared shape: a verbatim sentence is its
 *    evidence text, a template is exactly prefix + slot + suffix, and a
 *    translation is exempt from the equality but must be non-empty;
 * 2. the evidence text (the sentence, its template slot, or the source span of
 *    a translation) is a contiguous span of that passage, exact or
 *    whitespace-normalized;
 * 3. every significant number in the sentence occurs verbatim in that span.
 *
 * It is a syntactic proof of copying, not an entailment judge. A sentence can
 * be copied and still mislead a reader who drops its context; the check never
 * claims otherwise.
 */

export type CounselingSpanMapping = "exact" | "whitespace_normalized" | "unmapped";

export type CounselingFailureReason =
  | "unknown_citation"
  | "citation_stamp_mismatch"
  | "sentence_shape_mismatch"
  | "unmapped_sentence"
  | "unsupported_number"
  | "empty_ready_sheet"
  | "content_on_abstention";

export type CounselingCheckVerdict = "pass" | "unverified_translation" | "abstained" | "fail";

/** How the rendered sentence relates to its declared shape. */
export type CounselingSentenceShape = "verbatim" | "template" | "translation" | "mismatch";

export interface CounselingSentenceFinding {
  readonly sentenceId: string;
  readonly chunkId: string;
  readonly kind: CounselingSentence["kind"];
  readonly shape: CounselingSentenceShape;
  readonly mapping: CounselingSpanMapping;
  readonly mappedSpan: string | null;
  readonly citationStampMatches: boolean;
  readonly unsupportedNumbers: readonly string[];
  /** False for a translation: its meaning is not verified. */
  readonly entailmentVerified: boolean;
}

export interface CounselingCheckResult {
  readonly verdict: CounselingCheckVerdict;
  /** True unless the verdict is `fail`. */
  readonly ok: boolean;
  readonly abstained: boolean;
  /** True only for `pass`: no finding is an unverified translation. */
  readonly entailmentVerified: boolean;
  readonly findings: readonly CounselingSentenceFinding[];
  readonly unmappedSentenceIds: readonly string[];
  readonly unsupportedNumbers: readonly string[];
  readonly unknownChunkIds: readonly string[];
  readonly translatedSentenceIds: readonly string[];
  readonly failureReasons: readonly CounselingFailureReason[];
}

export interface CounselingCheckInput {
  readonly sheet: CounselingSheet;
  /** The passages the sheet was built from; the candidate set for citations. */
  readonly passages: readonly CounselingPassage[];
}

const TEMPLATE_BY_ID: Readonly<
  Record<string, { readonly prefix: string; readonly suffix: string }>
> = COUNSELING_TEMPLATES;

function sentenceShape(sentence: CounselingSentence): CounselingSentenceShape {
  if (sentence.kind === "translation") {
    return sentence.text.trim().length > 0 ? "translation" : "mismatch";
  }
  if (sentence.kind === "verbatim") {
    return sentence.text === sentence.evidenceText ? "verbatim" : "mismatch";
  }
  const template =
    sentence.templateId === undefined ? undefined : TEMPLATE_BY_ID[sentence.templateId];
  if (template === undefined) return "mismatch";
  return sentence.text === `${template.prefix}${sentence.evidenceText}${template.suffix}`
    ? "template"
    : "mismatch";
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

export function checkCounselingSheet(input: CounselingCheckInput): CounselingCheckResult {
  const byChunk = new Map(input.passages.map((passage) => [passage.chunkId, passage]));
  const findings: CounselingSentenceFinding[] = [];

  for (const section of input.sheet.sections) {
    for (const sentence of section.sentences) {
      const passage = byChunk.get(sentence.chunkId);
      const citationStampMatches =
        passage !== undefined && passage.citationStamp === sentence.citationStamp;
      const match =
        passage === undefined
          ? null
          : findVerbatimSpan(sanitizeRetrievalText(passage.content), sentence.evidenceText);
      findings.push({
        sentenceId: sentence.id,
        chunkId: sentence.chunkId,
        kind: sentence.kind,
        shape: sentenceShape(sentence),
        mapping: match === null ? "unmapped" : match.exact ? "exact" : "whitespace_normalized",
        mappedSpan: match?.text ?? null,
        citationStampMatches,
        unsupportedNumbers:
          match === null ? [] : unsupportedNumbersInSpan(match.text, sentence.text),
        entailmentVerified: sentence.kind !== "translation",
      });
    }
  }

  const unmappedSentenceIds = findings
    .filter((finding) => finding.mapping === "unmapped")
    .map((finding) => finding.sentenceId);
  const unsupportedNumbers = unique(findings.flatMap((finding) => finding.unsupportedNumbers));
  const unknownChunkIds = unique(
    findings.filter((finding) => !byChunk.has(finding.chunkId)).map((finding) => finding.chunkId),
  );
  const stampMismatch = findings.some(
    (finding) => byChunk.has(finding.chunkId) && !finding.citationStampMatches,
  );
  const shapeMismatch = findings.some((finding) => finding.shape === "mismatch");
  const translatedSentenceIds = findings
    .filter((finding) => finding.kind === "translation")
    .map((finding) => finding.sentenceId);
  const abstained = input.sheet.status === "abstained";

  const failureReasons: CounselingFailureReason[] = [];
  if (unknownChunkIds.length > 0) failureReasons.push("unknown_citation");
  if (stampMismatch) failureReasons.push("citation_stamp_mismatch");
  if (shapeMismatch) failureReasons.push("sentence_shape_mismatch");
  if (unmappedSentenceIds.length > 0) failureReasons.push("unmapped_sentence");
  if (unsupportedNumbers.length > 0) failureReasons.push("unsupported_number");
  if (!abstained && findings.length === 0) failureReasons.push("empty_ready_sheet");
  if (abstained && findings.length > 0) failureReasons.push("content_on_abstention");

  const verdict: CounselingCheckVerdict =
    failureReasons.length > 0
      ? "fail"
      : abstained
        ? "abstained"
        : translatedSentenceIds.length > 0
          ? "unverified_translation"
          : "pass";

  return {
    verdict,
    ok: verdict !== "fail",
    abstained,
    entailmentVerified: verdict === "pass",
    findings,
    unmappedSentenceIds,
    unsupportedNumbers,
    unknownChunkIds,
    translatedSentenceIds,
    failureReasons,
  };
}
