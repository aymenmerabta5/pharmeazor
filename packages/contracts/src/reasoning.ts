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

/** One node on the validated graph path behind a conclusion. */
export interface ReasoningPathNode {
  /** Canonical graph id. */
  readonly id: string;
  /** Reader-facing label, derived from the published node properties. */
  readonly label: string;
  /** Canonical node label, for example `MedicinalProduct`. */
  readonly kind: string;
}

/** One traversed edge. `from` and `to` follow the reasoning path, not the schema. */
export interface ReasoningPathRelation {
  readonly type: string;
  readonly from: string;
  readonly to: string;
  readonly fromLabel: string;
  readonly toLabel: string;
  /** Whether the traversal follows the schema direction or reads it backwards. */
  readonly direction: "forward" | "reverse";
}

/**
 * The validated path the deterministic rule engine used, bounded by the
 * approved depth policy. It is evidence, not a graph dump: the path was
 * checked for publication, direction, allowlist and depth before it is
 * exposed, and an absent path stays `null` instead of being reconstructed at
 * the edge.
 */
export interface ReasoningTracePath {
  readonly nodes: readonly ReasoningPathNode[];
  readonly relations: readonly ReasoningPathRelation[];
  readonly depth: number;
  readonly maxDepth: number;
  readonly schemaVersion: string;
  readonly depthPolicy: string;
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
  /**
   * Validated graph path behind the conclusion, or null when the rule engine
   * did not validate one. Optional on the payload so older producers and
   * fixtures that predate the field still satisfy the interface; the wire
   * parser always returns `null` rather than `undefined`.
   */
  readonly path?: ReasoningTracePath | null;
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

const MAX_PATH_NODES = 5;
const MAX_PATH_RELATIONS = 4;
const MAX_PATH_DEPTH = 4;

function parsePathNode(entry: unknown, index: number): ReasoningPathNode {
  const node = asRecord(entry);
  if (!node) throw new Error(`Reasoning response path node ${index} is not an object`);
  return {
    id: requireString(node.id, `path.nodes[${index}].id`, 512),
    label: requireString(node.label, `path.nodes[${index}].label`, 512),
    kind: requireString(node.kind, `path.nodes[${index}].kind`, 128),
  };
}

function parsePathRelation(
  entry: unknown,
  index: number,
  nodes: readonly ReasoningPathNode[],
): ReasoningPathRelation {
  const relation = asRecord(entry);
  if (!relation) throw new Error(`Reasoning response path relation ${index} is not an object`);
  const from = requireString(relation.from, `path.relations[${index}].from`, 512);
  const to = requireString(relation.to, `path.relations[${index}].to`, 512);
  const fromLabel = requireString(relation.fromLabel, `path.relations[${index}].fromLabel`, 512);
  const toLabel = requireString(relation.toLabel, `path.relations[${index}].toLabel`, 512);
  if (relation.direction !== "forward" && relation.direction !== "reverse") {
    throw new Error(`Reasoning response path relation ${index} has an invalid direction`);
  }
  // The path is positional: relation i must join node i and node i + 1. A
  // payload whose endpoints disagree with its node list is malformed, not a
  // path the trace can safely draw.
  const expectedFrom = nodes[index];
  const expectedTo = nodes[index + 1];
  if (!expectedFrom || !expectedTo || from !== expectedFrom.id || to !== expectedTo.id) {
    throw new Error(`Reasoning response path relation ${index} does not join its nodes`);
  }
  if (fromLabel !== expectedFrom.label || toLabel !== expectedTo.label) {
    throw new Error(`Reasoning response path relation ${index} does not match its node labels`);
  }
  return {
    type: requireString(relation.type, `path.relations[${index}].type`, 128),
    from,
    to,
    fromLabel,
    toLabel,
    direction: relation.direction,
  };
}

/**
 * Validate the optional validated path.
 *
 * The trace draws these edges as evidence, so a malformed or over-deep path is
 * rejected rather than truncated into something that looks complete.
 */
function parseTracePath(value: unknown): ReasoningTracePath | null {
  if (value === null || value === undefined) return null;
  const path = asRecord(value);
  if (!path) throw new Error("Reasoning response has an invalid path");
  if (!Array.isArray(path.nodes) || path.nodes.length === 0 || path.nodes.length > MAX_PATH_NODES) {
    throw new Error("Reasoning response has an invalid path node list");
  }
  if (
    !Array.isArray(path.relations) ||
    path.relations.length > MAX_PATH_RELATIONS ||
    path.relations.length !== path.nodes.length - 1
  ) {
    throw new Error("Reasoning response has an invalid path relation list");
  }
  const nodes = path.nodes.map(parsePathNode);
  const relations = path.relations.map((entry, index) => parsePathRelation(entry, index, nodes));
  const depth = numberValue(path.depth, "path.depth");
  const maxDepth = numberValue(path.maxDepth, "path.maxDepth");
  if (!Number.isInteger(depth) || depth !== relations.length) {
    throw new Error("Reasoning response path depth does not match its relations");
  }
  if (!Number.isInteger(maxDepth) || maxDepth < depth || maxDepth > MAX_PATH_DEPTH) {
    throw new Error("Reasoning response path has an invalid maximum depth");
  }
  return {
    nodes,
    relations,
    depth,
    maxDepth,
    schemaVersion: requireString(path.schemaVersion, "path.schemaVersion", 128),
    depthPolicy: requireString(path.depthPolicy, "path.depthPolicy", 256),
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
    path: parseTracePath(envelope.path),
    confidence: envelope.confidence,
    source: envelope.source,
    fallbackReason: optionalString(envelope.fallbackReason, "fallbackReason", 256),
    truncated: envelope.truncated,
    diagnostics: parseDiagnostics(envelope.diagnostics),
  };
}
