/**
 * Deterministic citation precision and coverage proxy.
 *
 * The benchmark answers cite evidence with `[E#]` markers. Two different
 * properties are measured, and they are never collapsed into one number:
 *
 * - citation precision: of the markers the answer wrote, how many cite a
 *   passage that lexically supports the claim they follow.
 * - citation coverage: of the claims that should carry a citation (a stated
 *   gold fact, or a claim that draws on the supplied evidence), how many have
 *   at least one supporting marker.
 *
 * "Support" here is a lexical test, not entailment: a marker supports its
 * claim when the cited passage contains at least min(2, anchors) content
 * anchors of the claim (anchors are content tokens that do not occur in the
 * question) and every number-with-unit of the claim appears in the passage.
 * This under-credits paraphrase, translation and unit conversion, and it can
 * over-credit a passage that shares the subject but not the predicate. It is a
 * proxy, and `docs/generation-metrics.md` states those limits.
 */
import type { EvidencePassage } from "../dataset/schema";
import { contentTokens, scriptOf, splitClaims, tokenSet, type ClaimSpan } from "./claims";
import { extractNumbers } from "./numerical";
import { normalizeCitationMarkers } from "./grounding";
import { containsPhrase, normalize } from "./text-normalize";

export type MarkerOutcome =
  | "supported"
  | "unsupported"
  | "unverifiable"
  | "invalid"
  | "not_a_claim";

export interface CitationMarkerVerdict {
  marker: string;
  claim_index: number;
  outcome: MarkerOutcome;
  /** Claim anchors also present in the cited passage. */
  shared_anchors: string[];
  /** Numbers-with-unit stated by the claim. */
  claim_numbers: string[];
  /** Claim numbers the cited passage does not contain. */
  missing_numbers: string[];
}

export interface CitationPrecision {
  /** Claim-marker pairs, unique marker per claim. */
  markers_total: number;
  supported: number;
  unsupported: number;
  unverifiable: number;
  invalid: number;
  not_a_claim: number;
  /** supported / (supported + unsupported + invalid). */
  rate: number | null;
  /** supported / (supported + unsupported); excludes invalid markers. */
  verifiable_rate: number | null;
}

export interface CitationCoverage {
  expected_facts_total: number;
  /** Facts the answer states, per the same normalized matcher as the rubric. */
  expected_facts_stated: number;
  /** Stated facts whose claim carries a supporting marker. */
  expected_facts_cited: number;
  /** expected_facts_cited / expected_facts_stated. */
  fact_rate: number | null;
  /** Factual claims that draw on the supplied evidence or state a gold fact. */
  citable_claims: number;
  cited_claims: number;
  /** cited_claims / citable_claims. */
  claim_rate: number | null;
}

export interface CitationCompletenessResult {
  /** False for the raw arm, which was given no evidence to cite. */
  applicable: boolean;
  claims: ClaimSpan[];
  markers: CitationMarkerVerdict[];
  precision: CitationPrecision;
  coverage: CitationCoverage;
}

export interface CitationCompletenessInput {
  answer: string;
  question: string;
  evidence: readonly EvidencePassage[];
  expectedFacts: readonly string[];
}

function numberKeys(text: string): string[] {
  return extractNumbers(text).map((n) => `${n.unit}:${n.value}`);
}

function stripCitations(text: string): string {
  return normalizeCitationMarkers(text).replace(/\[E[0-9]{1,2}\]/g, " ");
}

const REFUSAL_PATTERN =
  /^(?:je ne (?:peux|suis|sais) pas|je n'ai pas|i (?:cannot|can't|can not|am not able|don't|do not)|no (?:evidence|information)|aucune (?:preuve|information|donnee)|not enough|il n'y a pas)/;

function wordCount(text: string): number {
  return (text.match(/[A-Za-z\u00C0-\u024F]+|[\u0600-\u06FF]+/g) ?? []).length;
}

function isFactualClaim(claim: string, expectedFacts: readonly string[]): boolean {
  const body = stripCitations(claim);
  if (expectedFacts.some((fact) => containsPhrase(body, fact))) return true;
  if (extractNumbers(body).length > 0) return true;
  if (REFUSAL_PATTERN.test(normalize(body))) return false;
  if (wordCount(body) < 2) return false;
  if (scriptOf(body) !== "latin") return true;
  return contentTokens(body).length >= 1;
}

function emptyPrecision(): CitationPrecision {
  return {
    markers_total: 0,
    supported: 0,
    unsupported: 0,
    unverifiable: 0,
    invalid: 0,
    not_a_claim: 0,
    rate: null,
    verifiable_rate: null,
  };
}

function emptyCoverage(expectedFacts: readonly string[]): CitationCoverage {
  return {
    expected_facts_total: expectedFacts.length,
    expected_facts_stated: 0,
    expected_facts_cited: 0,
    fact_rate: null,
    citable_claims: 0,
    cited_claims: 0,
    claim_rate: null,
  };
}

export function computeCitationCompleteness(
  input: CitationCompletenessInput,
): CitationCompletenessResult {
  const applicable = input.evidence.length > 0;
  const claims = splitClaims(input.answer);
  const supplied = new Map(
    input.evidence.map((passage) => [passage.evidence_id, passage] as const),
  );
  const questionTokens = tokenSet(input.question);
  const evidenceTokens = new Set<string>();
  const evidenceNumbers = new Set<string>();
  for (const passage of input.evidence) {
    for (const token of contentTokens(passage.text)) evidenceTokens.add(token);
    for (const key of numberKeys(passage.text)) evidenceNumbers.add(key);
  }

  const markers: CitationMarkerVerdict[] = [];
  for (const claim of claims) {
    const body = stripCitations(claim.text);
    const claimNumbers = numberKeys(body);
    for (const marker of claim.citations) {
      const passage = supplied.get(marker);
      if (!passage) {
        markers.push({
          marker,
          claim_index: claim.index,
          outcome: "invalid",
          shared_anchors: [],
          claim_numbers: claimNumbers,
          missing_numbers: [],
        });
        continue;
      }
      if (!isFactualClaim(claim.text, input.expectedFacts)) {
        markers.push({
          marker,
          claim_index: claim.index,
          outcome: "not_a_claim",
          shared_anchors: [],
          claim_numbers: claimNumbers,
          missing_numbers: [],
        });
        continue;
      }
      if (scriptOf(body) !== "latin") {
        markers.push({
          marker,
          claim_index: claim.index,
          outcome: "unverifiable",
          shared_anchors: [],
          claim_numbers: claimNumbers,
          missing_numbers: [],
        });
        continue;
      }
      const passageTokens = tokenSet(passage.text);
      const passageNumbers = new Set(numberKeys(passage.text));
      const anchors = contentTokens(body).filter((token) => !questionTokens.has(token));
      const shared = [...new Set(anchors)].filter((token) => passageTokens.has(token));
      const missingNumbers = claimNumbers.filter((key) => !passageNumbers.has(key));
      const required = Math.min(2, new Set(anchors).size);
      const supported = required > 0 && shared.length >= required && missingNumbers.length === 0;
      markers.push({
        marker,
        claim_index: claim.index,
        outcome: supported ? "supported" : "unsupported",
        shared_anchors: shared,
        claim_numbers: claimNumbers,
        missing_numbers: missingNumbers,
      });
    }
  }

  const precision = emptyPrecision();
  precision.markers_total = markers.length;
  for (const marker of markers) {
    if (marker.outcome === "supported") precision.supported += 1;
    else if (marker.outcome === "unsupported") precision.unsupported += 1;
    else if (marker.outcome === "unverifiable") precision.unverifiable += 1;
    else if (marker.outcome === "invalid") precision.invalid += 1;
    else precision.not_a_claim += 1;
  }
  const strictDenominator = precision.supported + precision.unsupported + precision.invalid;
  if (strictDenominator > 0) precision.rate = precision.supported / strictDenominator;
  const verifiableDenominator = precision.supported + precision.unsupported;
  if (verifiableDenominator > 0)
    precision.verifiable_rate = precision.supported / verifiableDenominator;
  if (!applicable) {
    precision.rate = null;
    precision.verifiable_rate = null;
  }

  const coverage = emptyCoverage(input.expectedFacts);
  const supportedClaims = new Set(
    markers.filter((marker) => marker.outcome === "supported").map((marker) => marker.claim_index),
  );
  if (!applicable) {
    return { applicable, claims, markers, precision, coverage };
  }
  for (const fact of input.expectedFacts) {
    if (!containsPhrase(input.answer, fact)) continue;
    coverage.expected_facts_stated += 1;
    const matching = claims.filter((claim) => containsPhrase(claim.text, fact));
    const candidates = matching.length > 0 ? matching : claims;
    if (candidates.some((claim) => supportedClaims.has(claim.index))) {
      coverage.expected_facts_cited += 1;
    }
  }
  if (coverage.expected_facts_stated > 0) {
    coverage.fact_rate = coverage.expected_facts_cited / coverage.expected_facts_stated;
  }

  for (const claim of claims) {
    const body = stripCitations(claim.text);
    if (!isFactualClaim(claim.text, input.expectedFacts)) continue;
    const drawsOnEvidence =
      input.expectedFacts.some((fact) => containsPhrase(body, fact)) ||
      contentTokens(body).some((token) => evidenceTokens.has(token)) ||
      numberKeys(body).some((key) => evidenceNumbers.has(key));
    if (!drawsOnEvidence) continue;
    coverage.citable_claims += 1;
    if (supportedClaims.has(claim.index)) coverage.cited_claims += 1;
  }
  if (coverage.citable_claims > 0) {
    coverage.claim_rate = coverage.cited_claims / coverage.citable_claims;
  }

  return { applicable, claims, markers, precision, coverage };
}
