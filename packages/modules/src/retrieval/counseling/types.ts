/**
 * Patient counseling sheet ("fiche conseil au comptoir").
 *
 * The sheet is extractive by construction: every content sentence is either a
 * verbatim span of a cited passage, or a fixed template whose only variable
 * part is a verbatim span. The deterministic check in `verify.ts` proves that
 * mapping and the numeric support. It is not an entailment judge: a sentence
 * that maps is proven to be copied, not proven to mean what a reader infers.
 */

export const COUNSELING_LANGUAGES = ["fr", "ar"] as const;
export type CounselingLanguage = (typeof COUNSELING_LANGUAGES)[number];

/**
 * The subset of a retrieval chunk the sheet needs.
 *
 * Kept structural on purpose: the builder is pure and does not depend on the
 * wire contract, the database, or the harness.
 */
export interface CounselingPassage {
  readonly chunkId: string;
  readonly content: string;
  readonly citationStamp: string;
  readonly sourceName: string;
  readonly sectionCodes: readonly string[];
  readonly authorityLevel: number;
  readonly authorityLabel: string;
  readonly publicationDate: string | null;
}

/** Display order of the sheet sections. */
export const COUNSELING_SECTIONS = [
  "indications",
  "posologie",
  "contre_indications",
  "precautions",
  "grossesse",
  "interactions",
  "effets_indesirables",
  "surdosage",
  "conservation",
  "notice_patient",
] as const;

export type CounselingSectionCode = (typeof COUNSELING_SECTIONS)[number];

/**
 * Template ids. A template contributes only fixed label words; its slot is a
 * verbatim span. Adding a template to `sections.ts` also requires adding its id
 * here, which keeps the catalog exhaustive.
 */
export type CounselingTemplateId = "attributed_quote";

export type CounselingSentenceKind = "verbatim" | "template" | "translation";

export interface CounselingSentence {
  readonly id: string;
  readonly section: CounselingSectionCode;
  readonly kind: CounselingSentenceKind;
  /** The rendered sentence shown on the sheet. */
  readonly text: string;
  /**
   * The text that must map into the cited chunk: the sentence itself for a
   * verbatim sentence, the slot for a template, the source span for a
   * translation.
   */
  readonly evidenceText: string;
  readonly chunkId: string;
  readonly citationStamp: string;
  readonly sourceName: string;
  readonly authorityLevel: number;
  readonly authorityLabel: string;
  readonly publicationDate: string | null;
  readonly templateId?: CounselingTemplateId;
}

export interface CounselingSheetSection {
  readonly code: CounselingSectionCode;
  readonly heading: string;
  readonly sentences: readonly CounselingSentence[];
}

export interface CounselingTranslationStatus {
  readonly requested: CounselingLanguage;
  /** Always false: no judge verifies a translation's meaning. */
  readonly entailmentVerified: false;
  readonly note: string;
}

export interface CounselingSheet {
  readonly medicine: string;
  readonly status: "ready" | "abstained";
  readonly language: CounselingLanguage;
  readonly sections: readonly CounselingSheetSection[];
  /** Meta statements and the abstention notice. They carry no clinical claim. */
  readonly notes: readonly string[];
  readonly translation?: CounselingTranslationStatus;
}
