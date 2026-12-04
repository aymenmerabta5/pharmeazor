/**
 * Publication status for reasoning evidence.
 *
 * The published gate is the exact `kg-v1` lifecycle triple. A complete triple
 * outside the gate is explicitly excluded. A triple with missing or
 * unrecognized values cannot be verified and must not be reported as
 * unpublished content (G-03, U-04).
 */

import {
  GRAPH_OBSERVATION_STATES,
  GRAPH_PUBLICATION_STATES,
  GRAPH_PUBLISHED_RECORD,
  GRAPH_REVIEW_STATES,
  isPublishedGraphRecord,
  type GraphLifecycleFields,
} from "../kg/population/graph-publication";

export type ReasoningPublicationStatus = "published" | "excluded" | "unverifiable";

export interface ReasoningPublicationCheck {
  readonly status: ReasoningPublicationStatus;
  /** Lifecycle fields that are absent. */
  readonly missing: readonly string[];
  /** Lifecycle fields present but outside the `kg-v1` vocabulary. */
  readonly invalid: readonly string[];
}

const LIFECYCLE_FIELDS = ["publicationState", "reviewState", "observationState"] as const;

type LifecycleField = (typeof LIFECYCLE_FIELDS)[number];

const LIFECYCLE_VOCABULARY: Readonly<Record<LifecycleField, readonly string[]>> = {
  publicationState: GRAPH_PUBLICATION_STATES,
  reviewState: GRAPH_REVIEW_STATES,
  observationState: GRAPH_OBSERVATION_STATES,
};

/** The exact published triple, rendered for issue messages. */
export function reasoningPublicationTriple(): string {
  return `${GRAPH_PUBLISHED_RECORD.publicationState}/${GRAPH_PUBLISHED_RECORD.reviewState}/${GRAPH_PUBLISHED_RECORD.observationState}`;
}

/**
 * Classify a lifecycle record without assuming that absent metadata is a
 * negative publication decision.
 */
export function checkReasoningPublication(
  record: GraphLifecycleFields | undefined,
): ReasoningPublicationCheck {
  const missing: string[] = [];
  const invalid: string[] = [];

  for (const field of LIFECYCLE_FIELDS) {
    const value = record?.[field];
    if (value === undefined || value === null || value === "") {
      missing.push(field);
      continue;
    }
    if (typeof value !== "string" || !LIFECYCLE_VOCABULARY[field].includes(value)) {
      invalid.push(field);
    }
  }

  if (missing.length > 0 || invalid.length > 0) {
    return { status: "unverifiable", missing, invalid };
  }

  return {
    status: isPublishedGraphRecord(record ?? {}) ? "published" : "excluded",
    missing: [],
    invalid: [],
  };
}
