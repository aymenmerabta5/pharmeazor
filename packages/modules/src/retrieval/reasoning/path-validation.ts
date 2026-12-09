/**
 * Deterministic validation of a reasoning path over the published `kg-v1`
 * graph.
 *
 * This module implements the path-validity rule (R-07) and the approved
 * traversal policy (R-04, R-05) recorded in
 * `tooling/rules/REASONING-RULES.md`.
 *
 * It is a pure model over `GraphNode` and `GraphEdge` records. Structural
 * checks reuse `validateGraphBatch`; the publication gate reuses
 * `isPublishedGraphRecord`. Nothing here writes to the graph or duplicates the
 * reader, the bridge or the builder.
 *
 * Query-pattern classification is not implemented because no named query
 * patterns are approved. The validator enforces the approved edge-level
 * direction policy: forward traversal follows the schema direction, and
 * reverse traversal is allowed only for composition, classification and
 * membership.
 */

import {
  GRAPH_SCHEMA_VERSION,
  validateGraphBatch,
  type GraphBatch,
  type GraphEdge,
  type GraphEdgeType,
  type GraphNode,
} from "../kg/graph";
import { GRAPH_PUBLISHED_RECORD, isPublishedGraphRecord } from "../kg/population/graph-publication";

/**
 * Owner decision 2026-12-04: the reasoning model must support 1–4 hops.
 * Every step still has to satisfy the direction allowlist (R-04) and the
 * provenance-only terminal-hop rule; longer paths are not a relaxation of
 * those constraints.
 */
export const REASONING_MAX_DEPTH = 4;

/** Result identifier for the approved depth policy. */
export const REASONING_DEPTH_POLICY = `${GRAPH_SCHEMA_VERSION}:forward+explicit-reverse:max-${REASONING_MAX_DEPTH}`;

/** Q1 adopted reverse patterns: composition, classification, membership. */
export const REASONING_REVERSE_EDGE_TYPES: readonly GraphEdgeType[] = [
  "HAS_PRODUCT",
  "CONTAINS_SUBSTANCE",
  "CLASSIFIED_AS",
];

/**
 * Q1 adopted prohibition: these edge types are provenance facts, never
 * product-to-product connectors.
 */
export const REASONING_PROVENANCE_ONLY_EDGE_TYPES: readonly GraphEdgeType[] = [
  "REGISTERED_IN",
  "PUBLISHED_BY",
  "AUTHORIZATION_HOLDER",
];

export type ReasoningPathDirection = "forward" | "reverse";

export type ReasoningPathClause =
  | "publication"
  | "relationship"
  | "allowlist"
  | "depth"
  | "identity";

/**
 * Only the adopted verdict labels that directly describe a path rejection are
 * used here. Structural record failures have no adopted verdict label and
 * carry `null` instead of inventing one.
 */
export type ReasoningPathVerdict =
  | "excluded_unpublished"
  | "disallowed_relationship"
  | "not_recorded"
  | "unsupported_depth";

export interface ReasoningGraphPath {
  /** Nodes in traversal order. */
  readonly nodes: readonly GraphNode[];
  /** Edges in traversal order; `edges[i]` joins `nodes[i]` and `nodes[i + 1]`. */
  readonly edges: readonly GraphEdge[];
}

/** One validated traversal step, keeping the original graph records intact. */
export interface ReasoningPathStep {
  readonly index: number;
  readonly edge: GraphEdge;
  readonly from: GraphNode;
  readonly to: GraphNode;
  readonly direction: ReasoningPathDirection;
}

export interface ReasoningPathFailure {
  readonly code: string;
  readonly clause: ReasoningPathClause;
  readonly message: string;
  readonly subject?: string;
  readonly verdict: ReasoningPathVerdict | null;
}

export interface ReasoningPathValidation {
  readonly valid: boolean;
  readonly depth: number;
  readonly maxDepth: number;
  readonly depthPolicy: string;
  readonly schemaVersion: string;
  /** The original path, unchanged. */
  readonly path: ReasoningGraphPath;
  readonly steps: readonly ReasoningPathStep[];
  readonly failure: ReasoningPathFailure | null;
}

const RELATIONSHIP_ISSUE_CODES: ReadonlySet<string> = new Set([
  "unknown-edge-type",
  "missing-endpoint",
  "label-mismatch",
  "invalid-endpoint",
  "self-loop",
  "missing-edge-property",
  "duplicate-edge",
]);

function failureResult(
  path: ReasoningGraphPath,
  failure: ReasoningPathFailure,
  steps: readonly ReasoningPathStep[] = [],
): ReasoningPathValidation {
  return {
    valid: false,
    depth: path.edges.length,
    maxDepth: REASONING_MAX_DEPTH,
    depthPolicy: REASONING_DEPTH_POLICY,
    schemaVersion: GRAPH_SCHEMA_VERSION,
    path,
    steps,
    failure,
  };
}

/**
 * G-01: every node and edge on the path must carry the full published
 * lifecycle triple. The build writes these fields; an imported candidate does
 * not, so this also keeps candidate records out of reasoning.
 */
function publicationFailure(path: ReasoningGraphPath): ReasoningPathFailure | null {
  const required = `${GRAPH_PUBLISHED_RECORD.publicationState}/${GRAPH_PUBLISHED_RECORD.reviewState}/${GRAPH_PUBLISHED_RECORD.observationState}`;

  for (const node of path.nodes) {
    if (!isPublishedGraphRecord(node.properties)) {
      return {
        code: "filtered_by_publication_gate",
        clause: "publication",
        message: `Node ${node.id} is not published (${required}).`,
        subject: node.id,
        verdict: "excluded_unpublished",
      };
    }
  }

  for (const edge of path.edges) {
    if (!isPublishedGraphRecord(edge.properties)) {
      return {
        code: "filtered_by_publication_gate",
        clause: "publication",
        message: `Edge ${edge.type} ${edge.from} -> ${edge.to} is not published (${required}).`,
        subject: `${edge.from}->${edge.to}`,
        verdict: "excluded_unpublished",
      };
    }
  }

  return null;
}

/**
 * Build the sub-batch that the existing validator understands.
 *
 * Nodes and edges are deduplicated by canonical identity so a path that
 * revisits a node is not rejected as a duplicate build record. Repetition is
 * a path-shape question, not a graph-record defect, and no approved rule
 * forbids it.
 */
function structuralBatch(path: ReasoningGraphPath): GraphBatch {
  const nodes = new Map<string, GraphNode>();
  for (const node of path.nodes) {
    if (!nodes.has(node.id)) nodes.set(node.id, node);
  }

  const edges = new Map<string, GraphEdge>();
  for (const edge of path.edges) {
    const key = `${edge.type}|${edge.from}|${edge.to}`;
    if (!edges.has(key)) edges.set(key, edge);
  }

  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

function buildSteps(path: ReasoningGraphPath): {
  readonly steps: readonly ReasoningPathStep[];
  readonly failure: ReasoningPathFailure | null;
} {
  const steps: ReasoningPathStep[] = [];

  for (let index = 0; index < path.edges.length; index += 1) {
    const edge = path.edges[index];
    const from = path.nodes[index];
    const to = path.nodes[index + 1];

    if (!edge || !from || !to) {
      return {
        steps,
        failure: {
          code: "edge_not_present",
          clause: "relationship",
          message: `Path position ${index} does not have a relationship between two consecutive nodes.`,
          subject: `${from?.id ?? "missing"}->${to?.id ?? "missing"}`,
          verdict: "not_recorded",
        },
      };
    }

    const direction: ReasoningPathDirection | null =
      edge.from === from.id && edge.to === to.id
        ? "forward"
        : edge.from === to.id && edge.to === from.id
          ? "reverse"
          : null;

    if (!direction) {
      return {
        steps,
        failure: {
          code: "edge_not_present",
          clause: "relationship",
          message: `No relationship connects ${from.id} to ${to.id} at path position ${index}.`,
          subject: `${from.id}->${to.id}`,
          verdict: "not_recorded",
        },
      };
    }

    steps.push({ index, edge, from, to, direction });
  }

  return { steps, failure: null };
}

/**
 * Validate one reasoning path against R-07.
 *
 * Clauses are evaluated in the order recorded by R-07: publication, schema
 * relationship and direction, traversal allowlist, depth, canonical identity.
 * The first failing clause is returned; later clauses are not evaluated.
 */
export function validateReasoningPath(path: ReasoningGraphPath): ReasoningPathValidation {
  if (path.nodes.length === 0) {
    return failureResult(path, {
      code: "missing-endpoint",
      clause: "relationship",
      message: "A reasoning path must contain at least one node.",
      verdict: null,
    });
  }

  const expectedEdges = path.nodes.length - 1;
  if (path.edges.length !== expectedEdges) {
    return failureResult(path, {
      code: "edge_not_present",
      clause: "relationship",
      message: `Path has ${path.nodes.length} node(s) and ${path.edges.length} edge(s); a path needs exactly ${expectedEdges} edge(s).`,
      verdict: "not_recorded",
    });
  }

  const unpublished = publicationFailure(path);
  if (unpublished) return failureResult(path, unpublished);

  const structural = validateGraphBatch(structuralBatch(path));
  const relationshipIssues = structural.errors.filter((issue) =>
    RELATIONSHIP_ISSUE_CODES.has(issue.code),
  );
  const identityIssues = structural.errors.filter(
    (issue) => !RELATIONSHIP_ISSUE_CODES.has(issue.code),
  );

  const firstRelationshipIssue = relationshipIssues[0];
  if (firstRelationshipIssue) {
    // A type outside kg-v1 is a policy rejection, not a malformed record: the
    // caller asked for a relationship the approved set does not contain, and
    // the user-facing verdict is that the relationship is disallowed.
    if (firstRelationshipIssue.code === "unknown-edge-type") {
      return failureResult(path, {
        code: "edge_type_not_allowed",
        clause: "allowlist",
        message: firstRelationshipIssue.message,
        ...(firstRelationshipIssue.subject === undefined
          ? {}
          : { subject: firstRelationshipIssue.subject }),
        verdict: "disallowed_relationship",
      });
    }
    return failureResult(path, {
      code: firstRelationshipIssue.code,
      clause: "relationship",
      message: firstRelationshipIssue.message,
      ...(firstRelationshipIssue.subject === undefined
        ? {}
        : { subject: firstRelationshipIssue.subject }),
      verdict: null,
    });
  }

  const { steps, failure } = buildSteps(path);
  if (failure) return failureResult(path, failure, steps);

  for (const step of steps) {
    if (step.direction === "reverse" && !REASONING_REVERSE_EDGE_TYPES.includes(step.edge.type)) {
      return failureResult(
        path,
        {
          code: "edge_type_not_allowed",
          clause: "allowlist",
          message: `Reverse traversal of ${step.edge.type} is not an approved reasoning pattern (R-04).`,
          subject: `${step.edge.from}->${step.edge.to}`,
          verdict: "disallowed_relationship",
        },
        steps,
      );
    }

    if (
      REASONING_PROVENANCE_ONLY_EDGE_TYPES.includes(step.edge.type) &&
      step.index !== steps.length - 1
    ) {
      return failureResult(
        path,
        {
          code: "edge_type_not_allowed",
          clause: "allowlist",
          message: `${step.edge.type} is provenance-only and cannot connect further path segments (R-04).`,
          subject: `${step.edge.from}->${step.edge.to}`,
          verdict: "disallowed_relationship",
        },
        steps,
      );
    }
  }

  if (path.edges.length > REASONING_MAX_DEPTH) {
    return failureResult(
      path,
      {
        code: "unsupported_depth",
        clause: "depth",
        message: `Requested depth ${path.edges.length} exceeds the approved maximum of ${REASONING_MAX_DEPTH} (R-05).`,
        verdict: "unsupported_depth",
      },
      steps,
    );
  }

  const firstIdentityIssue = identityIssues[0];
  if (firstIdentityIssue) {
    return failureResult(
      path,
      {
        code: firstIdentityIssue.code,
        clause: "identity",
        message: firstIdentityIssue.message,
        ...(firstIdentityIssue.subject === undefined
          ? {}
          : { subject: firstIdentityIssue.subject }),
        verdict: null,
      },
      steps,
    );
  }

  return {
    valid: true,
    depth: path.edges.length,
    maxDepth: REASONING_MAX_DEPTH,
    depthPolicy: REASONING_DEPTH_POLICY,
    schemaVersion: GRAPH_SCHEMA_VERSION,
    path,
    steps,
    failure: null,
  };
}
