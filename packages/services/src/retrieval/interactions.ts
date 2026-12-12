/**
 * The ANSM Thesaurus of drug interactions as a lookup surface.
 *
 * This is the deterministic counterpart of the SmPC interaction sections: the
 * Thesaurus states a pair and one of four constraint levels, while a leaflet
 * states prose. Both are needed. The Thesaurus is a *foreign institutional*
 * reference (authority level 3): it supplements the Algerian SmPC and never
 * replaces it, and the response always carries that boundary.
 *
 * The second rule is the safety rule from the project brief: an absent
 * interaction is never evidence of safety. `noListedInteraction` is therefore
 * reported together with `absenceNotice`, never as reassurance.
 */

import type { InteractionEntry, InteractionLookupInput, InteractionPage } from "./contracts";
import type { InteractionPort } from "./ports";

export const INTERACTION_DISCLAIMER =
  "ANSM Thesaurus of drug interactions (September 2023 edition): a foreign " +
  "institutional reference that supplements the Algerian SmPC and never replaces it. " +
  "Always check the Algerian product information for the registered product.";

export const INTERACTION_ABSENCE_NOTICE =
  "Absence of a listed interaction is not evidence that the combination is safe: it may " +
  "reflect missing data, and the SmPC remains the reference. Never present 'not listed' " +
  "as 'no risk'.";

export const INTERACTION_LIMITS = {
  maxQueryChars: 128,
  minQueryChars: 2,
  defaultLimit: 10,
  maxLimit: 25,
} as const;

export interface InteractionLookupRequest {
  readonly a: string;
  /** Omit to list every interaction involving `a`. */
  readonly b?: string;
  readonly limit?: number;
}

export interface InteractionLookupResult {
  readonly a: string;
  readonly b: string | null;
  readonly interactions: readonly InteractionEntry[];
  /** Rows matching the lookup, before the page limit. */
  readonly total: number;
  readonly truncated: boolean;
  /** True when the Thesaurus listed nothing for this lookup. */
  readonly noListedInteraction: boolean;
  readonly disclaimer: string;
  readonly absenceNotice: string;
}

export interface InteractionService {
  lookup(request: InteractionLookupRequest): Promise<InteractionLookupResult>;
}

export interface InteractionServiceDependencies {
  readonly interactions: InteractionPort;
  readonly warn?: (message: string, detail?: unknown) => void;
}

export interface InteractionErrorShape {
  readonly code: "INTERACTION_INVALID_REQUEST" | "INTERACTION_UNAVAILABLE";
  readonly message: string;
}

export class InteractionError extends Error implements InteractionErrorShape {
  readonly code: InteractionErrorShape["code"];

  constructor(code: InteractionErrorShape["code"], message: string) {
    super(message);
    this.name = "InteractionError";
    this.code = code;
  }
}

export function isInteractionError(value: unknown): value is InteractionError {
  return value instanceof InteractionError;
}

/**
 * Fold a name for matching: strip accents, uppercase, collapse whitespace.
 * The Thesaurus mixes accented and unaccented spellings (`IBUPROFÈNE` and
 * `ibuprofene`), and a lookup must not depend on which one the caller typed.
 */
export function foldInteractionText(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeName(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new InteractionError("INTERACTION_INVALID_REQUEST", `${field} must be a string`);
  }
  const collapsed = value.trim().replace(/\s+/g, " ");
  if (collapsed.length < INTERACTION_LIMITS.minQueryChars) {
    throw new InteractionError(
      "INTERACTION_INVALID_REQUEST",
      `${field} must be at least ${INTERACTION_LIMITS.minQueryChars} characters`,
    );
  }
  if (collapsed.length > INTERACTION_LIMITS.maxQueryChars) {
    throw new InteractionError(
      "INTERACTION_INVALID_REQUEST",
      `${field} must be at most ${INTERACTION_LIMITS.maxQueryChars} characters`,
    );
  }
  return foldInteractionText(collapsed);
}

function normalizeLimit(value: number | undefined): number {
  if (value === undefined) return INTERACTION_LIMITS.defaultLimit;
  if (!Number.isInteger(value) || value < 1 || value > INTERACTION_LIMITS.maxLimit) {
    throw new InteractionError(
      "INTERACTION_INVALID_REQUEST",
      `limit must be an integer between 1 and ${INTERACTION_LIMITS.maxLimit}`,
    );
  }
  return value;
}

export function normalizeInteractionRequest(
  request: InteractionLookupRequest,
): InteractionLookupInput {
  const aNorm = normalizeName(request.a, "a");
  const bNorm = request.b === undefined ? null : normalizeName(request.b, "b");
  if (bNorm !== null && bNorm === aNorm) {
    throw new InteractionError(
      "INTERACTION_INVALID_REQUEST",
      "a and b must name two different medicines",
    );
  }
  return { aNorm, bNorm, limit: normalizeLimit(request.limit) };
}

export function createInteractionService(
  dependencies: InteractionServiceDependencies,
): InteractionService {
  return {
    async lookup(request) {
      const input = normalizeInteractionRequest(request);
      let page: InteractionPage;
      try {
        page = await dependencies.interactions.lookupInteractions(input);
      } catch (cause) {
        if (isInteractionError(cause)) throw cause;
        dependencies.warn?.("Interaction lookup failed", cause);
        throw new InteractionError(
          "INTERACTION_UNAVAILABLE",
          "The interaction table is unavailable. Do not answer from memory.",
        );
      }
      return {
        a: input.aNorm,
        b: input.bNorm,
        interactions: page.entries,
        total: page.total,
        truncated: page.truncated,
        noListedInteraction: page.entries.length === 0,
        disclaimer: INTERACTION_DISCLAIMER,
        absenceNotice: INTERACTION_ABSENCE_NOTICE,
      };
    },
  };
}

/**
 * Deterministic SmPC (§4.5) stance classification, to set beside the
 * Thesaurus row — never instead of it.
 *
 * The Thesaurus and an SmPC can list the same pair at different constraint
 * levels, or one can list it while the other is silent; the ANSM itself
 * notes the Thesaurus may carry interactions an SmPC does not mention, and
 * the reverse. This module only makes that disagreement visible: it classifies
 * retrieved interaction-section passages by keyword into the four ANSM ranks
 * and reports whether the strongest SmPC stance disagrees with the strongest
 * Thesaurus rank. It never downgrades or replaces a Thesaurus row, and an
 * unchecked corpus is reported as unchecked (`smpcChecked: false`,
 * `smpcDisagreesWithThesaurus: null`), never as agreement.
 *
 * The classifier is deliberately narrow and deterministic, so its failure
 * modes are known: a keyword for a different pair naming one of these
 * medicines in the same passage, a negated or hypothetical mention, and
 * non-French/English wording can all misclassify. A simple
 * "pas/non/not + keyword" guard covers the common
 * negation, but the quoted passage remains the evidence and this flag is
 * machine-assisted only — it is not a clinician validation.
 */

export const SMPC_NOT_CHECKED_NOTICE =
  "SmPC interaction passages were not checked (corpus search unavailable, or no second " +
  "medicine was given): smpcChecked is false and no agreement or disagreement with the " +
  "Thesaurus is claimed. Report the Thesaurus rows exactly as returned.";

export const SMPC_CLASSIFIER_LIMITS_NOTICE =
  "The SmPC stance is a deterministic keyword classification over retrieved interaction-" +
  "section passages (contre-indiqué / ne pas associer = rank 1, déconseillé / éviter = 2, " +
  "précaution / surveillance / ajuster = 3, pair mention only = 4, no pair mention = none). " +
  "When no sentence names both medicines, only a keyword sentence that also names at least " +
  "one of the pair can set the stance, so a keyword belonging to another pair that shares " +
  "one medicine can still mislead. It can also misread negation or hypotheticals, and it " +
  "covers French and English wording only. Quote the cited SmPC passage; the flag is not " +
  "a clinician validation and never replaces the Thesaurus level.";

export type SmpcInteractionStance =
  | "contraindicated"
  | "discouraged"
  | "precaution"
  | "mention"
  | "none";

export interface SmpcInteractionStanceAssessment {
  readonly stance: SmpcInteractionStance;
  /** ANSM-style rank 1 (strongest) to 4; `null` for `none`. */
  readonly rank: 1 | 2 | 3 | 4 | null;
  readonly matchedKeywords: readonly string[];
  readonly pairMentioned: boolean;
  /**
   * `pair_sentence`: a sentence naming both medicines carried the stance.
   * `pair_passage`: both names occur in the passage but not one sentence; only a
   * keyword sentence naming at least one of the pair may set the stance.
   * `passage`: no pair was supplied, the whole passage was classified.
   * `none`: the pair is not mentioned.
   */
  readonly basis: "pair_sentence" | "pair_passage" | "passage" | "none";
  /** Folded excerpt the stance was read from; `null` when there is none. */
  readonly excerpt: string | null;
}

const SMPC_TIER_PATTERNS: readonly {
  readonly stance: SmpcInteractionStance;
  readonly rank: 1 | 2 | 3;
  readonly keywords: readonly { readonly label: string; readonly pattern: RegExp }[];
}[] = [
  {
    stance: "contraindicated",
    rank: 1,
    keywords: [
      { label: "contre-indique", pattern: /CONTRE[- ]INDIQUE/ },
      { label: "contre-indication", pattern: /CONTRE[- ]INDICATION/ },
      { label: "ne pas associer", pattern: /NE (?:FAUT )?PAS ASSOCIER/ },
      { label: "ne doit pas etre associe", pattern: /NE DOIT PAS ETRE ASSOCIE/ },
      { label: "association interdite", pattern: /ASSOCIATION INTERDITE/ },
      { label: "contraindicated", pattern: /CONTRAINDICATED/ },
      { label: "do not co-administer", pattern: /DO NOT CO[- ]ADMINISTER/ },
      {
        label: "must not be co-administered",
        pattern: /MUST NOT BE (CO[- ]ADMINISTERED|USED CONCOMITANTLY|ADMINISTERED CONCOMITANTLY)/,
      },
    ],
  },
  {
    stance: "discouraged",
    rank: 2,
    keywords: [
      { label: "deconseille", pattern: /DECONSEILLE/ },
      { label: "eviter", pattern: /EVITER/ },
      { label: "non recommande", pattern: /NON RECOMMANDE/ },
      { label: "not recommended", pattern: /NOT RECOMMENDED/ },
      { label: "should be avoided", pattern: /SHOULD BE AVOIDED/ },
      {
        label: "avoid concomitant",
        pattern: /AVOID (CONCOMITANT|CO[- ]ADMINISTRATION|COMBINATION)/,
      },
    ],
  },
  {
    stance: "precaution",
    rank: 3,
    keywords: [
      { label: "precaution", pattern: /PRECAUTION/ },
      { label: "surveillance", pattern: /SURVEILLANCE|SURVEILLER/ },
      { label: "ajuster", pattern: /AJUSTER|AJUSTEMENT|ADAPTATION POSOLOGIQUE/ },
      { label: "prudence", pattern: /PRUDENCE/ },
      { label: "caution", pattern: /CAUTION/ },
      { label: "monitor", pattern: /MONITOR/ },
      {
        label: "dose adjustment",
        pattern: /DOSE ADJUSTMENT|ADJUST THE DOSE|DOSE SHOULD BE ADJUSTED|DOSE MUST BE ADJUSTED/,
      },
    ],
  },
];

function hasUnnegatedMatch(folded: string, pattern: RegExp): boolean {
  const global = new RegExp(pattern.source, "g");
  for (const match of folded.matchAll(global)) {
    const before = folded.slice(Math.max(0, match.index - 20), match.index);
    // "pas contre-indiqué" / "not contraindicated" state the opposite of the
    // keyword; a keyword directly behind pas/non/not is not a stance.
    if (/[\s(](PAS|NON|NOT)\s*$/.test(before)) continue;
    return true;
  }
  return false;
}

function stanceExcerpt(text: string, focus: readonly string[]): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  let index = -1;
  for (const term of focus) {
    if (!term) continue;
    const found = trimmed.indexOf(term);
    if (found >= 0 && (index < 0 || found < index)) index = found;
  }
  if (index < 0) return trimmed.slice(0, 320);
  const start = Math.max(0, index - 80);
  return trimmed.slice(start, start + 320).trim();
}

/**
 * Classify one SmPC interaction passage. With a pair, sentences naming both
 * medicines carry the stance (`pair_sentence`). When no sentence names both,
 * only sentences that carry a stance keyword AND name at least one of the
 * pair may classify it (`pair_passage` fallback) — a keyword aimed at another
 * interactant in the same §4.5 list, in a sentence naming neither medicine,
 * never classifies this pair; if no such sentence exists the pair is a bare
 * mention (rank 4) rather than a whole-passage classification. Without a
 * pair, the passage is classified as a whole and a bare "interaction"
 * mention is rank 4.
 */
export function classifySmpcInteractionStance(
  text: string | null | undefined,
  pair?: { readonly a?: string | null; readonly b?: string | null },
): SmpcInteractionStanceAssessment {
  const folded = foldInteractionText(text ?? "");
  const aFold = pair?.a ? foldInteractionText(pair.a) : "";
  const bFold = pair?.b ? foldInteractionText(pair.b) : "";
  const hasPair = aFold.length > 0 && bFold.length > 0;

  let evaluated = folded;
  let basis: SmpcInteractionStanceAssessment["basis"] = folded ? "passage" : "none";
  let pairMentioned = false;

  if (hasPair) {
    if (!folded.includes(aFold) || !folded.includes(bFold)) {
      return {
        stance: "none",
        rank: null,
        matchedKeywords: [],
        pairMentioned: false,
        basis: "none",
        excerpt: null,
      };
    }
    pairMentioned = true;
    const sentences = folded.split(/(?<=[.!?;])\s+/).filter((sentence) => sentence.length > 0);
    const pairSentences = sentences.filter(
      (sentence) => sentence.includes(aFold) && sentence.includes(bFold),
    );
    if (pairSentences.length > 0) {
      evaluated = pairSentences.join(" ");
      basis = "pair_sentence";
    } else {
      basis = "pair_passage";
      const candidateSentences = sentences.filter((sentence) => {
        if (!sentence.includes(aFold) && !sentence.includes(bFold)) return false;
        return SMPC_TIER_PATTERNS.some((tier) =>
          tier.keywords.some((keyword) => hasUnnegatedMatch(sentence, keyword.pattern)),
        );
      });
      if (candidateSentences.length === 0) {
        return {
          stance: "mention",
          rank: 4,
          matchedKeywords: [],
          pairMentioned,
          basis,
          excerpt: stanceExcerpt(folded, [aFold, bFold]),
        };
      }
      evaluated = candidateSentences.join(" ");
    }
  } else {
    pairMentioned = /INTERACTION/.test(folded);
  }

  for (const tier of SMPC_TIER_PATTERNS) {
    const matched = tier.keywords
      .filter((keyword) => hasUnnegatedMatch(evaluated, keyword.pattern))
      .map((keyword) => keyword.label);
    if (matched.length > 0) {
      return {
        stance: tier.stance,
        rank: tier.rank,
        matchedKeywords: matched,
        pairMentioned,
        basis,
        excerpt: stanceExcerpt(evaluated, [aFold, bFold]),
      };
    }
  }

  if (pairMentioned) {
    return {
      stance: "mention",
      rank: 4,
      matchedKeywords: [],
      pairMentioned,
      basis,
      excerpt: stanceExcerpt(evaluated, [aFold, bFold]),
    };
  }
  return {
    stance: "none",
    rank: null,
    matchedKeywords: [],
    pairMentioned,
    basis: hasPair ? basis : "none",
    excerpt: null,
  };
}

export interface SmpcInteractionPassageInput {
  readonly chunkId?: string;
  readonly sourceId?: string;
  readonly sourceName?: string;
  readonly content?: string;
}

export interface SmpcInteractionPassageAssessment {
  readonly chunkId: string | null;
  readonly sourceId: string | null;
  readonly sourceName: string | null;
  readonly stance: SmpcInteractionStance;
  readonly rank: 1 | 2 | 3 | 4 | null;
  readonly matchedKeywords: readonly string[];
  readonly pairMentioned: boolean;
  readonly basis: SmpcInteractionStanceAssessment["basis"];
  readonly excerpt: string | null;
}

export interface SmpcInteractionAssessment {
  /** False when the corpus was not searched successfully; never agreement. */
  readonly smpcChecked: boolean;
  /** Strongest (lowest) Thesaurus rank for the pair; `null` when unlisted. */
  readonly thesaurusRank: number | null;
  /** Strongest SmPC stance among the retrieved passages; `null` unchecked. */
  readonly smpcStance: SmpcInteractionStance | null;
  readonly smpcRank: number | null;
  /**
   * True when the strongest SmPC rank and the Thesaurus rank differ
   * (including one side listing the pair while the other does not), false
   * when both agree or both are silent, `null` when unchecked.
   */
  readonly smpcDisagreesWithThesaurus: boolean | null;
  readonly passages: readonly SmpcInteractionPassageAssessment[];
  readonly basis: string;
}

function validThesaurusRank(rank: number | null): number | null {
  return rank !== null && Number.isInteger(rank) && rank >= 1 && rank <= 4 ? rank : null;
}

/** True when the two ranks name different constraint levels or coverage. */
export function interactionStanceDisagreesWithThesaurus(
  thesaurusRank: number | null,
  smpcRank: number | null,
): boolean {
  const thesaurus = validThesaurusRank(thesaurusRank);
  if (thesaurus === null || smpcRank === null) return thesaurus !== null || smpcRank !== null;
  return thesaurus !== smpcRank;
}

const STANCE_FOR_RANK: Readonly<Record<number, SmpcInteractionStance>> = {
  1: "contraindicated",
  2: "discouraged",
  3: "precaution",
  4: "mention",
};

/**
 * Combine retrieved SmPC interaction passages with the Thesaurus rank.
 *
 * `checked: false` (search failed or was not attempted) and a one-sided
 * lookup (`b: null`) both yield the unchecked assessment: no stance, no
 * disagreement claim, and no passages, so a caller cannot mistake an
 * unsearched corpus for an agreeing one. When checked, the overall stance
 * is the strongest (lowest rank) stance among the passages.
 */
export function assessSmpcInteractionPassages(input: {
  readonly passages: readonly SmpcInteractionPassageInput[];
  readonly a: string;
  readonly b: string | null;
  readonly thesaurusRank: number | null;
  readonly checked: boolean;
}): SmpcInteractionAssessment {
  const thesaurusRank = validThesaurusRank(input.thesaurusRank);
  if (!input.checked || !input.b) {
    return {
      smpcChecked: false,
      thesaurusRank,
      smpcStance: null,
      smpcRank: null,
      smpcDisagreesWithThesaurus: null,
      passages: [],
      basis: input.b ? "corpus_search_unavailable" : "no_second_medicine",
    };
  }

  const passages = input.passages.map((passage) => {
    const assessment = classifySmpcInteractionStance(passage.content, {
      a: input.a,
      b: input.b,
    });
    return {
      chunkId: passage.chunkId ?? null,
      sourceId: passage.sourceId ?? null,
      sourceName: passage.sourceName ?? null,
      stance: assessment.stance,
      rank: assessment.rank,
      matchedKeywords: assessment.matchedKeywords,
      pairMentioned: assessment.pairMentioned,
      basis: assessment.basis,
      excerpt: assessment.excerpt,
    };
  });

  const ranks = passages
    .map((passage) => passage.rank)
    .filter((rank): rank is 1 | 2 | 3 | 4 => rank !== null);
  const smpcRank = ranks.length > 0 ? Math.min(...ranks) : null;

  return {
    smpcChecked: true,
    thesaurusRank,
    smpcStance: smpcRank === null ? "none" : (STANCE_FOR_RANK[smpcRank] ?? "none"),
    smpcRank,
    smpcDisagreesWithThesaurus: interactionStanceDisagreesWithThesaurus(thesaurusRank, smpcRank),
    passages,
    basis:
      passages.length === 0
        ? "corpus_searched_no_passages"
        : `strongest_stance_among_${passages.length}_passages`,
  };
}
