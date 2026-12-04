import type { ReasoningPayload, ReasoningVerdict } from "@repo/contracts";

import type { GraphOffsetEncoding } from "../graph-chunk-types";
import type { GraphEdgeType, GraphNodeLabel } from "../kg/graph/graph-schema";
import type { ReasoningConclusion } from "./conclusion";

/**
 * Reasoning evidence contract.
 *
 * The bundle is the only evidence a reasoning model may see. Every item carries
 * its own lifecycle and identity so the validator can decide, item by item,
 * whether it is safe to cite. A missing field is never filled in here: it is a
 * blocker, and the item remains unverified.
 */

export type GraphFactValue = string | number | boolean | readonly string[] | null;

export type GraphFactProperties = Readonly<Record<string, GraphFactValue>>;

/**
 * The lifecycle triple plus the schema version.
 *
 * `docs/KG.md` requires all three states and `kg-v1` on every node, edge and
 * relationship the reader serves. Keeping the type broad lets the validator
 * report exactly which value was wrong instead of throwing during parsing.
 */
export interface GraphLifecycle {
  readonly publicationState: string;
  readonly reviewState: string;
  readonly observationState: string;
  readonly schemaVersion: string;
}

/**
 * Snapshot-bound text evidence identity.
 *
 * These are the fields the graph chunk profile already knows how to produce.
 * `configHash`, `documentContentSha256`, and the profile let the validator
 * recompute the document snapshot id. Without them, a snapshot id is only a
 * label and the evidence stays unverified.
 */
export interface EvidenceSnapshotIdentity {
  readonly profile: string;
  readonly configHash: string;
  readonly documentContentSha256: string;
  readonly artifactId: string;
  readonly documentSnapshotId: string;
  readonly rawContentSha256: string;
  readonly quoteSha256: string;
  readonly offsetEncoding: GraphOffsetEncoding;
  /** Inclusive UTF-16 offset into the raw text unit content. */
  readonly localStart: number;
  /** Exclusive UTF-16 offset into the raw text unit content. */
  readonly localEnd: number;
  /** Inclusive UTF-16 offset into the clean Markdown body. */
  readonly documentStart: number;
  /** Exclusive UTF-16 offset into the clean Markdown body. */
  readonly documentEnd: number;
}

export interface GraphNodeFact {
  readonly kind: "node";
  readonly bundleId: string;
  readonly graphId: string;
  readonly label: GraphNodeLabel;
  readonly lifecycle: GraphLifecycle | null;
  readonly properties: GraphFactProperties;
  readonly buildId: string | null;
}

export interface GraphEdgeFact {
  readonly kind: "edge";
  readonly bundleId: string;
  readonly type: GraphEdgeType;
  readonly from: string;
  readonly to: string;
  readonly fromLabel: GraphNodeLabel | null;
  readonly toLabel: GraphNodeLabel | null;
  readonly lifecycle: GraphLifecycle | null;
  readonly properties: GraphFactProperties;
  readonly buildId: string | null;
}

export type GraphFact = GraphNodeFact | GraphEdgeFact;

/**
 * One extracted text span attached to a graph entity.
 *
 * The three lifecycles are separate on purpose. A published entity says
 * nothing about the Evidence node or the HAS_EVIDENCE relationship that
 * attaches it, and the reasoning layer must not infer one from the other.
 */
export interface GraphTextEvidenceFact {
  readonly kind: "text_span";
  readonly bundleId: string;
  readonly evidenceId: string;
  readonly entityId: string;
  readonly sourceId: string | null;
  readonly quote: string;
  readonly rawContent: string | null;
  readonly documentContent: string | null;
  readonly snapshot: EvidenceSnapshotIdentity | null;
  readonly entityLifecycle: GraphLifecycle | null;
  readonly relationshipLifecycle: GraphLifecycle | null;
  readonly evidenceLifecycle: GraphLifecycle | null;
  readonly sourceUrls: readonly string[];
  readonly buildId: string | null;
}

/**
 * A register claim with its own source and lifecycle chain.
 *
 * This is the conflict-bearing unit. The LLM may explain these claims, but it
 * may never choose a winner. A claim is verified only when the subject node,
 * the relationship that carries the value, and the source node all pass the
 * published gate.
 */
export interface GraphEvidenceClaim {
  readonly kind: "claim";
  readonly bundleId: string;
  readonly subjectId: string;
  readonly field: string;
  readonly value: string;
  readonly sourceId: string;
  readonly sourceUrl: string | null;
  readonly authorityLevel: number;
  readonly rowReference: string;
  readonly observedAt: string | null;
  readonly subjectLifecycle: GraphLifecycle | null;
  readonly relationshipLifecycle: GraphLifecycle | null;
  readonly sourceLifecycle: GraphLifecycle | null;
  readonly buildId: string | null;
}

export type ReasoningEvidenceItem = GraphFact | GraphTextEvidenceFact | GraphEvidenceClaim;

export interface ReasoningEvidenceBundle {
  readonly bundleId: string;
  readonly question: string;
  /**
   * Verdict supplied by the deterministic rule engine. When no rule engine is
   * wired yet, the producer uses `evidence_only`; the model is never allowed
   * to strengthen it.
   */
  readonly verdict: ReasoningVerdict;
  readonly schemaVersion: string;
  readonly buildId: string | null;
  /** Artifact SHA-256 from the graph manifest, when the producer has it. */
  readonly artifactSha256: string | null;
  readonly facts: readonly GraphFact[];
  readonly textEvidence: readonly GraphTextEvidenceFact[];
  readonly claims: readonly GraphEvidenceClaim[];
  readonly allowedSourceUrls: readonly string[];
  readonly limitations: readonly string[];
  readonly truncated: boolean;
  /**
   * Deterministic conclusion supplied by the rule-engine bridge. When present
   * it is authoritative for the verdict; the model may explain it but never
   * replace it.
   */
  readonly conclusion?: ReasoningConclusion | null;
}

export type ReasoningEvidenceStatus = "verified" | "unverified";

export interface ReasoningBlocker {
  readonly code: string;
  readonly message: string;
  readonly subjectId: string | null;
}

export interface ValidatedEvidence<T> {
  readonly item: T;
  readonly status: ReasoningEvidenceStatus;
  readonly blockers: readonly ReasoningBlocker[];
}

export interface EvidenceConflictValue {
  readonly value: string;
  readonly claimBundleId: string;
  readonly sourceId: string;
  readonly authorityLevel: number;
  readonly rowReference: string;
}

export interface EvidenceConflict {
  readonly subjectId: string;
  readonly field: string;
  readonly claimBundleIds: readonly string[];
  readonly values: readonly EvidenceConflictValue[];
}

export interface ValidatedEvidenceBundle {
  readonly bundleId: string;
  readonly question: string;
  /** The bundle verdict, upgraded to `conflict` when verified claims disagree. */
  readonly verdict: ReasoningVerdict;
  readonly declaredVerdict: ReasoningVerdict;
  readonly schemaVersion: string;
  readonly buildId: string | null;
  readonly artifactSha256: string | null;
  readonly facts: readonly ValidatedEvidence<GraphFact>[];
  readonly textEvidence: readonly ValidatedEvidence<GraphTextEvidenceFact>[];
  readonly claims: readonly ValidatedEvidence<GraphEvidenceClaim>[];
  readonly conflicts: readonly EvidenceConflict[];
  /** Bundle ids the model may cite. Unverified items are never in this set. */
  readonly allowedCitationIds: readonly string[];
  readonly allowedSourceUrls: readonly string[];
  readonly limitations: readonly string[];
  readonly blockers: readonly ReasoningBlocker[];
  readonly truncated: boolean;
  readonly conclusion?: ReasoningConclusion | null;
}

export type ReasoningResult = ReasoningPayload;

export interface ReasoningEvidenceRequest {
  readonly question: string;
  readonly principalId: string;
}

/**
 * Port implemented by the application adapter. It must read evidence from the
 * trusted graph/register boundary; a caller-supplied bundle is never trusted.
 */
export interface ReasoningEvidencePort {
  loadBundle(input: ReasoningEvidenceRequest): Promise<ReasoningEvidenceBundle>;
}
