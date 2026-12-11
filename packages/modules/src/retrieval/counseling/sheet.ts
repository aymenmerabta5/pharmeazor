import { detectRetrievalInjection, sanitizeRetrievalText } from "../chunk";
import {
  COUNSELING_SECTION_DEFINITIONS,
  COUNSELING_TEMPLATES,
  counselingSheetNotes,
} from "./sections";
import { sentenceUnits } from "./text";
import type {
  CounselingPassage,
  CounselingSectionCode,
  CounselingSentence,
  CounselingSheet,
} from "./types";

/**
 * Extractive sheet builder.
 *
 * It selects source sentences; it never writes one. Selection is a filter over
 * spans that already exist in the retrieved passages: sentence splitting,
 * section routing from chunk metadata, deduplication, and a cap. Every emitted
 * sentence keeps the chunk id and citation stamp of the passage it came from.
 */

export const DEFAULT_MAX_SENTENCES = 12;
export const DEFAULT_MAX_SENTENCES_PER_SECTION = 3;
export const DEFAULT_MAX_SENTENCE_CHARS = 400;

const MIN_SENTENCE_CHARS = 12;
const MIN_SENTENCE_WORDS = 3;

export interface CounselingSheetOptions {
  readonly medicine: string;
  readonly maxSentences?: number;
  readonly maxSentencesPerSection?: number;
  readonly maxSentenceChars?: number;
}

/**
 * A unit is usable when it reads like a sentence, not a heading, table row or
 * label, and carries no instruction-override text. These rules remove noise;
 * they never change the words of an accepted unit.
 */
function isUsableUnit(text: string, maxChars: number): boolean {
  if (text.length < MIN_SENTENCE_CHARS || text.length > maxChars) return false;
  if (text.split(/\s+/u).length < MIN_SENTENCE_WORDS) return false;
  if (!/\p{L}{3,}/u.test(text)) return false;
  if (text.includes("|")) return false;
  if (/^#{1,6}\s/u.test(text)) return false;
  if (text.endsWith(":")) return false;
  if (!/\p{Ll}/u.test(text) && text.length < 80) return false;
  return !detectRetrievalInjection(text);
}

/** The sheet section a passage feeds, from its own section metadata only. */
function sectionForPassage(passage: CounselingPassage): CounselingSectionCode | null {
  for (const definition of COUNSELING_SECTION_DEFINITIONS) {
    if (passage.sectionCodes.some((code) => definition.sourceSections.includes(code))) {
      return definition.code;
    }
  }
  return null;
}

/** A fragment is quoted through the fixed template instead of standing alone. */
function needsTemplate(text: string): boolean {
  return !/[.!?]$/u.test(text) || /^\p{Ll}/u.test(text);
}

function dedupeKey(text: string): string {
  return text.toLowerCase().replace(/\s+/gu, " ");
}

export function buildCounselingSheet(
  passages: readonly CounselingPassage[],
  options: CounselingSheetOptions,
): CounselingSheet {
  const maxSentences = options.maxSentences ?? DEFAULT_MAX_SENTENCES;
  const maxPerSection = options.maxSentencesPerSection ?? DEFAULT_MAX_SENTENCES_PER_SECTION;
  const maxChars = options.maxSentenceChars ?? DEFAULT_MAX_SENTENCE_CHARS;

  const selected = new Map<CounselingSectionCode, CounselingSentence[]>();
  const seen = new Set<string>();
  let total = 0;

  outer: for (const passage of passages) {
    const section = sectionForPassage(passage);
    if (section === null) continue;
    const content = sanitizeRetrievalText(passage.content);
    if (content.length === 0) continue;

    for (const unit of sentenceUnits(content)) {
      if (total >= maxSentences) break outer;
      if (!isUsableUnit(unit, maxChars)) continue;
      const bucket = selected.get(section) ?? [];
      const key = dedupeKey(unit);
      if (seen.has(key)) continue;
      seen.add(key);
      if (bucket.length >= maxPerSection) continue;

      const templateId = needsTemplate(unit) ? "attributed_quote" : null;
      const template = templateId === null ? null : COUNSELING_TEMPLATES[templateId];
      bucket.push({
        id: `s${total + 1}`,
        section,
        kind: template === null ? "verbatim" : "template",
        text: template === null ? unit : `${template.prefix}${unit}${template.suffix}`,
        evidenceText: unit,
        chunkId: passage.chunkId,
        citationStamp: passage.citationStamp,
        sourceName: passage.sourceName,
        authorityLevel: passage.authorityLevel,
        authorityLabel: passage.authorityLabel,
        publicationDate: passage.publicationDate,
        ...(templateId === null ? {} : { templateId }),
      });
      selected.set(section, bucket);
      total += 1;
    }
  }

  const status = total === 0 ? "abstained" : "ready";
  return {
    medicine: options.medicine,
    status,
    language: "fr",
    sections: COUNSELING_SECTION_DEFINITIONS.map((definition) => ({
      code: definition.code,
      heading: definition.heading,
      sentences: selected.get(definition.code) ?? [],
    })),
    notes: counselingSheetNotes(status),
  };
}
