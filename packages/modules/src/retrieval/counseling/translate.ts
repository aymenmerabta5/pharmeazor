import type { CounselingSentence, CounselingSheet } from "./types";

/**
 * Translation of an extractive sheet - the unverified path.
 *
 * The corpus has no Arabic chunks, so Arabic or Darija output cannot be
 * extractive: it is a translation of the French sheet. This function keeps the
 * span mapping (each translated sentence still points at the source span it
 * came from) and the numeric check still runs against that span, but the
 * meaning of the translation is NOT verified. No judge exists here, and the
 * result says so in code instead of in prose.
 */

export const COUNSELING_TRANSLATION_NOTE =
  "Arabic or Darija output is a translation of the French extractive sheet. Its meaning is NOT verified (no judge); only the [chunkId] mapping and the numbers are checked deterministically. Present it as a translation, never as a verified source quote.";

export type CounselingTranslator = (sentence: CounselingSentence) => string;

export function translateCounselingSheet(
  sheet: CounselingSheet,
  translate: CounselingTranslator,
  language: "ar" = "ar",
): CounselingSheet {
  return {
    ...sheet,
    language,
    sections: sheet.sections.map((section) => ({
      ...section,
      sentences: section.sentences.map((sentence) => ({
        id: `${sentence.id}-${language}`,
        section: sentence.section,
        kind: "translation" as const,
        text: translate(sentence),
        // The source span stays the mapping target, so the check still proves
        // where the sentence came from even though it cannot prove the meaning.
        evidenceText: sentence.evidenceText,
        chunkId: sentence.chunkId,
        citationStamp: sentence.citationStamp,
        sourceName: sentence.sourceName,
        authorityLevel: sentence.authorityLevel,
        authorityLabel: sentence.authorityLabel,
        publicationDate: sentence.publicationDate,
      })),
    })),
    translation: {
      requested: language,
      entailmentVerified: false,
      note: COUNSELING_TRANSLATION_NOTE,
    },
  };
}
