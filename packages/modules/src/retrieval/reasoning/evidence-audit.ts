/**
 * Missing, incomplete and conflicting evidence detection for the reasoning
 * engine.
 *
 * Implements the approved representation rules recorded in
 * `tooling/rules/REASONING-RULES.md`:
 *
 * - R-11: an absent edge is reported as V-03 `not_recorded` with RC-01
 *   `edge_type_unpopulated` when the build emits no edge of that type, or
 *   RC-02 `edge_not_present` when the type is populated but the requested
 *   edge does not exist. When the only matching candidates carry a complete
 *   lifecycle triple that is not the published triple, the result is V-08
 *   `excluded_unpublished` with RC-03 `filtered_by_publication_gate`. Only
 *   the filtered count is reported; no unpublished property is returned. A
 *   missing or unrecognized lifecycle triple is not a publication decision:
 *   it is reported as unverifiable with `verdict: null` (U-04). A missing
 *   build edge count is likewise reported instead of being read as zero.
 * - R-12: two or more published claims that disagree (same medicine,
 *   section, claim scope and field, different values) are reported as V-07
 *   `conflict`. Every claim is kept with its source, authority level, row
 *   identity, observation state and provenance. No winner is selected
 *   (`winner: null`, `resolution: null`) and the verdict stays V-07. As the
 *   adopted R-12 qualifier anticipated, a cross-level group also records
 *   `preferredByPolicy`: the claimId of the sole claim at the lowest
 *   authority level, i.e. what the implemented precedence policy would
 *   prefer. It is a policy qualifier only — never a winner, never a
 *   resolution, and the lower-authority claim is always retained beside it.
 *   It is `null` for a same-level group, and when the lowest level is tied,
 *   because precedence ranks levels, not equals. Blocked reviews carry
 *   `preferredByPolicy: null`: an unverifiable disagreement gets no policy
 *   preference either. The implemented `findAuthorityOverlaps` helper is
 *   deliberately not reused here because it operates on retrieval chunks
 *   and returns a preferred chunk for retrieval hints; this audit ranks
 *   nothing. Only the comparability conditions are reused: a section of
 *   `""` or `"other"` is not a claim, and the claim scope comes from the
 *   caller or the `claimScopeForSource` mapping. That
 *   vocabulary is defined once in `@repo/contracts`
 *   (`retrieval-claim-scope.ts`) and shared with the retrieval authority
 *   policy, so this validator and the service never carry two versions of
 *   the rule.
 *
 * Completeness is not a threshold. An evidence item is incomplete only when
 * a required R-08 field is missing; it is unverifiable when a field exists
 * but fails its check; it is excluded only when a complete lifecycle triple
 * fails the published gate; it is missing when the claim carries no evidence
 * at all. These are validation statuses, not new verdict labels. A claim
 * with missing source, authority level or row reference is reported as
 * missing provenance, never filled in.
 *
 * A disagreement between claims where one claim fails R-08/R-12 requirements
 * is not assigned V-07. It is kept as a conflict review with the blocking
 * issues, `verdict: null` and no winner, so no conflicting evidence is
 * silently removed and no resolution is invented.
 *
 * The published reader still returns only `evidenceId`, `artifactId`, `quote`
 * and `entityId`; an adapter must select the full R-08 fields before the
 * text-span checks in `validateReasoningEvidence` can run on live rows. The
 * `:Evidence`/`HAS_EVIDENCE` lifecycle gap remains U-09.
 */

import { NON_CLAIM_SECTIONS, claimScopeForSource, type ClaimScope } from "@repo/contracts";

import { GRAPH_EDGE_TYPES, type GraphBatch, type GraphEdge, type GraphEdgeType } from "../kg/graph";
import type { GraphLifecycleFields } from "../kg/population/graph-publication";
import {
  validateReasoningEvidence,
  type ReasoningBuildIdentity,
  type ReasoningEvidenceInput,
  type ReasoningEvidenceIssue,
} from "./evidence-provenance";
import {
  checkReasoningPublication,
  reasoningPublicationTriple,
  type ReasoningPublicationStatus,
} from "./publication";

/** The four adopted reason codes (RC-01…RC-04). */
export const REASONING_REASON_CODES = [
  "edge_type_unpopulated",
  "edge_not_present",
  "filtered_by_publication_gate",
  "edge_type_not_allowed",
] as const;

export type ReasoningReasonCode = (typeof REASONING_REASON_CODES)[number];

/** Verdict labels this module is allowed to emit. */
export type EvidenceAuditVerdict = "not_recorded" | "conflict" | "excluded_unpublished";

/**
 * Validation statuses for a claim or evidence item. They describe how far
 * validation got; they are not V-01…V-12 verdict labels.
 */
export const EVIDENCE_VALIDATION_STATUSES = [
  "complete",
  "incomplete",
  "unverifiable",
  "excluded",
  "missing",
] as const;

export type EvidenceValidationStatus = (typeof EVIDENCE_VALIDATION_STATUSES)[number];

export type EvidenceAuditCategory =
  | "missing"
  | "incomplete"
  | "conflict"
  | "provenance"
  | "publication"
  | "traceability"
  | "identity"
  | "unverifiable";

export interface EvidenceAuditIssue {
  /** Stable machine-readable check name. */
  readonly code: string;
  readonly category: EvidenceAuditCategory;
  /** Status this issue contributes to its claim or evidence item. */
  readonly status: EvidenceValidationStatus;
  readonly message: string;
  readonly subject?: string;
  readonly claimId?: string;
  readonly evidenceId?: string;
  /** Required fields that are absent or unusable. */
  readonly missing: readonly string[];
  /** The adopted verdict when one applies; `null` when none is adopted. */
  readonly verdict: EvidenceAuditVerdict | null;
  /** The adopted reason code when one applies; `null` when none is adopted. */
  readonly reasonCode: ReasoningReasonCode | null;
  /** Number of candidates removed by the publication gate. */
  readonly filteredCount: number;
}

export interface EvidenceSourceFields {
  readonly sourceId?: string;
  readonly sourceName?: string;
  readonly authorityLevel?: number;
  readonly rowId?: string;
  readonly observedAt?: string;
}

export interface EvidenceItemInput {
  readonly evidenceId?: string;
  /**
   * Optional item-level source association. The claim source is the required
   * association; an item source is only cross-checked, never invented.
   */
  readonly source?: EvidenceSourceFields;
  readonly evidence: ReasoningEvidenceInput;
}

export interface EvidenceClaimInput {
  readonly claimId?: string;
  readonly medicineId: string;
  readonly sectionCode: string;
  /** The claim identity; values of different fields are not comparable. */
  readonly field: string;
  readonly value: string;
  /** Uses the implemented source mapping when omitted. */
  readonly claimScope?: ClaimScope;
  readonly source?: EvidenceSourceFields;
  readonly lifecycle?: GraphLifecycleFields;
  readonly evidence: readonly EvidenceItemInput[];
}

export interface EvidenceItemAudit {
  readonly evidenceId: string | null;
  readonly status: EvidenceValidationStatus;
  readonly issues: readonly EvidenceAuditIssue[];
  /** The item-level source association, unchanged; `null` when absent. */
  readonly source: EvidenceSourceFields | null;
  /** The original item, unchanged. */
  readonly input: EvidenceItemInput;
}

export interface EvidenceClaimAudit {
  readonly claimId: string | null;
  /** Completeness of the claim and its attached evidence. */
  readonly status: EvidenceValidationStatus;
  /** Claim-level issues only; item issues stay on the item. */
  readonly issues: readonly EvidenceAuditIssue[];
  readonly evidence: readonly EvidenceItemAudit[];
  /** The claim source association, unchanged; `null` when absent. */
  readonly source: EvidenceSourceFields | null;
  /** `conflict` when the claim participates in a verified V-07 conflict. */
  readonly verdict: EvidenceAuditVerdict | null;
  /** Verified conflicts this claim participates in. */
  readonly conflictIds: readonly string[];
  /** Disagreements blocked by incomplete provenance; no verdict is assigned. */
  readonly conflictReviewIds: readonly string[];
  /** The original claim, unchanged. */
  readonly input: EvidenceClaimInput;
}

export interface EvidenceConflictClaim {
  readonly claimId: string | null;
  readonly value: string;
  readonly source: EvidenceSourceFields | null;
  readonly observationState: string | null;
  /** Source-observed timestamp when the claim carries one; never inferred. */
  readonly observedAt: string | null;
  readonly evidenceIds: readonly string[];
  readonly status: EvidenceValidationStatus;
  /** The original claim, unchanged. */
  readonly input: EvidenceClaimInput;
}

export interface EvidenceConflict {
  readonly conflictId: string;
  readonly medicineId: string;
  readonly sectionCode: string;
  readonly claimScope: ClaimScope;
  readonly field: string;
  /** Distinct values, sorted for stable output. Sorting is not a ranking. */
  readonly values: readonly string[];
  readonly claims: readonly EvidenceConflictClaim[];
  readonly verdict: "conflict";
  /** No winner is selected. */
  readonly winner: null;
  /** No resolution policy is applied. */
  readonly resolution: null;
  /**
   * ClaimId of the sole claim at the lowest authority level in a
   * cross-level group — what authority precedence would prefer. `null` for
   * a same-level group or a tied lowest level. A qualifier, not a winner:
   * every claim remains reported.
   */
  readonly preferredByPolicy: string | null;
  readonly message: string;
}

/**
 * A disagreement whose claims did not pass the R-08/R-12 requirements. No
 * verdict is assigned, every claim is retained with its blocking issues, and
 * no resolution is invented.
 */
export interface EvidenceConflictReview {
  readonly conflictId: string;
  readonly medicineId: string;
  readonly sectionCode: string;
  readonly claimScope: ClaimScope;
  readonly field: string;
  /** Distinct values, sorted for stable output. Sorting is not a ranking. */
  readonly values: readonly string[];
  readonly claims: readonly EvidenceConflictClaim[];
  /** No verdict is assigned. */
  readonly verdict: null;
  /** No winner is selected. */
  readonly winner: null;
  /** No resolution policy is applied. */
  readonly resolution: null;
  /** Always `null`: a blocked disagreement carries no policy preference. */
  readonly preferredByPolicy: null;
  /** The issues that blocked the V-07 verdict. */
  readonly blockers: readonly EvidenceAuditIssue[];
  readonly message: string;
}

export interface EvidenceAuditCounts {
  readonly claims: number;
  readonly evidence: number;
  readonly completeEvidence: number;
  readonly incompleteEvidence: number;
  readonly unverifiableEvidence: number;
  readonly excludedEvidence: number;
  readonly claimsMissingEvidence: number;
  readonly conflicts: number;
  /** Disagreements blocked by incomplete provenance. */
  readonly blockedConflicts: number;
}

export interface EvidenceAuditResult {
  /** True when every claim and evidence item passed validation. */
  readonly valid: boolean;
  readonly claims: readonly EvidenceClaimAudit[];
  readonly conflicts: readonly EvidenceConflict[];
  readonly blockedConflicts: readonly EvidenceConflictReview[];
  /**
   * Every claim, item, publication and blocked-conflict issue. Verified
   * conflicts are reported in `conflicts`; they are outcomes, not failures.
   */
  readonly issues: readonly EvidenceAuditIssue[];
  readonly counts: EvidenceAuditCounts;
  /** The original claim list, unchanged. */
  readonly input: readonly EvidenceClaimInput[];
}

export interface MissingEvidenceRequest {
  readonly edgeType: GraphEdgeType;
  readonly from: string;
  readonly to?: string;
}

export interface MissingEvidenceDetectionInput {
  readonly request: MissingEvidenceRequest;
  /** Records to inspect. Unpublished records are counted, never returned. */
  readonly graph: GraphBatch;
  /**
   * Edge counts from the build, used to distinguish RC-01 from RC-02. A
   * missing count is reported, never read as zero.
   */
  readonly buildEdgeCounts: Readonly<Partial<Record<GraphEdgeType, number>>>;
  readonly build?: ReasoningBuildIdentity;
}

export interface MissingEvidenceDetection {
  readonly found: boolean;
  readonly verdict: "not_recorded" | "excluded_unpublished" | null;
  readonly reasonCode: ReasoningReasonCode | null;
  /** Published matching edges, kept unchanged; empty when an endpoint fails. */
  readonly matched: readonly GraphEdge[];
  /** Matching edges with a complete but unpublished lifecycle triple. */
  readonly filteredEdgeCount: number;
  /** Requested nodes with a complete but unpublished lifecycle triple. */
  readonly filteredNodeCount: number;
  /** Total candidates removed by the published gate. */
  readonly filteredCount: number;
  /** Matching edges whose lifecycle is missing or outside the vocabulary. */
  readonly unverifiableEdgeCount: number;
  /** Requested nodes whose lifecycle is missing or outside the vocabulary. */
  readonly unverifiableNodeCount: number;
  readonly unverifiableCount: number;
  readonly issues: readonly EvidenceAuditIssue[];
  /** The original request and build identity, unchanged. */
  readonly request: MissingEvidenceRequest;
  readonly build?: ReasoningBuildIdentity;
}

const STATUS_SEVERITY: Readonly<Record<EvidenceValidationStatus, number>> = {
  complete: 0,
  unverifiable: 1,
  incomplete: 2,
  missing: 3,
  excluded: 4,
};

const CLAIM_SCOPES: readonly ClaimScope[] = ["clinical", "registration"];

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function worstStatus(statuses: readonly EvidenceValidationStatus[]): EvidenceValidationStatus {
  let worst: EvidenceValidationStatus = "complete";
  for (const status of statuses) {
    if (STATUS_SEVERITY[status] > STATUS_SEVERITY[worst]) worst = status;
  }
  return worst;
}

function auditIssue(
  code: string,
  category: EvidenceAuditCategory,
  status: EvidenceValidationStatus,
  message: string,
  options: {
    readonly subject?: string;
    readonly claimId?: string | null;
    readonly evidenceId?: string | null;
    readonly missing?: readonly string[];
    readonly verdict?: EvidenceAuditVerdict | null;
    readonly reasonCode?: ReasoningReasonCode | null;
    readonly filteredCount?: number;
  } = {},
): EvidenceAuditIssue {
  return {
    code,
    category,
    status,
    message,
    ...(options.subject === undefined ? {} : { subject: options.subject }),
    ...(options.claimId === undefined || options.claimId === null
      ? {}
      : { claimId: options.claimId }),
    ...(options.evidenceId === undefined || options.evidenceId === null
      ? {}
      : { evidenceId: options.evidenceId }),
    missing: options.missing ?? [],
    verdict: options.verdict ?? null,
    reasonCode: options.reasonCode ?? null,
    filteredCount: options.filteredCount ?? 0,
  };
}

type ClaimLifecycle = ReasoningPublicationStatus;

function lifecycleIssues(
  lifecycle: GraphLifecycleFields | undefined,
  claimId: string | null,
): {
  readonly issues: readonly EvidenceAuditIssue[];
  readonly lifecycle: ClaimLifecycle;
} {
  const check = checkReasoningPublication(lifecycle);
  if (check.status === "published") return { issues: [], lifecycle: "published" };

  if (check.status === "excluded") {
    return {
      issues: [
        auditIssue(
          "filtered_by_publication_gate",
          "publication",
          "excluded",
          `Claim is not published (${reasoningPublicationTriple()}). It is excluded from conflict detection.`,
          {
            claimId,
            verdict: "excluded_unpublished",
            reasonCode: "filtered_by_publication_gate",
            filteredCount: 1,
          },
        ),
      ],
      lifecycle: "excluded",
    };
  }

  const issues: EvidenceAuditIssue[] = [];
  if (check.missing.length > 0) {
    issues.push(
      auditIssue(
        "missing_publication_state",
        "publication",
        "unverifiable",
        "Claim has an incomplete lifecycle triple. Publication cannot be verified.",
        { claimId, missing: check.missing },
      ),
    );
  }
  if (check.invalid.length > 0) {
    issues.push(
      auditIssue(
        "invalid_publication_state",
        "publication",
        "unverifiable",
        "Claim has lifecycle values outside the kg-v1 vocabulary. Publication cannot be verified.",
        { claimId, missing: check.invalid },
      ),
    );
  }

  return { issues, lifecycle: "unverifiable" };
}

function validatorIssueStatus(issue: ReasoningEvidenceIssue): EvidenceValidationStatus {
  if (issue.code === "filtered_by_publication_gate") return "excluded";
  if (issue.code.startsWith("missing")) return "incomplete";
  return "unverifiable";
}

/**
 * The category follows the validator's own clause: publication failures are
 * publication issues, structural failures are identity issues, and every
 * R-08 field failure is a provenance issue. The status says how far
 * validation got.
 */
function validatorIssueCategory(issue: ReasoningEvidenceIssue): EvidenceAuditCategory {
  if (issue.clause === "publication") return "publication";
  if (issue.clause === "identity") return "identity";
  return "provenance";
}

function mapValidatorIssue(
  issue: ReasoningEvidenceIssue,
  claimId: string | null,
  evidenceId: string | null,
): EvidenceAuditIssue {
  const publicationFailure = issue.code === "filtered_by_publication_gate";
  return auditIssue(
    issue.code,
    validatorIssueCategory(issue),
    validatorIssueStatus(issue),
    issue.message,
    {
      ...(issue.subject === undefined ? {} : { subject: issue.subject }),
      claimId,
      evidenceId,
      missing: issue.missing,
      verdict: issue.verdict ?? (publicationFailure ? "excluded_unpublished" : null),
      reasonCode: publicationFailure ? "filtered_by_publication_gate" : null,
      filteredCount: publicationFailure ? 1 : 0,
    },
  );
}

function claimSourceIssues(
  claim: EvidenceClaimInput,
  claimId: string | null,
): EvidenceAuditIssue[] {
  const issues: EvidenceAuditIssue[] = [];
  if (!claim.source) {
    issues.push(
      auditIssue(
        "missing_claim_source",
        "provenance",
        "incomplete",
        "Claim has no source association. No default source is assumed.",
        { claimId, missing: ["source"] },
      ),
    );
    return issues;
  }

  if (!nonEmptyString(claim.source.sourceId)) {
    issues.push(
      auditIssue(
        "missing_claim_source_id",
        "provenance",
        "incomplete",
        "Claim source has no sourceId.",
        { claimId, missing: ["sourceId"] },
      ),
    );
  }

  if (!finiteNumber(claim.source.authorityLevel)) {
    issues.push(
      auditIssue(
        "missing_source_authority",
        "provenance",
        "incomplete",
        "Claim source has no numeric authorityLevel. No default authority is assumed.",
        { claimId, missing: ["authorityLevel"] },
      ),
    );
  }

  if (!nonEmptyString(claim.source.rowId)) {
    issues.push(
      auditIssue(
        "missing_source_row",
        "provenance",
        "incomplete",
        "Claim source has no row reference.",
        { claimId, missing: ["rowId"] },
      ),
    );
  }

  return issues;
}

function evidenceItemId(item: EvidenceItemInput): string | null {
  return nonEmptyString(item.evidenceId) ? item.evidenceId : null;
}

function auditEvidenceItem(
  item: EvidenceItemInput,
  claim: EvidenceClaimInput,
  claimId: string | null,
  index: number,
): EvidenceItemAudit {
  const evidenceId = evidenceItemId(item);
  const issues: EvidenceAuditIssue[] = [];

  if (!evidenceId) {
    issues.push(
      auditIssue(
        "missing_evidence_id",
        "traceability",
        "incomplete",
        `Evidence item ${index} has no evidenceId.`,
        { claimId, missing: ["evidenceId"] },
      ),
    );
  }

  const itemSourceId = nonEmptyString(item.source?.sourceId) ? item.source.sourceId : null;
  const claimSourceId = nonEmptyString(claim.source?.sourceId) ? claim.source.sourceId : null;
  if (itemSourceId !== null && claimSourceId !== null && itemSourceId !== claimSourceId) {
    issues.push(
      auditIssue(
        "evidence_source_mismatch",
        "provenance",
        "unverifiable",
        `Evidence item source ${itemSourceId} does not match the claim source ${claimSourceId}.`,
        { claimId, evidenceId, missing: ["sourceId"] },
      ),
    );
  }

  let validationInput = item.evidence;
  if (item.evidence.kind === "registry_fact") {
    const associatedSourceId = itemSourceId ?? claimSourceId;
    const evidenceSourceId = nonEmptyString(item.evidence.sourceId) ? item.evidence.sourceId : null;

    if (
      associatedSourceId !== null &&
      evidenceSourceId !== null &&
      associatedSourceId !== evidenceSourceId
    ) {
      issues.push(
        auditIssue(
          "source_association_mismatch",
          "provenance",
          "unverifiable",
          `Associated source ${associatedSourceId} does not match the registry chain source ${evidenceSourceId}.`,
          { claimId, evidenceId, missing: ["sourceId"] },
        ),
      );
    } else if (associatedSourceId !== null && evidenceSourceId === null) {
      // Validate the chain against the explicitly associated source without
      // changing the caller's input.
      validationInput = { ...item.evidence, sourceId: associatedSourceId };
    }
  }

  const validation = validateReasoningEvidence(validationInput);
  for (const validatorIssue of validation.issues) {
    issues.push(mapValidatorIssue(validatorIssue, claimId, evidenceId));
  }

  return {
    evidenceId,
    status: worstStatus(issues.map((issue) => issue.status)),
    issues,
    source: item.source ?? null,
    input: item,
  };
}

function resolveClaimScope(claim: EvidenceClaimInput): ClaimScope | null {
  if (claim.claimScope !== undefined) {
    return CLAIM_SCOPES.includes(claim.claimScope) ? claim.claimScope : null;
  }
  if (nonEmptyString(claim.source?.sourceId)) {
    return claimScopeForSource(claim.source.sourceId);
  }
  return null;
}

interface ClaimDraft {
  readonly index: number;
  readonly audit: EvidenceClaimAudit;
  readonly conflictEligible: boolean;
  /** Published and comparable, so a disagreement would be reportable. */
  readonly comparable: boolean;
  readonly scope: ClaimScope | null;
}

function auditClaim(claim: EvidenceClaimInput, index: number): ClaimDraft {
  const claimId = nonEmptyString(claim.claimId) ? claim.claimId : null;
  const issues: EvidenceAuditIssue[] = [];

  if (!claimId) {
    issues.push(
      auditIssue(
        "missing_claim_id",
        "traceability",
        "incomplete",
        `Claim ${index} has no stable claimId.`,
        { missing: ["claimId"] },
      ),
    );
  }

  const missingFields: string[] = [];
  if (!nonEmptyString(claim.medicineId)) missingFields.push("medicineId");
  if (!nonEmptyString(claim.sectionCode)) missingFields.push("sectionCode");
  if (!nonEmptyString(claim.field)) missingFields.push("field");
  if (!nonEmptyString(claim.value)) missingFields.push("value");
  if (missingFields.length > 0) {
    issues.push(
      auditIssue(
        "incomplete_claim",
        "incomplete",
        "incomplete",
        `Claim is missing required comparison fields: ${missingFields.join(", ")}.`,
        { claimId, missing: missingFields },
      ),
    );
  }

  const sourceIssues = claimSourceIssues(claim, claimId);
  issues.push(...sourceIssues);
  const sourceComplete = sourceIssues.length === 0;

  const scope = resolveClaimScope(claim);
  if (claim.claimScope !== undefined && scope === null) {
    issues.push(
      auditIssue(
        "invalid_claim_scope",
        "provenance",
        "unverifiable",
        `Claim scope ${String(claim.claimScope)} is not an approved claim scope.`,
        { claimId, missing: ["claimScope"] },
      ),
    );
  }

  const { issues: lifecycleAudit, lifecycle } = lifecycleIssues(claim.lifecycle, claimId);
  issues.push(...lifecycleAudit);

  if (claim.evidence.length === 0) {
    issues.push(
      auditIssue(
        "missing_evidence",
        "missing",
        "missing",
        "No evidence is attached to this claim. Absence of evidence is not a negative fact; use the missing-evidence detector for a graph absence proof.",
        { claimId },
      ),
    );
  }

  const evidence = claim.evidence.map((item, itemIndex) =>
    auditEvidenceItem(item, claim, claimId, itemIndex),
  );

  const status = worstStatus([
    ...issues.map((issue) => issue.status),
    ...evidence.map((item) => item.status),
    claim.evidence.length === 0 ? "missing" : "complete",
  ]);

  const evidenceComplete =
    evidence.length > 0 && evidence.every((item) => item.status === "complete");
  const comparableSection = !NON_CLAIM_SECTIONS.has(claim.sectionCode);
  const comparable =
    lifecycle === "published" && missingFields.length === 0 && scope !== null && comparableSection;
  const conflictEligible = comparable && claimId !== null && sourceComplete && evidenceComplete;

  return {
    index,
    audit: {
      claimId,
      status,
      issues,
      evidence,
      source: claim.source ?? null,
      verdict: status === "excluded" ? "excluded_unpublished" : null,
      conflictIds: [],
      conflictReviewIds: [],
      input: claim,
    },
    conflictEligible,
    comparable,
    scope,
  };
}

function conflictKey(claim: EvidenceClaimInput, scope: ClaimScope): string {
  return [claim.medicineId, claim.sectionCode, scope, claim.field].join("\u0000");
}

function conflictSubject(claim: EvidenceClaimInput, scope: ClaimScope, prefix: string): string {
  return `${prefix}${[claim.medicineId, claim.sectionCode, scope, claim.field].join(":")}`;
}

function conflictClaims(group: readonly ClaimDraft[]): EvidenceConflictClaim[] {
  return group.map((draft) => ({
    claimId: draft.audit.claimId,
    value: draft.audit.input.value,
    source: draft.audit.input.source ?? null,
    observationState: nonEmptyString(draft.audit.input.lifecycle?.observationState)
      ? draft.audit.input.lifecycle.observationState
      : null,
    observedAt: nonEmptyString(draft.audit.input.source?.observedAt)
      ? draft.audit.input.source.observedAt
      : null,
    evidenceIds: draft.audit.evidence
      .map((item) => item.evidenceId)
      .filter((id): id is string => id !== null),
    status: draft.audit.status,
    input: draft.audit.input,
  }));
}

function groupBlockers(group: readonly ClaimDraft[]): EvidenceAuditIssue[] {
  const seen = new Set<string>();
  const blockers: EvidenceAuditIssue[] = [];
  for (const draft of group) {
    for (const issue of [
      ...draft.audit.issues,
      ...draft.audit.evidence.flatMap((item) => item.issues),
    ]) {
      const key = [issue.code, issue.message, issue.claimId ?? "", issue.evidenceId ?? ""].join(
        "\u0000",
      );
      if (seen.has(key)) continue;
      seen.add(key);
      blockers.push(issue);
    }
  }
  return blockers;
}

/**
 * The R-12 `preferredByPolicy` qualifier for a verified conflict group: the
 * claimId of the sole claim at the lowest authority level, when the group
 * spans more than one level. `null` when every claim shares one level, when
 * the lowest level is tied between claims, or when that sole claim has no
 * claimId. This names a policy preference only; it selects no winner and
 * removes no claim.
 */
function preferredByPolicyFor(group: readonly ClaimDraft[]): string | null {
  const levels = new Set<number>();
  let lowest: number | null = null;
  for (const draft of group) {
    const level = draft.audit.input.source?.authorityLevel;
    if (!finiteNumber(level)) continue;
    levels.add(level);
    if (lowest === null || level < lowest) lowest = level;
  }
  if (lowest === null || levels.size < 2) return null;
  const candidates = group.filter((draft) => draft.audit.input.source?.authorityLevel === lowest);
  if (candidates.length !== 1) return null;
  return candidates[0]?.audit.claimId ?? null;
}

interface DetectedConflicts {
  readonly conflicts: readonly EvidenceConflict[];
  readonly reviews: readonly EvidenceConflictReview[];
  readonly conflictIdsByClaim: ReadonlyMap<number, readonly string[]>;
  readonly conflictReviewIdsByClaim: ReadonlyMap<number, readonly string[]>;
}

function detectConflicts(drafts: readonly ClaimDraft[]): DetectedConflicts {
  const groups = new Map<string, ClaimDraft[]>();
  for (const draft of drafts) {
    if (!draft.comparable || draft.scope === null) continue;
    const key = conflictKey(draft.audit.input, draft.scope);
    const group = groups.get(key);
    if (group) group.push(draft);
    else groups.set(key, [draft]);
  }

  const conflicts: EvidenceConflict[] = [];
  const reviews: EvidenceConflictReview[] = [];
  const conflictIdsByClaim = new Map<number, string[]>();
  const conflictReviewIdsByClaim = new Map<number, string[]>();

  for (const group of groups.values()) {
    const values = [...new Set(group.map((draft) => draft.audit.input.value))].sort();
    if (values.length < 2) continue;

    const sample = group[0];
    if (!sample || sample.scope === null) continue;
    const claim = sample.audit.input;
    const claims = conflictClaims(group);

    if (group.every((draft) => draft.conflictEligible)) {
      const conflictId = conflictSubject(claim, sample.scope, "conflict:");
      const preferredByPolicy = preferredByPolicyFor(group);
      conflicts.push({
        conflictId,
        medicineId: claim.medicineId,
        sectionCode: claim.sectionCode,
        claimScope: sample.scope,
        field: claim.field,
        values,
        claims,
        verdict: "conflict",
        winner: null,
        resolution: null,
        preferredByPolicy,
        message:
          `${claims.length} published claims disagree on ${claim.medicineId} ${claim.sectionCode}/${claim.field} (${values.join(", ")}). Every claim is reported with its source and provenance; no winner was selected.` +
          (preferredByPolicy === null
            ? ""
            : ` Authority precedence would prefer claim ${preferredByPolicy} by policy (preferredByPolicy); it is not a winner and every claim remains reported.`),
      });
      for (const draft of group) {
        const ids = conflictIdsByClaim.get(draft.index) ?? [];
        ids.push(conflictId);
        conflictIdsByClaim.set(draft.index, ids);
      }
      continue;
    }

    const reviewId = conflictSubject(claim, sample.scope, "conflict-review:");
    const blockers = groupBlockers(group);
    reviews.push({
      conflictId: reviewId,
      medicineId: claim.medicineId,
      sectionCode: claim.sectionCode,
      claimScope: sample.scope,
      field: claim.field,
      values,
      claims,
      verdict: null,
      winner: null,
      resolution: null,
      preferredByPolicy: null,
      blockers,
      message: `${claims.length} published claims disagree on ${claim.medicineId} ${claim.sectionCode}/${claim.field} (${values.join(", ")}), but the R-08/R-12 evidence requirements are not met. No conflict verdict was assigned; every claim is retained.`,
    });
    for (const draft of group) {
      const ids = conflictReviewIdsByClaim.get(draft.index) ?? [];
      ids.push(reviewId);
      conflictReviewIdsByClaim.set(draft.index, ids);
    }
  }

  conflicts.sort((left, right) => left.conflictId.localeCompare(right.conflictId));
  reviews.sort((left, right) => left.conflictId.localeCompare(right.conflictId));
  return { conflicts, reviews, conflictIdsByClaim, conflictReviewIdsByClaim };
}

/**
 * Audit a set of claims and their evidence.
 *
 * Every input is retained unchanged. Claim and item statuses are derived only
 * from the reported issues. A verified conflict keeps both claims and
 * assigns no winner; a disagreement with incomplete provenance is kept as a
 * review with its blockers instead of being dropped or resolved.
 */
export function auditReasoningEvidenceClaims(
  claims: readonly EvidenceClaimInput[],
): EvidenceAuditResult {
  const drafts = claims.map((claim, index) => auditClaim(claim, index));
  const { conflicts, reviews, conflictIdsByClaim, conflictReviewIdsByClaim } =
    detectConflicts(drafts);

  const auditedClaims: EvidenceClaimAudit[] = drafts.map((draft) => {
    const conflictIds = conflictIdsByClaim.get(draft.index) ?? [];
    const conflictReviewIds = conflictReviewIdsByClaim.get(draft.index) ?? [];
    return {
      ...draft.audit,
      conflictIds,
      conflictReviewIds,
      verdict: conflictIds.length > 0 ? "conflict" : draft.audit.verdict,
    };
  });

  const blockedConflictIssues = reviews.map((review) =>
    auditIssue("conflict_unverified", "conflict", "unverifiable", review.message, {
      subject: review.conflictId,
      claimId: review.claims[0]?.claimId ?? null,
      missing: [...new Set(review.blockers.flatMap((blocker) => blocker.missing))].sort(),
    }),
  );

  const issues = [
    ...auditedClaims.flatMap((claim) => [
      ...claim.issues,
      ...claim.evidence.flatMap((item) => item.issues),
    ]),
    ...blockedConflictIssues,
  ];

  const evidence = auditedClaims.flatMap((claim) => claim.evidence);

  return {
    valid: issues.length === 0,
    claims: auditedClaims,
    conflicts,
    blockedConflicts: reviews,
    issues,
    counts: {
      claims: auditedClaims.length,
      evidence: evidence.length,
      completeEvidence: evidence.filter((item) => item.status === "complete").length,
      incompleteEvidence: evidence.filter((item) => item.status === "incomplete").length,
      unverifiableEvidence: evidence.filter((item) => item.status === "unverifiable").length,
      excludedEvidence: evidence.filter((item) => item.status === "excluded").length,
      claimsMissingEvidence: auditedClaims.filter((claim) =>
        claim.issues.some((issue) => issue.code === "missing_evidence"),
      ).length,
      conflicts: conflicts.length,
      blockedConflicts: reviews.length,
    },
    input: claims,
  };
}

interface RecordPublications {
  readonly total: number;
  readonly published: number;
  readonly excluded: number;
  readonly unverifiable: number;
  /** Issues for records whose lifecycle cannot be verified. */
  readonly unverifiableIssues: readonly EvidenceAuditIssue[];
}

function recordPublications(
  records: readonly {
    readonly subject: string;
    readonly properties: Readonly<Record<string, unknown>>;
  }[],
  label: string,
): RecordPublications {
  let published = 0;
  let excluded = 0;
  let unverifiable = 0;
  const unverifiableIssues: EvidenceAuditIssue[] = [];

  for (const record of records) {
    const check = checkReasoningPublication(record.properties);
    if (check.status === "published") {
      published += 1;
      continue;
    }
    if (check.status === "excluded") {
      excluded += 1;
      continue;
    }
    unverifiable += 1;
    if (check.missing.length > 0) {
      unverifiableIssues.push(
        auditIssue(
          "missing_publication_state",
          "publication",
          "unverifiable",
          `${label} ${record.subject} has an incomplete lifecycle triple: ${check.missing.join(", ")}.`,
          { subject: record.subject, missing: check.missing },
        ),
      );
    }
    if (check.invalid.length > 0) {
      unverifiableIssues.push(
        auditIssue(
          "invalid_publication_state",
          "publication",
          "unverifiable",
          `${label} ${record.subject} has lifecycle values outside the kg-v1 vocabulary: ${check.invalid.join(", ")}.`,
          { subject: record.subject, missing: check.invalid },
        ),
      );
    }
  }

  return { total: records.length, published, excluded, unverifiable, unverifiableIssues };
}

function isKnownEdgeType(value: string): value is GraphEdgeType {
  return (GRAPH_EDGE_TYPES as readonly string[]).includes(value);
}

/**
 * Detect whether a requested edge is recorded in the published graph.
 *
 * The build edge counts are required because a scoped node/edge sample cannot
 * prove that a type is unpopulated for the whole build, and a missing count
 * is reported rather than read as zero. The detector never returns an
 * unpublished or unverifiable record or its properties; it reports counts and
 * issues only. Absence is never presented as a negative fact.
 */
export function detectMissingReasoningEvidence(
  input: MissingEvidenceDetectionInput,
): MissingEvidenceDetection {
  const { request, graph, buildEdgeCounts } = input;
  const issues: EvidenceAuditIssue[] = [];
  const base = {
    request,
    ...(input.build === undefined ? {} : { build: input.build }),
  };

  const emptyCounts = {
    filteredEdgeCount: 0,
    filteredNodeCount: 0,
    filteredCount: 0,
    unverifiableEdgeCount: 0,
    unverifiableNodeCount: 0,
    unverifiableCount: 0,
  };

  if (!isKnownEdgeType(request.edgeType)) {
    issues.push(
      auditIssue(
        "unknown_edge_type",
        "traceability",
        "unverifiable",
        `Edge type ${String(request.edgeType)} is not declared by kg-v1.`,
        { missing: ["edgeType"] },
      ),
    );
    return {
      found: false,
      verdict: null,
      reasonCode: null,
      matched: [],
      ...emptyCounts,
      issues,
      ...base,
    };
  }

  const requestComplete =
    nonEmptyString(request.from) && (request.to === undefined || nonEmptyString(request.to));
  if (!requestComplete) {
    if (!nonEmptyString(request.from)) {
      issues.push(
        auditIssue(
          "incomplete_request",
          "incomplete",
          "incomplete",
          "Missing-evidence request has no from entity id.",
          { missing: ["from"] },
        ),
      );
    }
    if (request.to !== undefined && !nonEmptyString(request.to)) {
      issues.push(
        auditIssue(
          "incomplete_request",
          "incomplete",
          "incomplete",
          "Missing-evidence request has an empty to entity id.",
          { missing: ["to"] },
        ),
      );
    }
    return {
      found: false,
      verdict: null,
      reasonCode: null,
      matched: [],
      ...emptyCounts,
      issues,
      ...base,
    };
  }

  const requestedNodes = [
    { id: request.from, properties: graph.nodes.filter((node) => node.id === request.from) },
    ...(request.to === undefined
      ? []
      : [{ id: request.to, properties: graph.nodes.filter((node) => node.id === request.to) }]),
  ];

  let missingNode = false;
  let excludedNode = false;
  let unverifiableNode = false;
  let filteredNodeCount = 0;
  let unverifiableNodeCount = 0;

  for (const { id, properties } of requestedNodes) {
    if (properties.length === 0) {
      missingNode = true;
      issues.push(
        auditIssue(
          "missing_entity",
          "missing",
          "missing",
          `Requested entity ${id} is not present in the supplied graph. Absence is not recorded as a negative fact.`,
          { subject: id, missing: ["node"] },
        ),
      );
      continue;
    }

    const nodeCheck = recordPublications(
      properties.map((node) => ({ subject: node.id, properties: node.properties })),
      "Node",
    );

    if (nodeCheck.published > 0) continue;

    if (nodeCheck.excluded > 0) {
      excludedNode = true;
      filteredNodeCount += nodeCheck.excluded;
    }
    if (nodeCheck.unverifiable > 0) {
      unverifiableNode = true;
      unverifiableNodeCount += nodeCheck.unverifiable;
      issues.push(...nodeCheck.unverifiableIssues);
    }
  }

  const candidates = graph.edges.filter(
    (edge) =>
      edge.type === request.edgeType &&
      edge.from === request.from &&
      (request.to === undefined || edge.to === request.to),
  );

  const edgeCheck = recordPublications(
    candidates.map((edge) => ({
      subject: `${edge.from}->${edge.to}`,
      properties: edge.properties,
    })),
    "Edge",
  );
  const publishedEdges = candidates.filter(
    (edge) => checkReasoningPublication(edge.properties).status === "published",
  );

  const nodeGatePasses = !missingNode && !excludedNode && !unverifiableNode;
  const found = nodeGatePasses && publishedEdges.length > 0;
  const filteredEdgeCount = edgeCheck.excluded;
  const unverifiableEdgeCount = edgeCheck.unverifiable;
  if (edgeCheck.unverifiable > 0) issues.push(...edgeCheck.unverifiableIssues);

  let verdict: MissingEvidenceDetection["verdict"] = null;
  let reasonCode: ReasoningReasonCode | null = null;

  if (missingNode || unverifiableNode) {
    // V-03 requires verifiable entities; V-08 requires an explicit gate
    // failure. Neither label applies to an absent or unverifiable endpoint.
    verdict = null;
  } else if (excludedNode) {
    verdict = "excluded_unpublished";
    reasonCode = "filtered_by_publication_gate";
    issues.push(
      auditIssue(
        "filtered_by_publication_gate",
        "publication",
        "excluded",
        `Requested endpoint fails the published gate (${reasoningPublicationTriple()}). Only the filtered count is reported.`,
        {
          subject: `${request.from}->${request.to ?? "*"}`,
          verdict: "excluded_unpublished",
          reasonCode: "filtered_by_publication_gate",
          filteredCount: filteredNodeCount,
        },
      ),
    );
  } else if (publishedEdges.length > 0) {
    verdict = null;
  } else if (filteredEdgeCount > 0 && unverifiableEdgeCount === 0) {
    verdict = "excluded_unpublished";
    reasonCode = "filtered_by_publication_gate";
    issues.push(
      auditIssue(
        "filtered_by_publication_gate",
        "publication",
        "excluded",
        `All ${filteredEdgeCount} matching ${request.edgeType} candidate(s) fail the published gate. Only the filtered count is reported.`,
        {
          subject: `${request.from}->${request.to ?? "*"}`,
          verdict: "excluded_unpublished",
          reasonCode: "filtered_by_publication_gate",
          filteredCount: filteredEdgeCount,
        },
      ),
    );
  } else if (filteredEdgeCount > 0 && unverifiableEdgeCount > 0) {
    issues.push(
      auditIssue(
        "unverifiable_candidates",
        "publication",
        "unverifiable",
        `${filteredEdgeCount} matching ${request.edgeType} candidate(s) fail the published gate and ${unverifiableEdgeCount} cannot be verified. No verdict is assigned.`,
        {
          subject: `${request.from}->${request.to ?? "*"}`,
          verdict: null,
          filteredCount: filteredEdgeCount,
        },
      ),
    );
  } else if (candidates.length === 0) {
    const rawBuildCount = buildEdgeCounts[request.edgeType];
    if (rawBuildCount === undefined) {
      issues.push(
        auditIssue(
          "missing_build_edge_count",
          "incomplete",
          "incomplete",
          `Build edge count for ${request.edgeType} was not supplied. Unpopulated (RC-01) cannot be distinguished from not present (RC-02); neither is assumed.`,
          { subject: request.edgeType, missing: ["buildEdgeCounts"] },
        ),
      );
    } else if (!Number.isInteger(rawBuildCount) || rawBuildCount < 0) {
      issues.push(
        auditIssue(
          "invalid_build_edge_count",
          "unverifiable",
          "unverifiable",
          `Build edge count for ${request.edgeType} must be a non-negative integer.`,
          { subject: request.edgeType, missing: ["buildEdgeCounts"] },
        ),
      );
    } else if (rawBuildCount === 0) {
      verdict = "not_recorded";
      reasonCode = "edge_type_unpopulated";
      issues.push(
        auditIssue(
          "edge_type_unpopulated",
          "missing",
          "missing",
          `${request.edgeType} is declared by kg-v1 but the build emits no edge of this type. The requested fact is not recorded.`,
          {
            subject: request.edgeType,
            verdict: "not_recorded",
            reasonCode: "edge_type_unpopulated",
          },
        ),
      );
    } else {
      verdict = "not_recorded";
      reasonCode = "edge_not_present";
      issues.push(
        auditIssue(
          "edge_not_present",
          "missing",
          "missing",
          `${request.edgeType} is populated in the build but no edge matches ${request.from}${request.to === undefined ? "" : ` -> ${request.to}`}. The requested fact is not recorded.`,
          {
            subject: `${request.from}->${request.to ?? "*"}`,
            verdict: "not_recorded",
            reasonCode: "edge_not_present",
          },
        ),
      );
    }
  }

  return {
    found,
    verdict,
    reasonCode,
    matched: nodeGatePasses ? publishedEdges : [],
    filteredEdgeCount,
    filteredNodeCount,
    filteredCount: filteredEdgeCount + filteredNodeCount,
    unverifiableEdgeCount,
    unverifiableNodeCount,
    unverifiableCount: unverifiableEdgeCount + unverifiableNodeCount,
    issues,
    ...base,
  };
}
