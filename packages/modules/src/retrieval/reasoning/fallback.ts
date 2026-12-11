import { createHash } from "node:crypto";

import type { ReasoningPayload, ReasoningVerdict } from "@repo/contracts";

import { allEvidenceBlockers, hasVerifiedEvidence } from "./evidence";
import { conflictSummary, reasoningTracePath, verifiedCitations } from "./output";
import type { ReasoningResult, ValidatedEvidenceBundle } from "./types";
import { canonicalHttpUrls } from "./url";
import { sha256 } from "../hash";

/**
 * Deterministic fallback.
 *
 * Everything here is derived from verified bundle items and validator output.
 * Rejected model prose, quotes from unverified evidence, and model-supplied
 * URLs are never copied into the fallback.
 */

export type ReasoningFallbackReason =
  | "model_unavailable"
  | "model_timeout"
  | "model_failure"
  | "invalid_structure"
  | "invalid_citation"
  | "invalid_source_url"
  | "unsupported_relationship"
  | "conflict_not_reported"
  | "verdict_override"
  | "unsupported_claim"
  | "unsupported_numeric_claim"
  | "unsafe_markup"
  | "deterministic_abstention"
  | "conclusion_unavailable"
  | "no_verified_evidence"
  | "evidence_too_large"
  | "evidence_unavailable"
  | "graph_unavailable";

const REASON_TEXT: Readonly<Record<ReasoningFallbackReason, string>> = {
  model_unavailable: "The explanation model is not configured.",
  model_timeout: "The explanation model timed out.",
  model_failure: "The explanation model failed.",
  invalid_structure: "The explanation did not match the required structured response.",
  invalid_citation: "The explanation cited evidence that is not in the verified bundle.",
  invalid_source_url: "The explanation supplied a source URL that is not in the verified bundle.",
  unsupported_relationship: "The explanation asserted a relationship that is not a verified edge.",
  conflict_not_reported: "The explanation did not report a verified conflict.",
  verdict_override: "The explanation tried to replace the deterministic verdict.",
  unsupported_claim: "The explanation made a claim the verified bundle cannot support.",
  unsupported_numeric_claim:
    "The explanation introduced a number that is not in the verified evidence.",
  unsafe_markup: "The explanation contained unsafe markup.",
  deterministic_abstention:
    "The deterministic rule engine abstained because the evidence does not support a conclusion.",
  conclusion_unavailable:
    "The deterministic rule engine could not produce a conclusion from the available graph identity.",
  no_verified_evidence: "No evidence passed lifecycle and snapshot validation.",
  evidence_too_large: "The verified evidence bundle was too large for a safe explanation prompt.",
  evidence_unavailable: "The verified evidence bundle could not be loaded.",
  graph_unavailable: "The knowledge graph is not configured for this deployment.",
};

const MODEL_REJECTION_REASONS = new Set<ReasoningFallbackReason>([
  "invalid_structure",
  "invalid_citation",
  "invalid_source_url",
  "unsupported_relationship",
  "conflict_not_reported",
  "verdict_override",
  "unsupported_claim",
  "unsupported_numeric_claim",
  "unsafe_markup",
]);

const MAX_LINES = 12;

function redactedValue(value: string): string {
  return `redacted_${sha256(value).slice(0, 12)}`;
}

function claimLines(bundle: ValidatedEvidenceBundle): string[] {
  const lines: string[] = [];
  for (const entry of bundle.claims) {
    if (entry.status !== "verified") continue;
    const claim = entry.item;
    lines.push(
      `- [${claim.bundleId}] ${claim.subjectId} ${claim.field}: ${claim.value} ` +
        `(source ${claim.sourceId}, authority ${claim.authorityLevel}, row ${claim.rowReference}).`,
    );
    if (lines.length >= MAX_LINES) break;
  }
  return lines;
}

function edgeLines(bundle: ValidatedEvidenceBundle): string[] {
  const lines: string[] = [];
  for (const entry of bundle.facts) {
    if (entry.status !== "verified" || entry.item.kind !== "edge") continue;
    lines.push(
      `- [${entry.item.bundleId}] ${entry.item.type}: ${entry.item.from} -> ${entry.item.to}.`,
    );
    if (lines.length >= MAX_LINES) break;
  }
  return lines;
}

function nodeLines(bundle: ValidatedEvidenceBundle): string[] {
  const lines: string[] = [];
  for (const entry of bundle.facts) {
    if (entry.status !== "verified" || entry.item.kind !== "node") continue;
    const node = entry.item;
    const label =
      (typeof node.properties.brand === "string" && node.properties.brand.trim()) ||
      (typeof node.properties.name === "string" && node.properties.name.trim()) ||
      (typeof node.properties.label === "string" && node.properties.label.trim()) ||
      node.label;
    lines.push(`- [${node.bundleId}] ${node.label}: ${label} (${node.graphId}).`);
    if (lines.length >= MAX_LINES) break;
  }
  return lines;
}

function textLines(bundle: ValidatedEvidenceBundle): string[] {
  const lines: string[] = [];
  for (const entry of bundle.textEvidence) {
    if (entry.status !== "verified") continue;
    lines.push(`- [${entry.item.bundleId}] "${entry.item.quote}"`);
    if (lines.length >= 3) break;
  }
  return lines;
}

function evidenceSummary(bundle: ValidatedEvidenceBundle): string[] {
  const lines = [
    ...claimLines(bundle),
    ...edgeLines(bundle),
    ...nodeLines(bundle),
    ...textLines(bundle),
  ];
  return lines.slice(0, MAX_LINES);
}

function blockerSummary(bundle: ValidatedEvidenceBundle): string[] {
  const codes = [...new Set(allEvidenceBlockers(bundle).map((entry) => entry.code))].sort();
  if (codes.length === 0) return [];
  return [`- Validation blockers: ${codes.join(", ")}.`];
}

function conflictAnswer(bundle: ValidatedEvidenceBundle): string | null {
  if (bundle.conflicts.length === 0) return null;
  const sections = bundle.conflicts.map((conflict) => {
    const claims = conflict.values
      .map(
        (claim) =>
          `- ${claim.sourceId} states "${claim.value}" (authority ${claim.authorityLevel}, row ${claim.rowReference}, claim ${claim.claimBundleId}).`,
      )
      .join("\n");
    return (
      `The verified sources disagree about ${conflict.field} for ${conflict.subjectId}. ` +
      "No source is selected as the winner.\n\n" +
      claims
    );
  });
  return sections.join("\n\n");
}

function sourceUrls(bundle: ValidatedEvidenceBundle, citationIds: ReadonlySet<string>): string[] {
  const allowed = new Set(bundle.allowedSourceUrls);
  const values: string[] = [];
  for (const entry of bundle.claims) {
    if (
      entry.status === "verified" &&
      citationIds.has(entry.item.bundleId) &&
      entry.item.sourceUrl
    ) {
      values.push(entry.item.sourceUrl);
    }
  }
  for (const entry of bundle.textEvidence) {
    if (entry.status === "verified" && citationIds.has(entry.item.bundleId)) {
      values.push(...entry.item.sourceUrls);
    }
  }
  return canonicalHttpUrls(values).filter((url) => allowed.has(url));
}

function diagnostics(
  bundle: ValidatedEvidenceBundle,
  invalidCitations: readonly string[],
  invalidSourceUrls: readonly string[],
  invalidRelationships: readonly string[],
): ReasoningPayload["diagnostics"] {
  return {
    verifiedFacts: bundle.facts.filter((entry) => entry.status === "verified").length,
    unverifiedFacts: bundle.facts.filter((entry) => entry.status !== "verified").length,
    verifiedTextEvidence: bundle.textEvidence.filter((entry) => entry.status === "verified").length,
    unverifiedTextEvidence: bundle.textEvidence.filter((entry) => entry.status !== "verified")
      .length,
    verifiedClaims: bundle.claims.filter((entry) => entry.status === "verified").length,
    unverifiedClaims: bundle.claims.filter((entry) => entry.status !== "verified").length,
    blockers: [...new Set(allEvidenceBlockers(bundle).map((entry) => entry.code))]
      .sort()
      .slice(0, 60),
    invalidCitations: [...new Set(invalidCitations)].slice(0, 80).map(redactedValue),
    invalidSourceUrls: [...new Set(invalidSourceUrls)].slice(0, 80).map(redactedValue),
    invalidRelationships: [...new Set(invalidRelationships)].slice(0, 80).map(redactedValue),
  };
}

export interface ReasoningFallbackInput {
  readonly bundle: ValidatedEvidenceBundle;
  readonly reason: ReasoningFallbackReason;
  readonly invalidCitations?: readonly string[];
  readonly invalidSourceUrls?: readonly string[];
  readonly invalidRelationships?: readonly string[];
  /** Deterministic verdict that must survive even when no item is verified. */
  readonly verdict?: ReasoningVerdict;
}

export function deterministicReasoningFallback(input: ReasoningFallbackInput): ReasoningResult {
  const { bundle, reason } = input;
  const invalidCitations = input.invalidCitations ?? [];
  const invalidSourceUrls = input.invalidSourceUrls ?? [];
  const invalidRelationships = input.invalidRelationships ?? [];
  const conclusion = bundle.conclusion ?? null;
  const conclusionText = conclusion
    ? `Deterministic rule ${conclusion.appliedRule} assigned ${
        conclusion.verdict ?? "an abstention"
      }${conclusion.reasonCode ? ` (${conclusion.reasonCode})` : ""}.`
    : "";
  const conflict = conflictAnswer(bundle);
  const summary = conflict ? [] : evidenceSummary(bundle);
  const blockers =
    summary.length > 0 || reason === "no_verified_evidence" ? blockerSummary(bundle) : [];
  const reasonText = REASON_TEXT[reason];
  const rejected = [
    invalidCitations.length > 0
      ? `Rejected ${invalidCitations.length} citation(s) that were not in the verified bundle.`
      : "",
    invalidSourceUrls.length > 0
      ? `Rejected ${invalidSourceUrls.length} source URL(s) that were not in the verified bundle.`
      : "",
    invalidRelationships.length > 0
      ? `Rejected ${invalidRelationships.length} relationship(s) that were not exact verified edges.`
      : "",
  ].filter(Boolean);

  const answerParts = [
    MODEL_REJECTION_REASONS.has(reason)
      ? `${reasonText} The rejected model prose is not shown.`
      : reasonText,
    conflict,
    conclusionText,
    summary.length > 0 ? ["Verified evidence:", ...summary].join("\n") : "",
    blockers.join("\n"),
    rejected.length > 0 ? rejected.join(" ") : "",
  ].filter(Boolean);

  const explanationParts = [
    "This is a deterministic evidence summary.",
    conclusionText,
    MODEL_REJECTION_REASONS.has(reason) ? "The rejected model answer is not shown." : "",
    conflict
      ? "The conflict is preserved exactly as found; no authority precedence or vote was applied."
      : "",
    summary.length > 0
      ? "Only items that passed the published lifecycle and identity checks are listed."
      : "No evidence item passed the published lifecycle and identity checks, so no conclusion is offered.",
    rejected.length > 0 ? rejected.join(" ") : "",
  ].filter(Boolean);

  const citations = verifiedCitations(bundle).slice(0, 40);
  const requiredConflictIds = new Set(
    bundle.conflicts.flatMap((conflictEntry) => conflictEntry.claimBundleIds),
  );
  const citationIds = new Set(citations.map((citation) => citation.bundleId));
  for (const required of requiredConflictIds) {
    if (citationIds.has(required)) continue;
    const citation = verifiedCitations(bundle).find((entry) => entry.bundleId === required);
    if (citation) {
      citations.push(citation);
      citationIds.add(required);
    }
  }

  const limitations = [
    ...new Set([
      ...bundle.limitations,
      `Fallback reason: ${reason}.`,
      ...(conclusionText ? [conclusionText] : []),
      ...allEvidenceBlockers(bundle).map((entry) => entry.code),
    ]),
  ]
    .slice(0, 30)
    .map((entry) => entry.slice(0, 2_000));

  const fallbackBundleId =
    bundle.bundleId.trim() ||
    `bundle:${createHash("sha256")
      .update(bundle.question || "missing", "utf8")
      .digest("hex")
      .slice(0, 24)}`;

  return {
    validated: true,
    bundleId: fallbackBundleId,
    verdict:
      input.verdict ??
      conclusion?.verdict ??
      (hasVerifiedEvidence(bundle) ? bundle.verdict : "insufficient_evidence"),
    answer: answerParts.join("\n\n").slice(0, 8_000),
    explanation: explanationParts.join(" ").slice(0, 8_000),
    citations: citations.slice(0, 80),
    sourceUrls: sourceUrls(bundle, citationIds).slice(0, 40),
    limitations,
    conflict: conflictSummary(bundle),
    path: reasoningTracePath(conclusion?.pathValidation),
    confidence: "low",
    source: "fallback",
    fallbackReason: reason,
    truncated: bundle.truncated,
    diagnostics: diagnostics(bundle, invalidCitations, invalidSourceUrls, invalidRelationships),
  };
}
