import { createHash } from "node:crypto";

import { REASONING_VERDICTS, type ReasoningVerdict } from "@repo/contracts";

import { detectRetrievalInjection, sanitizeRetrievalText } from "../chunk";
import { GRAPH_CHUNKING_PROFILE, GRAPH_OFFSET_ENCODING } from "../graph-chunk-types";
import { graphDocumentSnapshotId } from "../graph-identity";
import {
  GRAPH_EDGE_ENDPOINTS,
  GRAPH_ID_PREFIX,
  GRAPH_NODE_LABELS,
  GRAPH_SCHEMA_VERSION,
  type GraphNodeLabel,
} from "../kg/graph/graph-schema";
import type {
  EvidenceConflict,
  EvidenceConflictValue,
  GraphEdgeFact,
  GraphEvidenceClaim,
  GraphFact,
  GraphLifecycle,
  GraphNodeFact,
  GraphTextEvidenceFact,
  ReasoningBlocker,
  ReasoningEvidenceBundle,
  ValidatedEvidence,
  ValidatedEvidenceBundle,
} from "./types";
import { canonicalHttpUrl, canonicalHttpUrls, urlIsAllowed } from "./url";

/**
 * Validate a graph evidence bundle against the `kg-v1` contract.
 *
 * The validation is item-scoped: one missing lifecycle field does not make the
 * whole bundle useless, but it does make that item uncitable. The resulting
 * `allowedCitationIds` is the only set the model may cite, and the prompt is
 * built from verified items only.
 */

const PUBLISHED = {
  publicationState: "published",
  reviewState: "approved",
  observationState: "promoted",
} as const;

const ALLOWED_CLAIM_FIELDS: ReadonlySet<string> = new Set([
  "registrationStatus",
  "registrationNumber",
  "brand",
  "dosage",
  "form",
  "holder",
]);

const REGISTRATION_STATUS_VALUES: ReadonlySet<string> = new Set([
  "registered",
  "withdrawn",
  "non_renewed",
  "unknown",
]);

const MAX_QUOTE_CHARS = 8_000;
const MAX_CLAIM_VALUE_CHARS = 2_000;
const PROMPT_BOUNDARY = /<\s*\/?\s*(system|assistant|user|evidence_bundle|question)\b/iu;

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function isNonEmpty(value: unknown, maximum = 2_048): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maximum;
}

function isHex64(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);
}

function blocker(code: string, message: string, subjectId: string | null = null): ReasoningBlocker {
  return { code, message, subjectId };
}

function lifecycleBlockers(
  lifecycle: GraphLifecycle | null,
  prefix: string,
  subjectId: string,
): ReasoningBlocker[] {
  if (!lifecycle) {
    return [
      blocker(
        `${prefix}_lifecycle_missing`,
        `${prefix} lifecycle is not present in the upstream graph record`,
        subjectId,
      ),
    ];
  }
  const blockers: ReasoningBlocker[] = [];
  if (lifecycle.publicationState !== PUBLISHED.publicationState) {
    blockers.push(
      blocker(
        `${prefix}_not_published`,
        `${prefix} publicationState is ${String(lifecycle.publicationState)}`,
        subjectId,
      ),
    );
  }
  if (lifecycle.reviewState !== PUBLISHED.reviewState) {
    blockers.push(
      blocker(
        `${prefix}_not_approved`,
        `${prefix} reviewState is ${String(lifecycle.reviewState)}`,
        subjectId,
      ),
    );
  }
  if (lifecycle.observationState !== PUBLISHED.observationState) {
    blockers.push(
      blocker(
        `${prefix}_not_promoted`,
        `${prefix} observationState is ${String(lifecycle.observationState)}`,
        subjectId,
      ),
    );
  }
  if (lifecycle.schemaVersion !== GRAPH_SCHEMA_VERSION) {
    blockers.push(
      blocker(
        `${prefix}_schema_mismatch`,
        `${prefix} schemaVersion is ${String(lifecycle.schemaVersion)}, expected ${GRAPH_SCHEMA_VERSION}`,
        subjectId,
      ),
    );
  }
  return blockers;
}

function buildIdBlockers(
  itemBuildId: string | null,
  bundleBuildId: string | null,
  subjectId: string,
): ReasoningBlocker[] {
  if (!isNonEmpty(bundleBuildId, 256)) {
    return [
      blocker(
        "missing_bundle_build_id",
        "The bundle does not identify one graph build; snapshot identity is not established",
        subjectId,
      ),
    ];
  }
  if (!isNonEmpty(itemBuildId, 256)) {
    return [
      blocker(
        "missing_build_id",
        "The graph record does not carry a build id; its snapshot cannot be identified",
        subjectId,
      ),
    ];
  }
  if (itemBuildId !== bundleBuildId) {
    return [
      blocker(
        "build_id_mismatch",
        "The graph record comes from a different graph build than the bundle",
        subjectId,
      ),
    ];
  }
  return [];
}

function contentBlockers(value: string, subjectId: string): ReasoningBlocker[] {
  const blockers: ReasoningBlocker[] = [];
  const normalized = sanitizeRetrievalText(value);
  const spaced = value.replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/gu, " ");
  if (PROMPT_BOUNDARY.test(normalized) || PROMPT_BOUNDARY.test(spaced)) {
    blockers.push(
      blocker(
        "prompt_boundary_marker",
        "The evidence contains a marker that could break the trusted prompt boundary",
        subjectId,
      ),
    );
  }
  if (detectRetrievalInjection(normalized) || detectRetrievalInjection(spaced)) {
    blockers.push(
      blocker(
        "injection_pattern_detected",
        "The evidence contains instruction-like text and is treated as data only",
        subjectId,
      ),
    );
  }
  return blockers;
}

function propertyContentBlockers(
  properties: Readonly<Record<string, unknown>>,
  subjectId: string,
): ReasoningBlocker[] {
  const blockers: ReasoningBlocker[] = [];
  for (const value of Object.values(properties)) {
    if (typeof value === "string") blockers.push(...contentBlockers(value, subjectId));
    else if (Array.isArray(value)) {
      for (const entry of value) {
        if (typeof entry === "string") blockers.push(...contentBlockers(entry, subjectId));
      }
    }
  }
  return blockers;
}

function isGraphNodeLabel(value: unknown): value is GraphNodeLabel {
  return typeof value === "string" && (GRAPH_NODE_LABELS as readonly string[]).includes(value);
}

function edgeEndpoints(
  type: string,
): { from: readonly GraphNodeLabel[]; to: readonly GraphNodeLabel[] } | null {
  return (
    (
      GRAPH_EDGE_ENDPOINTS as Record<
        string,
        { from: readonly GraphNodeLabel[]; to: readonly GraphNodeLabel[] }
      >
    )[type] ?? null
  );
}

function validateNode(
  fact: GraphNodeFact,
  bundleBuildId: string | null,
): ValidatedEvidence<GraphNodeFact> {
  const blockers: ReasoningBlocker[] = [];
  if (!isNonEmpty(fact.bundleId, 256)) {
    blockers.push(blocker("missing_bundle_id", "The node evidence has no bundle id", null));
  }
  if (!isNonEmpty(fact.graphId, 512)) {
    blockers.push(blocker("missing_graph_id", "The node evidence has no graph id", fact.bundleId));
  }
  if (!isGraphNodeLabel(fact.label)) {
    blockers.push(
      blocker(
        "unknown_node_label",
        `Unknown graph node label ${String(fact.label)}`,
        fact.bundleId,
      ),
    );
  } else if (!fact.graphId.startsWith(GRAPH_ID_PREFIX[fact.label])) {
    blockers.push(
      blocker(
        "invalid_graph_id",
        `Node ${fact.graphId} does not use the ${fact.label} prefix`,
        fact.bundleId,
      ),
    );
  }
  blockers.push(...lifecycleBlockers(fact.lifecycle, "node", fact.bundleId));
  blockers.push(...buildIdBlockers(fact.buildId, bundleBuildId, fact.bundleId));
  blockers.push(...propertyContentBlockers(fact.properties, fact.bundleId));
  return {
    item: fact,
    status: blockers.length === 0 ? "verified" : "unverified",
    blockers,
  };
}

function validateEdge(
  fact: GraphEdgeFact,
  nodes: ReadonlyMap<string, ValidatedEvidence<GraphNodeFact>>,
  bundleBuildId: string | null,
): ValidatedEvidence<GraphEdgeFact> {
  const blockers: ReasoningBlocker[] = [];
  if (!isNonEmpty(fact.bundleId, 256)) {
    blockers.push(blocker("missing_bundle_id", "The edge evidence has no bundle id", null));
  }
  const endpoints = edgeEndpoints(fact.type);
  if (!endpoints) {
    blockers.push(
      blocker(
        "unsupported_graph_relationship",
        `Relationship type ${String(fact.type)} is not in the kg-v1 allowlist`,
        fact.bundleId,
      ),
    );
  }
  if (!isNonEmpty(fact.from, 512) || !isNonEmpty(fact.to, 512)) {
    blockers.push(
      blocker("missing_edge_endpoint", "The edge has a missing endpoint", fact.bundleId),
    );
  }
  if (!isGraphNodeLabel(fact.fromLabel) || !isGraphNodeLabel(fact.toLabel)) {
    blockers.push(
      blocker(
        "missing_endpoint_label",
        "The edge does not declare both endpoint labels",
        fact.bundleId,
      ),
    );
  } else if (
    endpoints &&
    (!endpoints.from.includes(fact.fromLabel) || !endpoints.to.includes(fact.toLabel))
  ) {
    blockers.push(
      blocker(
        "invalid_endpoint_label",
        `Relationship ${fact.type} does not allow ${fact.fromLabel} -> ${fact.toLabel}`,
        fact.bundleId,
      ),
    );
  }
  blockers.push(...lifecycleBlockers(fact.lifecycle, "edge", fact.bundleId));
  blockers.push(...buildIdBlockers(fact.buildId, bundleBuildId, fact.bundleId));
  if (fact.fromLabel && !fact.from.startsWith(GRAPH_ID_PREFIX[fact.fromLabel])) {
    blockers.push(
      blocker(
        "invalid_edge_from_id",
        `Edge source ${fact.from} does not use the ${fact.fromLabel} prefix`,
        fact.bundleId,
      ),
    );
  }
  if (fact.toLabel && !fact.to.startsWith(GRAPH_ID_PREFIX[fact.toLabel])) {
    blockers.push(
      blocker(
        "invalid_edge_to_id",
        `Edge target ${fact.to} does not use the ${fact.toLabel} prefix`,
        fact.bundleId,
      ),
    );
  }

  const from = nodes.get(fact.from);
  const to = nodes.get(fact.to);
  if (!from || from.status !== "verified") {
    blockers.push(
      blocker(
        "missing_verified_from_endpoint",
        "The relationship's source endpoint is not a verified node in the bundle",
        fact.bundleId,
      ),
    );
  }
  if (!to || to.status !== "verified") {
    blockers.push(
      blocker(
        "missing_verified_to_endpoint",
        "The relationship's target endpoint is not a verified node in the bundle",
        fact.bundleId,
      ),
    );
  }
  if (from?.status === "verified" && from.item.label !== fact.fromLabel) {
    blockers.push(
      blocker(
        "endpoint_label_mismatch",
        "The relationship's source label does not match the verified node",
        fact.bundleId,
      ),
    );
  }
  if (to?.status === "verified" && to.item.label !== fact.toLabel) {
    blockers.push(
      blocker(
        "endpoint_label_mismatch",
        "The relationship's target label does not match the verified node",
        fact.bundleId,
      ),
    );
  }

  blockers.push(...propertyContentBlockers(fact.properties, fact.bundleId));
  return {
    item: fact,
    status: blockers.length === 0 ? "verified" : "unverified",
    blockers,
  };
}

function validateSnapshot(
  fact: GraphTextEvidenceFact,
  bundleArtifactSha256: string | null,
): ReasoningBlocker[] {
  const blockers: ReasoningBlocker[] = [];
  if (!isNonEmpty(fact.quote, MAX_QUOTE_CHARS)) {
    blockers.push(
      blocker("missing_quote", "The text evidence has no valid exact quote", fact.bundleId),
    );
  }
  blockers.push(...contentBlockers(fact.quote, fact.bundleId));
  if (!bundleArtifactSha256 || !isHex64(bundleArtifactSha256)) {
    blockers.push(
      blocker(
        "missing_artifact_sha",
        "The bundle has no graph artifact SHA-256, so a text span cannot be snapshot-verified",
        fact.bundleId,
      ),
    );
  }
  const snapshot = fact.snapshot;
  if (!snapshot) {
    blockers.push(
      blocker(
        "missing_snapshot_identity",
        "The text evidence has no documentSnapshotId, hashes, or exact offsets",
        fact.bundleId,
      ),
    );
    return blockers;
  }
  if (snapshot.profile !== GRAPH_CHUNKING_PROFILE) {
    blockers.push(
      blocker(
        "snapshot_profile_mismatch",
        `Snapshot profile ${snapshot.profile} is not ${GRAPH_CHUNKING_PROFILE}`,
        fact.bundleId,
      ),
    );
  }
  if (!/^snapshot_[0-9a-f]{24}$/u.test(snapshot.documentSnapshotId)) {
    blockers.push(
      blocker(
        "snapshot_id_invalid",
        "The documentSnapshotId does not use the graph snapshot id grammar",
        fact.bundleId,
      ),
    );
  }
  if (!isHex64(snapshot.configHash) || !isHex64(snapshot.documentContentSha256)) {
    blockers.push(
      blocker(
        "snapshot_config_missing",
        "The snapshot identity cannot be recomputed without the config and document hashes",
        fact.bundleId,
      ),
    );
  } else if (isNonEmpty(snapshot.artifactId, 512)) {
    const expected = graphDocumentSnapshotId(
      GRAPH_CHUNKING_PROFILE,
      snapshot.configHash,
      snapshot.artifactId,
      snapshot.documentContentSha256,
    );
    if (snapshot.documentSnapshotId !== expected) {
      blockers.push(
        blocker(
          "snapshot_id_mismatch",
          "The documentSnapshotId does not match the artifact, config, and document hashes",
          fact.bundleId,
        ),
      );
    }
  } else {
    blockers.push(
      blocker(
        "snapshot_artifact_missing",
        "The snapshot identity has no artifact id",
        fact.bundleId,
      ),
    );
  }
  if (!isHex64(snapshot.rawContentSha256) || !isHex64(snapshot.quoteSha256)) {
    blockers.push(
      blocker(
        "snapshot_hash_missing",
        "The text evidence does not carry both the raw content hash and the quote hash",
        fact.bundleId,
      ),
    );
  }
  if (snapshot.offsetEncoding !== GRAPH_OFFSET_ENCODING) {
    blockers.push(
      blocker(
        "snapshot_offset_encoding",
        `Offset encoding ${snapshot.offsetEncoding} is not ${GRAPH_OFFSET_ENCODING}`,
        fact.bundleId,
      ),
    );
  }
  if (
    !Number.isInteger(snapshot.localStart) ||
    !Number.isInteger(snapshot.localEnd) ||
    !Number.isInteger(snapshot.documentStart) ||
    !Number.isInteger(snapshot.documentEnd) ||
    snapshot.localStart < 0 ||
    snapshot.localEnd <= snapshot.localStart ||
    snapshot.documentStart < 0 ||
    snapshot.documentEnd <= snapshot.documentStart
  ) {
    blockers.push(
      blocker(
        "snapshot_offset_invalid",
        "The snapshot offsets are not a valid half-open span",
        fact.bundleId,
      ),
    );
  }
  if (
    Number.isInteger(snapshot.localStart) &&
    Number.isInteger(snapshot.localEnd) &&
    Number.isInteger(snapshot.documentStart) &&
    Number.isInteger(snapshot.documentEnd) &&
    snapshot.documentEnd - snapshot.documentStart !== snapshot.localEnd - snapshot.localStart
  ) {
    blockers.push(
      blocker(
        "snapshot_offset_mismatch",
        "The document and text-unit spans do not describe the same quote",
        fact.bundleId,
      ),
    );
  }

  if (fact.rawContent === null) {
    blockers.push(
      blocker(
        "missing_snapshot_raw_content",
        "The raw text unit is not in the bundle, so its hashes and offsets cannot be checked",
        fact.bundleId,
      ),
    );
    return blockers;
  }
  if (sha256(fact.rawContent) !== snapshot.rawContentSha256) {
    blockers.push(
      blocker("raw_content_hash_mismatch", "The raw text unit hash does not match", fact.bundleId),
    );
  }
  const localInBounds =
    Number.isInteger(snapshot.localStart) &&
    Number.isInteger(snapshot.localEnd) &&
    snapshot.localStart >= 0 &&
    snapshot.localEnd > snapshot.localStart &&
    snapshot.localEnd <= fact.rawContent.length;
  if (!localInBounds) {
    blockers.push(
      blocker(
        "snapshot_offset_out_of_bounds",
        "The text-unit offsets are not inside the raw content",
        fact.bundleId,
      ),
    );
  } else if (fact.rawContent.slice(snapshot.localStart, snapshot.localEnd) !== fact.quote) {
    blockers.push(
      blocker(
        "quote_offset_mismatch",
        "The quote is not the exact raw content slice named by the offsets",
        fact.bundleId,
      ),
    );
  }
  if (sha256(fact.quote) !== snapshot.quoteSha256) {
    blockers.push(blocker("quote_hash_mismatch", "The quote hash does not match", fact.bundleId));
  }
  if (fact.documentContent === null) {
    blockers.push(
      blocker(
        "missing_snapshot_document_content",
        "The source document is not in the bundle, so its offsets and hash cannot be checked",
        fact.bundleId,
      ),
    );
  } else {
    if (sha256(fact.documentContent) !== snapshot.documentContentSha256) {
      blockers.push(
        blocker(
          "document_content_hash_mismatch",
          "The source document hash does not match",
          fact.bundleId,
        ),
      );
    }
    const documentInBounds =
      Number.isInteger(snapshot.documentStart) &&
      Number.isInteger(snapshot.documentEnd) &&
      snapshot.documentStart >= 0 &&
      snapshot.documentEnd > snapshot.documentStart &&
      snapshot.documentEnd <= fact.documentContent.length;
    if (!documentInBounds) {
      blockers.push(
        blocker(
          "document_offset_out_of_bounds",
          "The document offsets are not inside the source document",
          fact.bundleId,
        ),
      );
    } else if (
      fact.documentContent.slice(snapshot.documentStart, snapshot.documentEnd) !== fact.quote
    ) {
      blockers.push(
        blocker(
          "document_offset_mismatch",
          "The quote is not the exact source document slice named by the offsets",
          fact.bundleId,
        ),
      );
    }
  }
  return blockers;
}

function validateTextEvidence(
  fact: GraphTextEvidenceFact,
  nodes: ReadonlyMap<string, ValidatedEvidence<GraphNodeFact>>,
  bundleBuildId: string | null,
  bundleArtifactSha256: string | null,
  allowedUrls: ReadonlySet<string>,
): ValidatedEvidence<GraphTextEvidenceFact> {
  const blockers: ReasoningBlocker[] = [];
  if (!isNonEmpty(fact.bundleId, 256)) {
    blockers.push(blocker("missing_bundle_id", "The text evidence has no bundle id", null));
  }
  if (!isNonEmpty(fact.evidenceId, 512)) {
    blockers.push(
      blocker("missing_evidence_id", "The text evidence has no evidence id", fact.bundleId),
    );
  }
  if (!isNonEmpty(fact.entityId, 512)) {
    blockers.push(
      blocker("missing_evidence_entity", "The text evidence has no entity id", fact.bundleId),
    );
  }
  const entity = nodes.get(fact.entityId);
  if (!entity || entity.status !== "verified") {
    blockers.push(
      blocker(
        "missing_verified_evidence_entity",
        "The evidence's graph entity is not a verified node in the bundle",
        fact.bundleId,
      ),
    );
  }
  if (!isNonEmpty(fact.sourceId, 128)) {
    blockers.push(
      blocker("missing_evidence_source", "The text evidence has no source id", fact.bundleId),
    );
  } else {
    const sourceNodeId = fact.sourceId.startsWith("source:")
      ? fact.sourceId
      : `source:${fact.sourceId}`;
    const source = nodes.get(sourceNodeId);
    if (!source || source.status !== "verified") {
      blockers.push(
        blocker(
          "missing_verified_evidence_source",
          "The evidence's source is not a verified Source node in the bundle",
          fact.bundleId,
        ),
      );
    }
  }
  if (entity?.status === "verified" && entity.item.buildId !== fact.buildId) {
    blockers.push(
      blocker(
        "evidence_entity_build_mismatch",
        "The evidence's graph entity comes from a different graph build",
        fact.bundleId,
      ),
    );
  }
  if (
    entity?.status === "verified" &&
    !sameLifecycle(entity.item.lifecycle, fact.entityLifecycle)
  ) {
    blockers.push(
      blocker(
        "evidence_entity_lifecycle_mismatch",
        "The evidence's entity lifecycle does not match the verified node",
        fact.bundleId,
      ),
    );
  }
  blockers.push(...lifecycleBlockers(fact.entityLifecycle, "evidence_entity", fact.bundleId));
  blockers.push(
    ...lifecycleBlockers(fact.relationshipLifecycle, "evidence_relationship", fact.bundleId),
  );
  blockers.push(...lifecycleBlockers(fact.evidenceLifecycle, "evidence_node", fact.bundleId));
  blockers.push(...buildIdBlockers(fact.buildId, bundleBuildId, fact.bundleId));
  blockers.push(...validateSnapshot(fact, bundleArtifactSha256));
  for (const url of fact.sourceUrls) {
    if (!urlIsAllowed(url, allowedUrls)) {
      blockers.push(
        blocker(
          "source_url_not_allowed",
          `Source URL is not in the bundle allowlist: ${url}`,
          fact.bundleId,
        ),
      );
    }
  }
  return {
    item: fact,
    status: blockers.length === 0 ? "verified" : "unverified",
    blockers,
  };
}

function sameLifecycle(left: GraphLifecycle | null, right: GraphLifecycle | null): boolean {
  return (
    left !== null &&
    right !== null &&
    left.publicationState === right.publicationState &&
    left.reviewState === right.reviewState &&
    left.observationState === right.observationState &&
    left.schemaVersion === right.schemaVersion
  );
}

function validateClaim(
  claim: GraphEvidenceClaim,
  nodes: ReadonlyMap<string, ValidatedEvidence<GraphNodeFact>>,
  edges: ReadonlyMap<string, ValidatedEvidence<GraphEdgeFact>>,
  bundleBuildId: string | null,
  allowedUrls: ReadonlySet<string>,
): ValidatedEvidence<GraphEvidenceClaim> {
  const blockers: ReasoningBlocker[] = [];
  if (!isNonEmpty(claim.bundleId, 256)) {
    blockers.push(blocker("missing_bundle_id", "The claim has no bundle id", null));
  }
  if (!isNonEmpty(claim.subjectId, 512)) {
    blockers.push(blocker("missing_claim_subject", "The claim has no subject", claim.bundleId));
  }
  if (!isNonEmpty(claim.field, 128)) {
    blockers.push(blocker("missing_claim_field", "The claim has no field", claim.bundleId));
  }
  if (!isNonEmpty(claim.value, MAX_CLAIM_VALUE_CHARS)) {
    blockers.push(blocker("missing_claim_value", "The claim has no value", claim.bundleId));
  }
  if (!isNonEmpty(claim.sourceId, 128)) {
    blockers.push(blocker("missing_claim_source", "The claim has no source id", claim.bundleId));
  }
  if (!isNonEmpty(claim.rowReference, 512)) {
    blockers.push(
      blocker("missing_claim_row", "The claim has no source row reference", claim.bundleId),
    );
  }
  if (
    typeof claim.authorityLevel !== "number" ||
    !Number.isInteger(claim.authorityLevel) ||
    claim.authorityLevel < 0 ||
    claim.authorityLevel > 10
  ) {
    blockers.push(
      blocker("invalid_claim_authority", "The claim has no valid authority level", claim.bundleId),
    );
  }
  blockers.push(...lifecycleBlockers(claim.subjectLifecycle, "claim_subject", claim.bundleId));
  blockers.push(
    ...lifecycleBlockers(claim.relationshipLifecycle, "claim_relationship", claim.bundleId),
  );
  blockers.push(...lifecycleBlockers(claim.sourceLifecycle, "claim_source", claim.bundleId));
  blockers.push(...buildIdBlockers(claim.buildId, bundleBuildId, claim.bundleId));

  const subject = nodes.get(claim.subjectId);
  if (!subject || subject.status !== "verified") {
    blockers.push(
      blocker(
        "missing_verified_claim_subject",
        "The claim subject is not a verified node in the bundle",
        claim.bundleId,
      ),
    );
  }
  const sourceNodeId = isNonEmpty(claim.sourceId, 128) ? `source:${claim.sourceId}` : "";
  const sourceNode = sourceNodeId ? nodes.get(sourceNodeId) : undefined;
  if (!sourceNode || sourceNode.status !== "verified") {
    blockers.push(
      blocker(
        "missing_verified_claim_source_node",
        "The claim source is not a verified source node in the bundle",
        claim.bundleId,
      ),
    );
  }
  if (
    subject?.status === "verified" &&
    !sameLifecycle(subject.item.lifecycle, claim.subjectLifecycle)
  ) {
    blockers.push(
      blocker(
        "claim_subject_lifecycle_mismatch",
        "The claim subject lifecycle does not match the verified node",
        claim.bundleId,
      ),
    );
  }
  if (subject?.status === "verified" && subject.item.buildId !== claim.buildId) {
    blockers.push(
      blocker(
        "claim_subject_build_mismatch",
        "The claim subject comes from a different graph build",
        claim.bundleId,
      ),
    );
  }
  if (!ALLOWED_CLAIM_FIELDS.has(claim.field)) {
    blockers.push(
      blocker(
        "unsupported_claim_field",
        "The claim field is not an allowed register field",
        claim.bundleId,
      ),
    );
  } else if (claim.field === "registrationStatus") {
    if (!REGISTRATION_STATUS_VALUES.has(claim.value)) {
      blockers.push(
        blocker(
          "invalid_claim_value",
          "The claim value is not a known registration status",
          claim.bundleId,
        ),
      );
    }
  } else if (subject?.status === "verified") {
    const property = subject.item.properties[claim.field];
    if (property === undefined || String(property) !== claim.value) {
      blockers.push(
        blocker(
          "claim_value_not_on_subject",
          "The claim value does not match the verified subject property",
          claim.bundleId,
        ),
      );
    }
  }
  if (
    sourceNode?.status === "verified" &&
    !sameLifecycle(sourceNode.item.lifecycle, claim.sourceLifecycle)
  ) {
    blockers.push(
      blocker(
        "claim_source_lifecycle_mismatch",
        "The claim source lifecycle does not match the verified source node",
        claim.bundleId,
      ),
    );
  }
  if (sourceNode?.status === "verified" && sourceNode.item.buildId !== claim.buildId) {
    blockers.push(
      blocker(
        "claim_source_build_mismatch",
        "The claim source comes from a different graph build",
        claim.bundleId,
      ),
    );
  }
  if (sourceNode?.status === "verified") {
    const sourceAuthority = sourceNode.item.properties.authorityLevel;
    if (typeof sourceAuthority !== "number") {
      blockers.push(
        blocker(
          "missing_claim_authority",
          "The verified source node does not state an authority level",
          claim.bundleId,
        ),
      );
    } else if (sourceAuthority !== claim.authorityLevel) {
      blockers.push(
        blocker(
          "claim_authority_mismatch",
          "The claim authority does not match the verified source node",
          claim.bundleId,
        ),
      );
    }
  }
  if (subject?.status === "verified") {
    const references = [
      subject.item.properties.registrationNumber,
      subject.item.properties.productKey,
    ].filter((value): value is string => typeof value === "string" && value.length > 0);
    if (!references.includes(claim.rowReference)) {
      blockers.push(
        blocker(
          "claim_row_mismatch",
          "The claim row reference does not match the verified subject row",
          claim.bundleId,
        ),
      );
    }
  }
  const claimEdgeKey = `REGISTERED_IN|${claim.subjectId}|${sourceNodeId}`;
  const claimEdge = edges.get(claimEdgeKey);
  if (!claimEdge || claimEdge.status !== "verified") {
    blockers.push(
      blocker(
        "missing_verified_claim_relationship",
        "The claim has no verified REGISTERED_IN edge from its subject to its source",
        claim.bundleId,
      ),
    );
  } else if (!sameLifecycle(claimEdge.item.lifecycle, claim.relationshipLifecycle)) {
    blockers.push(
      blocker(
        "claim_relationship_lifecycle_mismatch",
        "The claim relationship lifecycle does not match the verified edge",
        claim.bundleId,
      ),
    );
  }
  if (claim.sourceUrl !== null) {
    if (!urlIsAllowed(claim.sourceUrl, allowedUrls)) {
      blockers.push(
        blocker(
          "claim_source_url_not_allowed",
          `Claim source URL is not in the bundle allowlist: ${claim.sourceUrl}`,
          claim.bundleId,
        ),
      );
    }
  }
  if (claim.observedAt !== null) {
    const observed = Date.parse(claim.observedAt);
    if (Number.isNaN(observed)) {
      blockers.push(
        blocker(
          "invalid_claim_timestamp",
          "The claim observation timestamp is not a date",
          claim.bundleId,
        ),
      );
    } else if (observed > Date.now() + 5 * 60_000) {
      blockers.push(
        blocker(
          "future_claim_timestamp",
          "The claim observation timestamp is in the future",
          claim.bundleId,
        ),
      );
    }
  }
  blockers.push(...contentBlockers(claim.value, claim.bundleId));
  if (claim.rowReference) blockers.push(...contentBlockers(claim.rowReference, claim.bundleId));
  return {
    item: claim,
    status: blockers.length === 0 ? "verified" : "unverified",
    blockers,
  };
}

function conflictKey(subjectId: string, field: string): string {
  return `${subjectId}\u0000${field}`;
}

function detectConflicts(
  claims: readonly ValidatedEvidence<GraphEvidenceClaim>[],
): EvidenceConflict[] {
  const groups = new Map<string, ValidatedEvidence<GraphEvidenceClaim>[]>();
  for (const claim of claims) {
    if (claim.status !== "verified") continue;
    const key = conflictKey(claim.item.subjectId, claim.item.field);
    const bucket = groups.get(key) ?? [];
    bucket.push(claim);
    groups.set(key, bucket);
  }
  const conflicts: EvidenceConflict[] = [];
  for (const bucket of groups.values()) {
    if (bucket.length < 2) continue;
    const values = new Map<string, EvidenceConflictValue>();
    for (const entry of bucket) {
      const normalized = entry.item.value.trim().toLowerCase().replace(/\s+/gu, " ");
      if (!values.has(normalized)) {
        values.set(normalized, {
          value: entry.item.value,
          claimBundleId: entry.item.bundleId,
          sourceId: entry.item.sourceId,
          authorityLevel: entry.item.authorityLevel,
          rowReference: entry.item.rowReference,
        });
      }
    }
    if (values.size < 2) continue;
    const first = bucket[0]!;
    conflicts.push({
      subjectId: first.item.subjectId,
      field: first.item.field,
      claimBundleIds: bucket.map((entry) => entry.item.bundleId),
      values: [...values.values()],
    });
  }
  return conflicts;
}

function validVerdict(value: string): value is ReasoningVerdict {
  return (REASONING_VERDICTS as readonly string[]).includes(value);
}

function collectBuildId(bundle: ReasoningEvidenceBundle): string | null {
  if (isNonEmpty(bundle.buildId, 256)) return bundle.buildId;
  const values = new Set<string>();
  for (const item of [...bundle.facts, ...bundle.textEvidence, ...bundle.claims]) {
    const value = item.buildId;
    if (isNonEmpty(value, 256)) values.add(value);
  }
  return values.size === 1 ? [...values][0]! : null;
}

function markUnverified<T extends { readonly bundleId: string }>(
  entry: ValidatedEvidence<T>,
  code: string,
  message: string,
): ValidatedEvidence<T> {
  if (entry.blockers.some((blockerEntry) => blockerEntry.code === code)) return entry;
  return {
    item: entry.item,
    status: "unverified",
    blockers: [...entry.blockers, blocker(code, message, entry.item.bundleId)],
  };
}

function duplicates(values: readonly string[]): Set<string> {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    else seen.add(value);
  }
  return repeated;
}

export function validateEvidenceBundle(bundle: ReasoningEvidenceBundle): ValidatedEvidenceBundle {
  const blockers: ReasoningBlocker[] = [];
  if (!isNonEmpty(bundle.bundleId, 256)) {
    blockers.push(blocker("missing_bundle_id", "The evidence bundle has no bundle id", null));
  }
  if (!isNonEmpty(bundle.question, 512)) {
    blockers.push(blocker("missing_question", "The evidence bundle has no question", null));
  }
  if (bundle.schemaVersion !== GRAPH_SCHEMA_VERSION) {
    blockers.push(
      blocker(
        "bundle_schema_mismatch",
        `Bundle schema ${bundle.schemaVersion} is not ${GRAPH_SCHEMA_VERSION}`,
        bundle.bundleId,
      ),
    );
  }
  if (bundle.artifactSha256 !== null && !isHex64(bundle.artifactSha256)) {
    blockers.push(
      blocker(
        "invalid_artifact_sha",
        "The bundle artifact SHA-256 is not a SHA-256",
        bundle.bundleId,
      ),
    );
  }
  const allowedUrls = canonicalHttpUrls(bundle.allowedSourceUrls);
  for (const value of bundle.allowedSourceUrls) {
    if (!canonicalHttpUrl(value)) {
      blockers.push(
        blocker(
          "invalid_allowed_source_url",
          `Allowed source URL is invalid: ${value}`,
          bundle.bundleId,
        ),
      );
    }
  }
  const allowedUrlSet = new Set(allowedUrls);
  const safeLimitations: string[] = [];
  for (const limitation of bundle.limitations) {
    if (contentBlockers(limitation, bundle.bundleId).length > 0) {
      blockers.push(
        blocker(
          "unsafe_limitation",
          "The bundle contains a limitation with instruction-like or boundary-breaking text",
          bundle.bundleId,
        ),
      );
    } else {
      safeLimitations.push(limitation);
    }
  }
  const buildId = collectBuildId(bundle);
  if (!buildId) {
    blockers.push(
      blocker(
        "missing_build_id",
        "The bundle does not identify one graph build; snapshot identity is not established",
        bundle.bundleId,
      ),
    );
  }

  const nodeStatuses = new Map<string, ValidatedEvidence<GraphNodeFact>>();
  const duplicateBundleIds = duplicates([
    ...bundle.facts.map((fact) => fact.bundleId),
    ...bundle.textEvidence.map((fact) => fact.bundleId),
    ...bundle.claims.map((claim) => claim.bundleId),
  ]);
  const duplicateNodeIds = duplicates(
    bundle.facts.filter((fact) => fact.kind === "node").map((fact) => fact.graphId),
  );
  const duplicateEdgeKeys = duplicates(
    bundle.facts
      .filter((fact) => fact.kind === "edge")
      .map((fact) => `${fact.type}|${fact.from}|${fact.to}`),
  );
  for (const fact of bundle.facts) {
    if (fact.kind !== "node") continue;
    let validated = validateNode(fact, buildId);
    if (duplicateNodeIds.has(fact.graphId)) {
      validated = markUnverified(
        validated,
        "duplicate_graph_id",
        "The same graph node id appears more than once in the bundle",
      );
    }
    if (duplicateBundleIds.has(fact.bundleId)) {
      validated = markUnverified(
        validated,
        "duplicate_bundle_id",
        "The same bundle id is reused by more than one evidence item",
      );
    }
    nodeStatuses.set(fact.graphId, validated);
  }

  const facts: ValidatedEvidence<GraphFact>[] = [];
  const edgeStatuses = new Map<string, ValidatedEvidence<GraphEdgeFact>>();
  for (const fact of bundle.facts) {
    if (fact.kind === "node") {
      const validated = nodeStatuses.get(fact.graphId);
      if (validated) facts.push(validated);
      continue;
    }
    let validated = validateEdge(fact, nodeStatuses, buildId);
    if (duplicateEdgeKeys.has(`${fact.type}|${fact.from}|${fact.to}`)) {
      validated = markUnverified(
        validated,
        "duplicate_edge",
        "The same graph edge appears more than once in the bundle",
      );
    }
    if (duplicateBundleIds.has(fact.bundleId)) {
      validated = markUnverified(
        validated,
        "duplicate_bundle_id",
        "The same bundle id is reused by more than one evidence item",
      );
    }
    edgeStatuses.set(`${fact.type}|${fact.from}|${fact.to}`, validated);
    facts.push(validated);
  }

  const textEvidence = bundle.textEvidence.map((fact) => {
    const validated = validateTextEvidence(
      fact,
      nodeStatuses,
      buildId,
      bundle.artifactSha256,
      allowedUrlSet,
    );
    return duplicateBundleIds.has(fact.bundleId)
      ? markUnverified(
          validated,
          "duplicate_bundle_id",
          "The same bundle id is reused by more than one evidence item",
        )
      : validated;
  });
  const initialClaims = bundle.claims.map((claim) => {
    const validated = validateClaim(claim, nodeStatuses, edgeStatuses, buildId, allowedUrlSet);
    return duplicateBundleIds.has(claim.bundleId)
      ? markUnverified(
          validated,
          "duplicate_bundle_id",
          "The same bundle id is reused by more than one evidence item",
        )
      : validated;
  });
  const claims = initialClaims.map((entry) => {
    if (entry.status !== "verified" || entry.item.field !== "registrationStatus") return entry;
    const subject = nodeStatuses.get(entry.item.subjectId);
    if (subject?.status !== "verified") return entry;
    const property = subject.item.properties.registrationStatus;
    if (typeof property !== "string" || entry.item.value === property) return entry;
    const hasMatchingClaim = initialClaims.some(
      (other) =>
        other.status === "verified" &&
        other.item.subjectId === entry.item.subjectId &&
        other.item.field === entry.item.field &&
        other.item.value === property,
    );
    return hasMatchingClaim
      ? entry
      : markUnverified(
          entry,
          "claim_value_not_on_subject",
          "The registrationStatus claim contradicts the product and no source claim supports the product value",
        );
  });
  const conflicts = detectConflicts(claims);
  const conclusion = bundle.conclusion ?? null;
  let conclusionVerdict: ReasoningVerdict | null = null;
  if (conclusion) {
    if (conclusion.verdict !== null) {
      if (!validVerdict(conclusion.verdict)) {
        blockers.push(
          blocker(
            "invalid_conclusion_verdict",
            `Unknown deterministic conclusion verdict ${String(conclusion.verdict)}`,
            bundle.bundleId,
          ),
        );
      } else {
        conclusionVerdict = conclusion.verdict;
      }
    }
    if (conclusion.abstained !== (conclusion.verdict === null)) {
      blockers.push(
        blocker(
          "inconsistent_conclusion",
          "The deterministic conclusion abstention flag and verdict disagree",
          bundle.bundleId,
        ),
      );
    }
    if (conclusionVerdict === "conflict" && conflicts.length === 0) {
      blockers.push(
        blocker(
          "conclusion_conflict_missing",
          "The deterministic conclusion reports a conflict but no verified conflict was found",
          bundle.bundleId,
        ),
      );
    }
    if (conflicts.length > 0 && conclusionVerdict !== null && conclusionVerdict !== "conflict") {
      blockers.push(
        blocker(
          "conclusion_conflict_mismatch",
          "Verified claims conflict but the deterministic conclusion does not report a conflict",
          bundle.bundleId,
        ),
      );
    }
  }

  const declaredVerdict = conclusion
    ? (conclusionVerdict ?? "insufficient_evidence")
    : validVerdict(bundle.verdict)
      ? bundle.verdict
      : "insufficient_evidence";
  if (!conclusion && !validVerdict(bundle.verdict)) {
    blockers.push(
      blocker(
        "invalid_verdict",
        `Unknown reasoning verdict ${String(bundle.verdict)}`,
        bundle.bundleId,
      ),
    );
  }
  const verdict = conclusion
    ? declaredVerdict
    : conflicts.length > 0
      ? "conflict"
      : declaredVerdict === "conflict"
        ? "insufficient_evidence"
        : declaredVerdict;

  const allowedCitationIds = new Set<string>();
  for (const entry of facts) {
    if (entry.status === "verified") allowedCitationIds.add(entry.item.bundleId);
  }
  for (const entry of textEvidence) {
    if (entry.status === "verified") allowedCitationIds.add(entry.item.bundleId);
  }
  for (const entry of claims) {
    if (entry.status === "verified") allowedCitationIds.add(entry.item.bundleId);
  }

  return {
    bundleId: bundle.bundleId,
    question: bundle.question,
    verdict,
    declaredVerdict,
    schemaVersion: bundle.schemaVersion,
    buildId,
    artifactSha256: bundle.artifactSha256,
    facts,
    textEvidence,
    claims,
    conflicts,
    allowedCitationIds: [...allowedCitationIds],
    allowedSourceUrls: allowedUrls,
    limitations: [
      ...safeLimitations,
      ...(bundle.truncated ? ["The verified evidence list was truncated."] : []),
    ],
    blockers,
    truncated: bundle.truncated,
    conclusion,
  };
}

export function allEvidenceBlockers(bundle: ValidatedEvidenceBundle): ReasoningBlocker[] {
  return [
    ...bundle.blockers,
    ...bundle.facts.flatMap((entry) => entry.blockers),
    ...bundle.textEvidence.flatMap((entry) => entry.blockers),
    ...bundle.claims.flatMap((entry) => entry.blockers),
  ];
}

export function hasVerifiedEvidence(bundle: ValidatedEvidenceBundle): boolean {
  return (
    bundle.facts.some((entry) => entry.status === "verified") ||
    bundle.textEvidence.some((entry) => entry.status === "verified") ||
    bundle.claims.some((entry) => entry.status === "verified")
  );
}

/** Test and adapter helper: the canonical identity of the graph schema. */
export { GRAPH_SCHEMA_VERSION };
