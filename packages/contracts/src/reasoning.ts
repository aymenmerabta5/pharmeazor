/**
 * Reasoning wire contract.
 *
 * The reasoning service validates a structured model answer against a verified
 * graph evidence bundle before anything is returned to the harness. This file
 * carries the validated result across the process boundary; it is not the
 * model-output schema (that lives in `@repo/modules/retrieval` and is stricter,
 * because it validates untrusted model JSON).
 *
 * The package is deliberately runtime-free so the Eve harness can import it
 * without pulling in `server-only`, a provider SDK, or the database driver.
 */

export const REASONING_WIRE_VERSION = 1;

/**
 * Behaviour labels from `docs/reasoning-evaluation.md`, plus the two states
 * the reasoning layer must be able to return on its own: `evidence_only` when
 * no upstream rule engine has assigned a verdict, and the two abstention
 * states. The list is shared by the domain schema and the wire parser so a
 * new label cannot be accepted on one side and rejected on the other.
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
  "evidence_only",
  "insufficient_evidence",
  "unverified_evidence",
] as const;

export type ReasoningVerdict = (typeof REASONING_VERDICTS)[number];

export type ReasoningCitationKind = "node" | "edge" | "text_span" | "claim";

export interface ReasoningCitation {
  readonly bundleId: string;
  readonly kind: ReasoningCitationKind;
  readonly label: string;
  /** Canonical graph id, or null for a claim that has no graph node of its own. */
  readonly graphRef: string | null;
}

export interface ReasoningConflictClaim {
  readonly claimId: string;
  readonly value: string;
  readonly sourceId: string;
  readonly authorityLevel: number;
  readonly rowReference: string;
}

export interface ReasoningConflict {
  readonly subjectId: string;
  readonly field: string;
  readonly claims: readonly ReasoningConflictClaim[];
}

export interface ReasoningDiagnostics {
  readonly verifiedFacts: number;
  readonly unverifiedFacts: number;
  readonly verifiedTextEvidence: number;
  readonly unverifiedTextEvidence: number;
  readonly verifiedClaims: number;
  readonly unverifiedClaims: number;
  readonly blockers: readonly string[];
  readonly invalidCitations: readonly string[];
  readonly invalidSourceUrls: readonly string[];
  readonly invalidRelationships: readonly string[];
}

/**
 * A validated response. `validated` is a literal `true`: the harness parser
 * rejects anything else, so a future producer cannot accidentally serialize a
 * partially checked answer and have it accepted.
 */
export interface ReasoningPayload {
  readonly validated: true;
  readonly bundleId: string;
  readonly verdict: ReasoningVerdict;
  readonly answer: string;
  readonly explanation: string;
  readonly citations: readonly ReasoningCitation[];
  readonly sourceUrls: readonly string[];
  readonly limitations: readonly string[];
  readonly conflict: ReasoningConflict | null;
  readonly confidence: "high" | "medium" | "low";
  readonly source: "model" | "fallback";
  readonly fallbackReason: string | null;
  readonly truncated: boolean;
  readonly diagnostics: ReasoningDiagnostics;
}

export interface ReasoningWireResponse extends ReasoningPayload {
  readonly ok: true;
  readonly wireVersion: number;
}

export interface ReasoningWireError {
  readonly ok: false;
  readonly code: string;
  readonly error: string;
}

const MAX_ANSWER_CHARS = 8_000;
const MAX_EXPLANATION_CHARS = 8_000;
const MAX_CITATIONS = 80;
const MAX_LIMITATIONS = 30;
const MAX_CONFLICT_CLAIMS = 40;
const MAX_BLOCKERS = 60;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function requireString(value: unknown, field: string, maximum: number): string {
  if (typeof value !== "string") throw new Error(`Reasoning response is missing ${field}`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maximum) {
    throw new Error(`Reasoning response has an invalid ${field}`);
  }
  return trimmed;
}

function optionalString(value: unknown, field: string, maximum: number): string | null {
  if (value === null || value === undefined) return null;
  return requireString(value, field, maximum);
}

function stringArray(value: unknown, field: string, maximum: number): string[] {
  if (!Array.isArray(value) || value.length > maximum) {
    throw new Error(`Reasoning response has an invalid ${field}`);
  }
  return value.map((entry, index) => requireString(entry, `${field}[${index}]`, MAX_ANSWER_CHARS));
}

function numberValue(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`Reasoning response has an invalid ${field}`);
  }
  return value;
}

function isVerdict(value: unknown): value is ReasoningVerdict {
  return typeof value === "string" && (REASONING_VERDICTS as readonly string[]).includes(value);
}

function isCitationKind(value: unknown): value is ReasoningCitationKind {
  return value === "node" || value === "edge" || value === "text_span" || value === "claim";
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.username === "" &&
      url.password === ""
    );
  } catch {
    return false;
  }
}

function parseCitation(entry: unknown, index: number): ReasoningCitation {
  const citation = asRecord(entry);
  if (!citation) throw new Error(`Reasoning response citation ${index} is not an object`);
  if (!isCitationKind(citation.kind)) {
    throw new Error(`Reasoning response citation ${index} has an invalid kind`);
  }
  return {
    bundleId: requireString(citation.bundleId, `citations[${index}].bundleId`, 256),
    kind: citation.kind,
    label: requireString(citation.label, `citations[${index}].label`, 512),
    graphRef: optionalString(citation.graphRef, `citations[${index}].graphRef`, 512),
  };
}

function parseConflictClaim(entry: unknown, index: number): ReasoningConflictClaim {
  const claim = asRecord(entry);
  if (!claim) throw new Error(`Reasoning response conflict claim ${index} is not an object`);
  return {
    claimId: requireString(claim.claimId, `conflict.claims[${index}].claimId`, 256),
    value: requireString(claim.value, `conflict.claims[${index}].value`, 2_000),
    sourceId: requireString(claim.sourceId, `conflict.claims[${index}].sourceId`, 128),
    authorityLevel: numberValue(claim.authorityLevel, `conflict.claims[${index}].authorityLevel`),
    rowReference: requireString(claim.rowReference, `conflict.claims[${index}].rowReference`, 512),
  };
}

function parseConflict(value: unknown): ReasoningConflict | null {
  if (value === null || value === undefined) return null;
  const conflict = asRecord(value);
  if (!conflict) throw new Error("Reasoning response has an invalid conflict");
  if (!Array.isArray(conflict.claims) || conflict.claims.length > MAX_CONFLICT_CLAIMS) {
    throw new Error("Reasoning response has an invalid conflict claim list");
  }
  return {
    subjectId: requireString(conflict.subjectId, "conflict.subjectId", 512),
    field: requireString(conflict.field, "conflict.field", 128),
    claims: conflict.claims.map(parseConflictClaim),
  };
}

function parseDiagnostics(value: unknown): ReasoningDiagnostics {
  const diagnostics = asRecord(value);
  if (!diagnostics) throw new Error("Reasoning response is missing diagnostics");
  return {
    verifiedFacts: numberValue(diagnostics.verifiedFacts, "diagnostics.verifiedFacts"),
    unverifiedFacts: numberValue(diagnostics.unverifiedFacts, "diagnostics.unverifiedFacts"),
    verifiedTextEvidence: numberValue(
      diagnostics.verifiedTextEvidence,
      "diagnostics.verifiedTextEvidence",
    ),
    unverifiedTextEvidence: numberValue(
      diagnostics.unverifiedTextEvidence,
      "diagnostics.unverifiedTextEvidence",
    ),
    verifiedClaims: numberValue(diagnostics.verifiedClaims, "diagnostics.verifiedClaims"),
    unverifiedClaims: numberValue(diagnostics.unverifiedClaims, "diagnostics.unverifiedClaims"),
    blockers: stringArray(diagnostics.blockers, "diagnostics.blockers", MAX_BLOCKERS),
    invalidCitations: stringArray(
      diagnostics.invalidCitations,
      "diagnostics.invalidCitations",
      MAX_CITATIONS,
    ),
    invalidSourceUrls: stringArray(
      diagnostics.invalidSourceUrls,
      "diagnostics.invalidSourceUrls",
      MAX_CITATIONS,
    ),
    invalidRelationships: stringArray(
      diagnostics.invalidRelationships,
      "diagnostics.invalidRelationships",
      MAX_CITATIONS,
    ),
  };
}

/**
 * Validate one wire response.
 *
 * The harness trusts nothing about the application response: a proxy, a stale
 * cache, or a future producer could return a payload with `ok: true` and
 * unvalidated fields. The parser therefore requires every safety field the
 * harness depends on, and rejects an answer that was not marked validated.
 */
export function parseReasoningResponse(payload: unknown): ReasoningWireResponse {
  const envelope = asRecord(payload);
  if (!envelope) throw new Error("Reasoning response is not an object");
  if (envelope.ok !== true) {
    const code = typeof envelope.code === "string" ? `${envelope.code}: ` : "";
    const message = typeof envelope.error === "string" ? envelope.error : "unknown error";
    throw new Error(`Graph reasoning failed (${code}${message})`);
  }
  if (envelope.validated !== true) {
    throw new Error("Reasoning response was not marked validated");
  }
  if (envelope.source !== "model" && envelope.source !== "fallback") {
    throw new Error("Reasoning response has an invalid source");
  }
  if (!isVerdict(envelope.verdict)) {
    throw new Error("Reasoning response has an invalid verdict");
  }
  if (!Array.isArray(envelope.citations) || envelope.citations.length > MAX_CITATIONS) {
    throw new Error("Reasoning response has an invalid citation list");
  }
  if (!Array.isArray(envelope.sourceUrls) || envelope.sourceUrls.length > MAX_CITATIONS) {
    throw new Error("Reasoning response has an invalid source URL list");
  }
  const sourceUrls = envelope.sourceUrls.map((entry, index) =>
    requireString(entry, `sourceUrls[${index}]`, 2_048),
  );
  for (const url of sourceUrls) {
    if (!isHttpUrl(url)) throw new Error("Reasoning response has an invalid source URL");
  }
  if (!Array.isArray(envelope.limitations) || envelope.limitations.length > MAX_LIMITATIONS) {
    throw new Error("Reasoning response has an invalid limitation list");
  }
  if (
    envelope.confidence !== "high" &&
    envelope.confidence !== "medium" &&
    envelope.confidence !== "low"
  ) {
    throw new Error("Reasoning response has an invalid confidence");
  }
  if (typeof envelope.truncated !== "boolean") {
    throw new Error("Reasoning response has an invalid truncation flag");
  }
  if (envelope.wireVersion !== REASONING_WIRE_VERSION) {
    throw new Error("Reasoning response has an unsupported wire version");
  }
  return {
    ok: true,
    wireVersion: REASONING_WIRE_VERSION,
    validated: true,
    bundleId: requireString(envelope.bundleId, "bundleId", 256),
    verdict: envelope.verdict,
    answer: requireString(envelope.answer, "answer", MAX_ANSWER_CHARS),
    explanation: requireString(envelope.explanation, "explanation", MAX_EXPLANATION_CHARS),
    citations: envelope.citations.map(parseCitation),
    sourceUrls,
    limitations: envelope.limitations.map((entry, index) =>
      requireString(entry, `limitations[${index}]`, 2_000),
    ),
    conflict: parseConflict(envelope.conflict),
    confidence: envelope.confidence,
    source: envelope.source,
    fallbackReason: optionalString(envelope.fallbackReason, "fallbackReason", 256),
    truncated: envelope.truncated,
    diagnostics: parseDiagnostics(envelope.diagnostics),
  };
}
