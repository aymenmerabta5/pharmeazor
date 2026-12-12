/**
 * Bounded prescription review.
 *
 * Three deterministic steps, in order:
 *
 * 1. parse the pasted text into bounded mentions (`parsePrescription`);
 * 2. resolve every mention with the register name resolver, keeping ambiguity
 *    visible instead of choosing a presentation;
 * 3. check every unordered pair of resolved mentions in the ANSM Thesaurus.
 *
 * The ports keep it framework-free: the agent tool supplies register rows and
 * the Thesaurus client, a test supplies fakes. A pair that was not checked is
 * never reported as clear - it is skipped with a reason or failed with an
 * error, and the absence notice travels with every result.
 */

import {
  PRESCRIPTION_LIMITS,
  PRESCRIPTION_REVIEW_ABSENCE_NOTICE,
  PRESCRIPTION_REVIEW_DISCLAIMER,
  PRESCRIPTION_REVIEW_VERSION,
  type PrescriptionAlert,
  type PrescriptionCandidate,
  type PrescriptionMention,
  type PrescriptionPair,
  type PrescriptionPairSkipReason,
  type PrescriptionResolution,
  type PrescriptionReviewResult,
} from "@repo/contracts";

import {
  resolveMedicineName,
  type NameIndexEntry,
  type NameResolutionCandidate,
} from "../kg/name-resolution";
import { parsePrescription } from "./parse";

/** Register fields shown beside a candidate so ambiguity is actionable. */
export interface PrescriptionCandidateDetail {
  readonly registrationNumber?: string;
  readonly dosage?: string;
  readonly form?: string;
  readonly registrationStatus?: string;
  readonly dci?: string;
}

/** What one mention's register lookup produced. */
export interface PrescriptionResolutionSource {
  readonly entries: readonly NameIndexEntry[];
  /** True when the register page itself was bounded. */
  readonly truncated?: boolean;
  /** The Thesaurus-usable name for a candidate, or null when none is known. */
  thesaurusName(candidate: NameResolutionCandidate): string | null;
  describe?(candidate: NameResolutionCandidate): PrescriptionCandidateDetail | null;
}

/** One Thesaurus row as the review needs it; the wire entry satisfies it. */
export interface PrescriptionInteractionEntry {
  readonly pairKey: string;
  readonly a: string;
  readonly b: string;
  readonly severity: string;
  readonly severityRank: number;
  readonly severityLabels: readonly string[];
  readonly riskText: string | null;
  readonly sourcePages: readonly number[];
  readonly sourceId: string;
  readonly sourceUrl: string;
  readonly edition: string;
  readonly medicineIds: readonly string[];
}

export interface PrescriptionInteractionLookup {
  readonly a: string;
  readonly b?: string;
  readonly limit?: number;
}

export interface PrescriptionInteractionResult {
  readonly a: string;
  readonly b: string | null;
  readonly interactions: readonly PrescriptionInteractionEntry[];
  readonly total: number;
  readonly truncated: boolean;
  readonly noListedInteraction: boolean;
  readonly disclaimer: string;
  readonly absenceNotice: string;
}

/**
 * The subset of `InteractionService` the review calls. The application's
 * service and the agent tool's client both satisfy it structurally.
 */
export interface PrescriptionInteractionService {
  lookup(request: PrescriptionInteractionLookup): Promise<PrescriptionInteractionResult>;
}

export interface PrescriptionReviewDependencies {
  readonly resolve: (
    mention: PrescriptionMention,
  ) => PrescriptionResolutionSource | Promise<PrescriptionResolutionSource>;
  readonly interactions: PrescriptionInteractionService;
}

/** Accent-, case- and space-insensitive key, matching the Thesaurus folding. */
function foldName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toUpperCase()
    .replace(/\s+/gu, " ")
    .trim();
}

/**
 * Mentions as they may leave the review. The parser already limits `raw` to
 * the dosage-instruction span; this re-applies the same bound here so a
 * tool result can never carry the full pasted line, whatever the parser
 * returns internally.
 */
function publicMentions(mentions: readonly PrescriptionMention[]): readonly PrescriptionMention[] {
  return mentions.map((mention) => ({ ...mention, raw: mention.dosage ?? "" }));
}

function pairKey(left: string, right: string): string {
  const [low, high] = [foldName(left), foldName(right)].sort();
  return `${low}|${high}`;
}

function toCandidate(
  candidate: NameResolutionCandidate,
  source: PrescriptionResolutionSource,
): PrescriptionCandidate {
  const detail = source.describe?.(candidate) ?? null;
  return {
    id: candidate.id,
    kind: candidate.kind,
    label: candidate.label,
    matchBasis: candidate.matchBasis,
    editDistance: candidate.editDistance,
    rank: candidate.rank,
    registrationNumber: detail?.registrationNumber ?? null,
    dosage: detail?.dosage ?? null,
    form: detail?.form ?? null,
    registrationStatus: detail?.registrationStatus ?? null,
    dci: detail?.dci ?? null,
  };
}

interface ResolvedMention {
  readonly resolution: PrescriptionResolution;
  readonly interactionName: string | null;
}

async function resolveMention(
  mention: PrescriptionMention,
  dependencies: PrescriptionReviewDependencies,
): Promise<ResolvedMention> {
  const source = await dependencies.resolve(mention);
  const resolution = resolveMedicineName(mention.name, source.entries, {
    kinds: ["product", "substance", "class"],
    // A prescription is not a search box: a fuzzy hit is a guess at someone's
    // medicine, so only exact stages may resolve here. A typo is `not_found`,
    // never a silently chosen near match.
    fuzzy: false,
    limit: PRESCRIPTION_LIMITS.maxCandidates,
  });
  // A bounded register page may be missing the row that would have made this
  // ambiguous. A candidate from it needs confirmation, so no pair is checked.
  const unique =
    resolution.verdict === "resolved" && source.truncated !== true
      ? (resolution.candidates[0] ?? null)
      : null;
  const interactionName = unique ? source.thesaurusName(unique) : null;
  return {
    interactionName,
    resolution: {
      mentionIndex: mention.index,
      query: mention.name,
      verdict: resolution.verdict,
      interactionName,
      candidates: resolution.candidates.map((candidate) => toCandidate(candidate, source)),
      nearMatches: resolution.nearMatches.map((candidate) => toCandidate(candidate, source)),
      truncated: resolution.truncated || source.truncated === true,
    },
  };
}

function skipReasonFor(resolution: PrescriptionResolution): PrescriptionPairSkipReason | null {
  if (resolution.truncated) return "truncated_medicine";
  if (resolution.verdict === "ambiguous") return "ambiguous_medicine";
  if (resolution.verdict === "not_found") return "unresolved_medicine";
  if (resolution.interactionName === null) return "no_thesaurus_name";
  return null;
}

function alertRows(
  pairIndex: number,
  a: number,
  b: number,
  entries: readonly PrescriptionInteractionEntry[],
): PrescriptionAlert[] {
  return entries.map((entry) => ({
    pairIndex,
    a,
    b,
    pairKey: entry.pairKey,
    aLabel: entry.a,
    bLabel: entry.b,
    severity: entry.severity,
    severityRank: entry.severityRank,
    severityLabels: entry.severityLabels,
    passage: entry.riskText,
    sourcePages: entry.sourcePages,
    sourceId: entry.sourceId,
    sourceUrl: entry.sourceUrl,
    edition: entry.edition,
    medicineIds: entry.medicineIds,
  }));
}

/**
 * Review one pasted prescription.
 *
 * Sequential on purpose: the interaction route is one signed request per pair,
 * and a bounded list (at most 28 pairs) does not need concurrency that would
 * make a failure harder to attribute.
 */
export async function reviewPrescription(
  text: string,
  dependencies: PrescriptionReviewDependencies,
): Promise<PrescriptionReviewResult> {
  const parsed = parsePrescription(text);
  if (!parsed.ok) {
    return {
      ok: false,
      version: PRESCRIPTION_REVIEW_VERSION,
      issues: parsed.issues,
      mentions: publicMentions(parsed.mentions),
    };
  }

  const resolved: ResolvedMention[] = [];
  for (const mention of parsed.mentions) {
    resolved.push(await resolveMention(mention, dependencies));
  }

  const pairs: PrescriptionPair[] = [];
  const alerts: PrescriptionAlert[] = [];
  const seenPairs = new Map<string, number>();
  let alertsTruncated = false;
  let alertChars = 0;

  for (let left = 0; left < resolved.length; left += 1) {
    for (let right = left + 1; right < resolved.length; right += 1) {
      const a = resolved[left]!;
      const b = resolved[right]!;
      const index = pairs.length;
      const thesaurusA = a.interactionName;
      const thesaurusB = b.interactionName;
      const skip = skipReasonFor(a.resolution) ?? skipReasonFor(b.resolution);

      if (skip !== null) {
        pairs.push({
          index,
          a: left,
          b: right,
          thesaurusA,
          thesaurusB,
          status: "skipped",
          skipReason: skip,
          total: 0,
          truncated: false,
          noListedInteraction: false,
          error: null,
        });
        continue;
      }

      if (thesaurusA === null || thesaurusB === null) {
        pairs.push({
          index,
          a: left,
          b: right,
          thesaurusA,
          thesaurusB,
          status: "skipped",
          skipReason: "no_thesaurus_name",
          total: 0,
          truncated: false,
          noListedInteraction: false,
          error: null,
        });
        continue;
      }

      if (foldName(thesaurusA) === foldName(thesaurusB)) {
        pairs.push({
          index,
          a: left,
          b: right,
          thesaurusA,
          thesaurusB,
          status: "skipped",
          skipReason: "same_medicine",
          total: 0,
          truncated: false,
          noListedInteraction: false,
          error: null,
        });
        continue;
      }

      const key = pairKey(thesaurusA, thesaurusB);
      if (seenPairs.has(key)) {
        pairs.push({
          index,
          a: left,
          b: right,
          thesaurusA,
          thesaurusB,
          status: "skipped",
          skipReason: "duplicate_pair",
          total: 0,
          truncated: false,
          noListedInteraction: false,
          error: null,
        });
        continue;
      }
      seenPairs.set(key, index);

      try {
        const result = await dependencies.interactions.lookup({
          a: thesaurusA,
          b: thesaurusB,
          limit: 25,
        });
        const rows = alertRows(index, left, right, result.interactions);
        const kept: PrescriptionAlert[] = [];
        for (const row of rows) {
          if (alerts.length + kept.length >= PRESCRIPTION_LIMITS.maxAlerts) {
            alertsTruncated = true;
            break;
          }
          const passageChars = row.passage?.length ?? 0;
          if (alertChars + passageChars > PRESCRIPTION_LIMITS.maxAlertChars) {
            alertsTruncated = true;
            continue;
          }
          kept.push(row);
          alertChars += passageChars;
        }
        const pair: PrescriptionPair = {
          index,
          a: left,
          b: right,
          thesaurusA,
          thesaurusB,
          status: "checked",
          skipReason: null,
          total: result.total,
          truncated: result.truncated || kept.length < rows.length,
          noListedInteraction: result.noListedInteraction,
          error: null,
        };
        pairs.push(pair);
        alerts.push(...kept);
      } catch (cause) {
        pairs.push({
          index,
          a: left,
          b: right,
          thesaurusA,
          thesaurusB,
          status: "failed",
          skipReason: null,
          total: 0,
          truncated: false,
          noListedInteraction: false,
          error: cause instanceof Error ? cause.message : String(cause),
        });
      }
    }
  }

  const checked = pairs.filter((pair) => pair.status === "checked");
  return {
    ok: true,
    version: PRESCRIPTION_REVIEW_VERSION,
    mentions: publicMentions(parsed.mentions),
    resolutions: resolved.map((entry) => entry.resolution),
    pairs,
    alerts,
    checkedPairs: checked.length,
    skippedPairs: pairs.filter((pair) => pair.status === "skipped").length,
    failedPairs: pairs.filter((pair) => pair.status === "failed").length,
    pairsWithoutListedInteraction: checked.filter((pair) => pair.noListedInteraction).length,
    alertsTruncated,
    truncated:
      alertsTruncated ||
      resolved.some((entry) => entry.resolution.truncated) ||
      checked.some((pair) => pair.truncated),
    disclaimer: PRESCRIPTION_REVIEW_DISCLAIMER,
    absenceNotice: PRESCRIPTION_REVIEW_ABSENCE_NOTICE,
  };
}
