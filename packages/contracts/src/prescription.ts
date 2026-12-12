/**
 * Prescription-review contract.
 *
 * A prescription review is bounded intake over fictional or de-identified
 * text, deterministic name resolution against the Algerian register, and a
 * pairwise lookup in the ANSM Thesaurus of drug interactions. It is a
 * documentation aid, never a prescription: it does not validate, correct,
 * complete or re-write an ordonnance, and it never states that a combination
 * is safe.
 *
 * The shapes are transport-neutral so the agent tool, the module use case and
 * a future web/mobile view share one vocabulary.
 */

export const PRESCRIPTION_REVIEW_VERSION = "prescription-review-v1";

/** Hard bounds on one review. A pasted list is short; a document is not. */
export const PRESCRIPTION_LIMITS = {
  /** Characters accepted from the caller. */
  maxTextChars: 4_000,
  /** Physical lines read before the text is rejected. */
  maxLines: 60,
  /** Medicine lines reviewed in one pass; the pairwise loop is quadratic. */
  maxMedicines: 8,
  /** Longest accepted medicine name after cleaning (the register route bound). */
  maxNameChars: 128,
  /** Candidates returned per mention by the name resolver. */
  maxCandidates: 8,
  /** Upper bound of pair lookups for `maxMedicines`. */
  maxPairs: 28,
  /** Alert rows returned by one review; the rest is reported as truncated. */
  maxAlerts: 40,
  /** Total characters of verbatim Thesaurus passages kept in one review. */
  maxAlertChars: 20_000,
} as const;

export const PRESCRIPTION_REVIEW_DISCLAIMER =
  "Prescription review is a documentation aid over the ANSM Thesaurus of drug interactions " +
  "(September 2023 edition), a foreign institutional reference that supplements the " +
  "Algerian SmPC and never replaces it. It does not validate or correct a prescription.";

export const PRESCRIPTION_REVIEW_ABSENCE_NOTICE =
  "Absence of a listed interaction is not evidence that the combination is safe: it may " +
  "reflect missing data, and the SmPC remains the reference. Never present 'not listed' as " +
  "'no risk'. A pair that could not be checked is unknown, not clear.";

export type PrescriptionIssueCode =
  | "empty"
  | "too_long"
  | "too_many_lines"
  | "too_many_medicines"
  | "no_medicines"
  | "identifier_in_line";

/** Why a pasted text was not reviewed at all. */
export interface PrescriptionIssue {
  readonly code: PrescriptionIssueCode;
  readonly message: string;
  /** The bound that was exceeded, when the issue is a bound. */
  readonly limit: number | null;
}

/** One medicine line read from the pasted text. */
export interface PrescriptionMention {
  /** Zero-based position in the reviewed list. */
  readonly index: number;
  /** One-based physical line in the pasted text. */
  readonly line: number;
  /** The cleaned line the review read. */
  readonly raw: string;
  /** The name handed to the resolver, strength included. */
  readonly name: string;
  /** First strength token parsed from the name, e.g. `500 mg`. */
  readonly strength: string | null;
  /** Administration instruction kept for display, e.g. `1 comprimé 3x/jour`. */
  readonly dosage: string | null;
}

/** One name the resolver returned, with the register fields it matched. */
export interface PrescriptionCandidate {
  readonly id: string;
  readonly kind: string;
  readonly label: string;
  readonly matchBasis: string;
  /** Damerau-Levenshtein distance for a fuzzy match; null otherwise. */
  readonly editDistance: number | null;
  readonly rank: number;
  readonly registrationNumber: string | null;
  readonly dosage: string | null;
  readonly form: string | null;
  readonly registrationStatus: string | null;
  readonly dci: string | null;
}

export type PrescriptionResolutionVerdict = "resolved" | "ambiguous" | "not_found";

/** The resolver's answer for one mention. Ambiguity is kept, never collapsed. */
export interface PrescriptionResolution {
  readonly mentionIndex: number;
  readonly query: string;
  readonly verdict: PrescriptionResolutionVerdict;
  /**
   * The Thesaurus-usable name, set only when exactly one candidate resolved
   * and its name is known. Null means the pair must not be checked.
   */
  readonly interactionName: string | null;
  readonly candidates: readonly PrescriptionCandidate[];
  /** Near misses reported by the resolver as a risk signal. */
  readonly nearMatches: readonly PrescriptionCandidate[];
  readonly truncated: boolean;
}

export type PrescriptionPairStatus = "checked" | "skipped" | "failed";

export type PrescriptionPairSkipReason =
  | "truncated_medicine"
  | "unresolved_medicine"
  | "ambiguous_medicine"
  | "no_thesaurus_name"
  | "same_medicine"
  | "duplicate_pair";

/** One unordered pair of mentions and what happened to it. */
export interface PrescriptionPair {
  /** Zero-based position in the pair list; `PrescriptionAlert.pairIndex` points here. */
  readonly index: number;
  /** Mention indices. */
  readonly a: number;
  readonly b: number;
  readonly thesaurusA: string | null;
  readonly thesaurusB: string | null;
  readonly status: PrescriptionPairStatus;
  readonly skipReason: PrescriptionPairSkipReason | null;
  /** Rows matching the lookup, before the page limit. */
  readonly total: number;
  readonly truncated: boolean;
  readonly noListedInteraction: boolean;
  /** Why the lookup failed; never read as "no interaction". */
  readonly error: string | null;
}

/** One Thesaurus row, carrying the exact passage and its provenance. */
export interface PrescriptionAlert {
  readonly pairIndex: number;
  /** Mention indices of the pair that produced this row. */
  readonly a: number;
  readonly b: number;
  readonly pairKey: string;
  readonly aLabel: string;
  readonly bLabel: string;
  readonly severity: string;
  readonly severityRank: number;
  readonly severityLabels: readonly string[];
  /** The exact Thesaurus passage, verbatim; null when the row states none. */
  readonly passage: string | null;
  /** Source PDF page(s) of the passage; empty when unattributed. */
  readonly sourcePages: readonly number[];
  readonly sourceId: string;
  readonly sourceUrl: string;
  readonly edition: string;
  readonly medicineIds: readonly string[];
}

/** A text that passed the bounds and was reviewed. */
export interface PrescriptionReviewOk {
  readonly ok: true;
  readonly version: string;
  readonly mentions: readonly PrescriptionMention[];
  readonly resolutions: readonly PrescriptionResolution[];
  readonly pairs: readonly PrescriptionPair[];
  readonly alerts: readonly PrescriptionAlert[];
  readonly checkedPairs: number;
  readonly skippedPairs: number;
  readonly failedPairs: number;
  /** Checked pairs where the Thesaurus listed nothing. Never a clearance. */
  readonly pairsWithoutListedInteraction: number;
  /** True when the alert count or passage budget dropped rows. */
  readonly alertsTruncated: boolean;
  readonly truncated: boolean;
  readonly disclaimer: string;
  readonly absenceNotice: string;
}

/** A text rejected by the bounds; nothing was resolved or checked. */
export interface PrescriptionReviewRejected {
  readonly ok: false;
  readonly version: string;
  readonly issues: readonly PrescriptionIssue[];
  /** Mentions parsed before rejection, for the caller to show and correct. */
  readonly mentions: readonly PrescriptionMention[];
}

export type PrescriptionReviewResult = PrescriptionReviewOk | PrescriptionReviewRejected;
