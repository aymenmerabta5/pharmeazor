/**
 * Deterministic conclusions and verdict assignment for the reasoning
 * engine (R-13, with R-01, R-02, R-11, R-12 and R-07 composed in).
 *
 * The verdict vocabulary is the twelve labels adopted by Person 1 on
 * 2026-12-04 (V-01…V-12, `docs/reasoning-evaluation.md:94-107`), quoted
 * as-is in `REASONING_VERDICTS`. No thirteenth label exists, no confidence
 * score gates a verdict, and no threshold is defined; none is introduced
 * here either: the REASONING-RULES.md UNDEFINED register records that no
 * confidence threshold is defined (§5).
 *
 * This module is pure, deterministic code. It performs no text analysis,
 * calls no model, and reads no clock or random source, so the same input
 * always produces the same conclusion. The LLM's role in the approved
 * design is to *explain* a verdict after code assigns it; explanation
 * generation is out of scope here because citation validation (R-09,
 * R-10) and the runtime evidence-bundle contract are not implemented. The
 * LLM never determines the verdict (G-07).
 *
 * The conclusion is assigned from three validated inputs, computed up
 * front so the trace is always complete and uncertainty is never hidden:
 *
 * - the candidate reasoning path, validated by `validateReasoningPath`
 *   (R-07, which enforces G-01, G-05, R-04, R-05 and G-09);
 * - an optional absence check over the published graph, run by
 *   `detectMissingReasoningEvidence` (R-11);
 * - the asserted claims with their evidence, audited by
 *   `auditReasoningEvidenceClaims` (R-08 provenance, R-12 conflicts).
 *
 * Verdict precedence, fixed and explicit:
 *
 * 1. nothing supplied → abstention;
 * 2. a path failure with an adopted verdict (V-08, V-09, V-11, V-03)
 *    → that verdict (R-07);
 * 3. a path failure without an adopted verdict (structural record
 *    defect) → abstention, failure retained in the trace;
 * 4. an absence verdict V-03 (R-02, requires the build identity R-02
 *    names as a required input) or V-08 (R-11) → that verdict; an
 *    undecidable absence check (missing entity, unverifiable lifecycle,
 *    missing build count) → abstention;
 * 5. a verified conflict → V-07 (R-12), both claims kept, no winner;
 * 6. a disagreement blocked by incomplete provenance → abstention, the
 *    conflict review retained (U-04);
 * 7. every claim excluded by the publication gate → V-08 (R-11); a
 *    basis mixing excluded and usable claims → abstention, because the
 *    adopted V-08 definition says "the only candidate path fails the
 *    gate";
 * 8. any claim with missing, incomplete or unverifiable evidence →
 *    abstention (R-13: the system abstains when the evidence is
 *    insufficient; U-04: the twelve labels contain no insufficiency
 *    label, so `verdict` is `null` and the issues are kept);
 * 9. complete claims without a validated path → abstention (R-01
 *    requires a complete published path);
 * 10. a valid path plus complete claims and no conflict → V-01
 *     `supported` (R-01).
 *
 * Labels that no implemented rule can derive are never emitted:
 * V-02 needs the truncation contract (U-01), V-04/V-05 need the ambiguity
 * behaviour (U-02), V-06 needs R-14, V-10 needs the query-pattern
 * classification layer; V-12 is the output validator's fallback reason
 * (R-09/R-10), not a conclusion verdict.
 * Abstention itself is required behaviour (`AGENTS.md:71`); it carries
 * `verdict: null` because no abstention label was adopted (U-04).
 *
 * The preserved `input` in the conclusion is the caller's own submission,
 * kept unchanged for traceability. The derived surface — verdict,
 * message, issues and counts — never carries unpublished properties: a
 * gate exclusion reports only the filtered count, exactly as R-11
 * requires.
 */

import {
  auditReasoningEvidenceClaims,
  detectMissingReasoningEvidence,
  type EvidenceAuditResult,
  type EvidenceClaimInput,
  type MissingEvidenceDetection,
  type MissingEvidenceDetectionInput,
  type ReasoningReasonCode,
} from "./evidence-audit";
import type {
  ReasoningGraphPath,
  ReasoningPathFailure,
  ReasoningPathValidation,
} from "./path-validation";
import { validateReasoningPath } from "./path-validation";

/**
 * The twelve verdict labels adopted as-is from
 * `docs/reasoning-evaluation.md:94-107`. The order is the V-01…V-12 order.
 * Nothing outside this list may be emitted as a verdict.
 */
export const REASONING_VERDICTS = [
  "supported",
  "supported_truncated",
  "not_recorded",
  "ambiguous_entity",
  "ambiguous_dossier",
  "multi_membership",
  "conflict",
  "excluded_unpublished",
  "disallowed_relationship",
  "no_meaningful_path",
  "unsupported_depth",
  "invalid_citation",
] as const;

export type ReasoningVerdict = (typeof REASONING_VERDICTS)[number];

/** The adopted ids V-01…V-12, in the same order as `REASONING_VERDICTS`. */
export const REASONING_VERDICT_IDS = [
  "V-01",
  "V-02",
  "V-03",
  "V-04",
  "V-05",
  "V-06",
  "V-07",
  "V-08",
  "V-09",
  "V-10",
  "V-11",
  "V-12",
] as const;

export type ReasoningVerdictId = (typeof REASONING_VERDICT_IDS)[number];

function verdictIdOf(verdict: ReasoningVerdict): ReasoningVerdictId {
  const index = REASONING_VERDICTS.indexOf(verdict);
  return REASONING_VERDICT_IDS[index];
}

/**
 * The verdict labels this engine can assign. Every other adopted label
 * lacks an implemented derivation path and is documented as not emitted.
 */
export type ReasoningConclusionVerdict = Extract<
  ReasoningVerdict,
  | "supported"
  | "not_recorded"
  | "conflict"
  | "excluded_unpublished"
  | "disallowed_relationship"
  | "unsupported_depth"
>;

/** The rule whose conditions assigned the verdict. */
export type ReasoningConclusionRule = "R-01" | "R-02" | "R-07" | "R-11" | "R-12" | "R-13";

export interface ReasoningConclusionInput {
  /** Carried in the trace only; the engine performs no text analysis. */
  readonly question?: string;
  /** The candidate register path (R-07 validates it). */
  readonly path?: ReasoningGraphPath;
  /**
   * The asserted claims with their evidence. R-01 requires at least one
   * complete claim for a supported conclusion.
   */
  readonly claims: readonly EvidenceClaimInput[];
  /** Optional absence check over the published graph (R-02/R-11). */
  readonly absence?: MissingEvidenceDetectionInput;
}

export interface ReasoningConclusion {
  /** The adopted verdict, or `null` for an abstention (U-04). */
  readonly verdict: ReasoningConclusionVerdict | null;
  /** The adopted id (V-01…V-12), or `null` for an abstention. */
  readonly verdictId: ReasoningVerdictId | null;
  /** True when the system abstains because no adopted verdict applies. */
  readonly abstained: boolean;
  /** The adopted reason code (RC-01…RC-04) when one applies. */
  readonly reasonCode: ReasoningReasonCode | null;
  /** The rule whose conditions assigned the verdict. */
  readonly appliedRule: ReasoningConclusionRule;
  readonly message: string;
  readonly question: string | null;
  /** Full path validation (R-07), or `null` when no path was supplied. */
  readonly pathValidation: ReasoningPathValidation | null;
  /** Full absence detection (R-11), or `null` when none was supplied. */
  readonly absence: MissingEvidenceDetection | null;
  /** Full evidence audit (R-08/R-12) with every claim and conflict. */
  readonly evidence: EvidenceAuditResult;
  /** The original input, unchanged. */
  readonly input: ReasoningConclusionInput;
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/**
 * Map a path failure to its adopted reason code. RC-03 is the gate,
 * RC-04 the allowlist, RC-02 a populated type whose path does not exist.
 * Depth and structural failures have no adopted reason code.
 */
function pathReasonCode(failure: ReasoningPathFailure): ReasoningReasonCode | null {
  if (failure.code === "filtered_by_publication_gate") return "filtered_by_publication_gate";
  if (failure.code === "edge_type_not_allowed") return "edge_type_not_allowed";
  if (failure.code === "edge_not_present") return "edge_not_present";
  return null;
}

function conclude(
  input: ReasoningConclusionInput,
  parts: {
    readonly pathValidation: ReasoningPathValidation | null;
    readonly absence: MissingEvidenceDetection | null;
    readonly evidence: EvidenceAuditResult;
  },
  verdict: ReasoningConclusionVerdict,
  appliedRule: ReasoningConclusionRule,
  message: string,
  options: {
    readonly reasonCode?: ReasoningReasonCode | null;
  } = {},
): ReasoningConclusion {
  return {
    verdict,
    verdictId: verdictIdOf(verdict),
    abstained: false,
    reasonCode: options.reasonCode ?? null,
    appliedRule,
    message,
    question: nonEmpty(input.question) ? input.question : null,
    pathValidation: parts.pathValidation,
    absence: parts.absence,
    evidence: parts.evidence,
    input,
  };
}

function abstain(
  input: ReasoningConclusionInput,
  parts: {
    readonly pathValidation: ReasoningPathValidation | null;
    readonly absence: MissingEvidenceDetection | null;
    readonly evidence: EvidenceAuditResult;
  },
  message: string,
): ReasoningConclusion {
  return {
    verdict: null,
    verdictId: null,
    abstained: true,
    reasonCode: null,
    appliedRule: "R-13",
    message,
    question: nonEmpty(input.question) ? input.question : null,
    pathValidation: parts.pathValidation,
    absence: parts.absence,
    evidence: parts.evidence,
    input,
  };
}

function absenceBuildIdentity(absence: MissingEvidenceDetection): boolean {
  return nonEmpty(absence.build?.buildId) && nonEmpty(absence.build?.artifactSha256);
}

/**
 * Assign a deterministic conclusion (R-13).
 *
 * All three validations run before any verdict is assigned, so the trace
 * is complete even when an early rule decides the verdict. The function
 * is pure: two runs over the same input produce identical conclusions.
 */
export function evaluateReasoningConclusion(input: ReasoningConclusionInput): ReasoningConclusion {
  const parts = {
    pathValidation: input.path === undefined ? null : validateReasoningPath(input.path),
    absence: input.absence === undefined ? null : detectMissingReasoningEvidence(input.absence),
    evidence: auditReasoningEvidenceClaims(input.claims),
  };

  // 1. Nothing to evaluate.
  if (parts.pathValidation === null && parts.absence === null && input.claims.length === 0) {
    return abstain(
      input,
      parts,
      "No reasoning path, absence check or asserted claim was supplied; there is nothing to conclude.",
    );
  }

  // 2-3. Path validity (R-07).
  if (parts.pathValidation !== null && !parts.pathValidation.valid) {
    const failure = parts.pathValidation.failure;
    if (failure !== null && failure.verdict !== null) {
      return conclude(input, parts, failure.verdict, "R-07", failure.message, {
        reasonCode: pathReasonCode(failure),
      });
    }
    return abstain(
      input,
      parts,
      "The submitted reasoning path is not valid and no adopted verdict label covers the failure; the first failing clause is retained in the trace.",
    );
  }

  // 4. Absence over the published graph (R-02/R-11).
  if (parts.absence !== null) {
    const absence = parts.absence;
    if (absence.verdict === "not_recorded") {
      if (!absenceBuildIdentity(absence)) {
        return abstain(
          input,
          parts,
          "The absence proof is missing the graph build identity, which R-02 names as a required input; absence is not concluded without it.",
        );
      }
      return conclude(
        input,
        parts,
        "not_recorded",
        "R-02",
        `The requested ${absence.request.edgeType} fact is not recorded in the published graph. Absence is not a negative fact; the reason code and build identity are retained in the trace.`,
        { reasonCode: absence.reasonCode },
      );
    }
    if (absence.verdict === "excluded_unpublished") {
      return conclude(
        input,
        parts,
        "excluded_unpublished",
        "R-11",
        `The only candidate for the requested ${absence.request.edgeType} fact fails the published gate. Only the filtered count (${absence.filteredCount}) is reported.`,
        { reasonCode: absence.reasonCode },
      );
    }
    if (!absence.found) {
      const first = absence.issues[0]?.code ?? "no issue recorded";
      return abstain(
        input,
        parts,
        `The absence check could not decide (${first}); no adopted verdict covers an undecidable absence, and the check's issues are retained in the trace.`,
      );
    }
  }

  // 5-8. Claimed evidence (R-12, R-11 gate, R-13 sufficiency).
  const claims = parts.evidence.claims;
  if (claims.length === 0) {
    const recorded =
      parts.absence?.found === true
        ? "the requested edge is recorded in the published graph, but no asserted claim was supplied, so no verdict label applies"
        : "no asserted claim was supplied, so no verdict label applies";
    return abstain(input, parts, `Nothing to conclude: ${recorded}.`);
  }

  if (parts.evidence.conflicts.length > 0) {
    return conclude(
      input,
      parts,
      "conflict",
      "R-12",
      `Published claims disagree (${parts.evidence.counts.conflicts} conflict(s)). Every claim is reported with its source and provenance; no winner was selected.`,
    );
  }

  if (parts.evidence.blockedConflicts.length > 0) {
    return abstain(
      input,
      parts,
      "Published claims disagree but the R-08/R-12 evidence requirements are not met, so no conflict verdict is assigned; the disagreement is retained as a conflict review in the trace.",
    );
  }

  const excluded = claims.filter((claim) => claim.verdict === "excluded_unpublished");
  if (excluded.length > 0) {
    if (excluded.length === claims.length) {
      return conclude(
        input,
        parts,
        "excluded_unpublished",
        "R-11",
        "Every asserted claim fails the published gate. Only the exclusion is reported; no unpublished content is served.",
        { reasonCode: "filtered_by_publication_gate" },
      );
    }
    return abstain(
      input,
      parts,
      "The asserted basis mixes a gate-excluded claim with usable claims; the adopted V-08 definition covers only a basis whose candidates all fail the gate, so no verdict is assigned.",
    );
  }

  const insufficient = claims.filter((claim) => claim.status !== "complete");
  if (insufficient.length > 0) {
    const codes = [...new Set(parts.evidence.issues.map((issue) => issue.code))].sort();
    return abstain(
      input,
      parts,
      `The evidence is insufficient (${codes.join(", ")}); the system abstains and the issues are retained in the trace.`,
    );
  }

  // 9. R-01 requires a complete published path.
  if (parts.pathValidation === null || !parts.pathValidation.valid) {
    return abstain(
      input,
      parts,
      "No validated reasoning path was supplied; R-01 assigns supported only for a complete published path, so the complete claims cannot be concluded.",
    );
  }

  // 10. R-01.
  return conclude(
    input,
    parts,
    "supported",
    "R-01",
    "The asserted claims are supported by a complete published path within the approved allowlist and depth, with verified provenance.",
  );
}
