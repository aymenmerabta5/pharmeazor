/**
 * Neo4j implementation of the chain step reader.
 *
 * One step is one bounded, directed, typed neighbour read over the published
 * `kg-v1` graph. The query applies the full lifecycle gate to both endpoint
 * nodes and the edge, in the same way the path reader does, so an unpublished
 * candidate can never enter a chain.
 *
 * The adapter returns graph records, not Cypher to the caller. It never
 * evaluates a template, ranks a frontier or makes a claim about completeness:
 * that is the beam executor's job. `truncated` only means "the limit was hit".
 */

import { isRecord } from "@repo/contracts";
import {
  GRAPH_PUBLISHED_RECORD,
  isGraphEdgeType,
  isGraphNodeLabel,
  isPublishedGraphRecord,
  type ChainStepEdge,
  type ChainStepExpansionRequest,
  type ChainStepReader,
  type GraphEdge,
  type GraphNode,
} from "@repo/modules/retrieval";

import type { Neo4jClient } from "./neo4j-http";

export interface Neo4jChainStepReaderOptions {
  /**
   * Pin every read to one published graph build. Without it a node from
   * another build still carrying the published gate could enter a chain.
   */
  readonly buildId: string;
}

export function createNeo4jChainStepReader(
  client: Neo4jClient,
  options: Neo4jChainStepReaderOptions,
): ChainStepReader {
  const buildId = options.buildId.trim();
  if (!buildId) throw new Error("Neo4j chain step reader requires a non-empty buildId pin");

  return {
    async readNode(id) {
      const rows = await client.query(
        `MATCH (entity:GraphEntity)
WHERE coalesce(entity.id, entity.candidateClusterId) = $id
  AND entity.buildId = $buildId
  AND entity.publicationState = $published
  AND entity.reviewState = $approved
  AND entity.observationState = $promoted
RETURN {
  id: coalesce(entity.id, entity.candidateClusterId),
  labels: labels(entity),
  properties: properties(entity)
} AS node
LIMIT 1`,
        { id, buildId, ...publishedParameters() },
      );
      const node = parseChainNode(rows[0]?.node);
      return node;
    },

    async expand(request) {
      const fromIds = [...new Set(request.fromIds)].sort();
      if (fromIds.length === 0 || request.limit < 1) {
        return { edges: [], truncated: false };
      }
      const rows = await client.query(stepStatement(request.direction), {
        fromIds,
        buildId,
        edgeType: request.edgeType,
        toLabel: request.toLabel,
        limit: request.limit + 1,
        ...publishedParameters(),
      });

      const edges: ChainStepEdge[] = [];
      const seen = new Set<string>();
      for (const row of rows) {
        const node = parseChainNode(row.node);
        const edge = parseChainEdge(row.relationship);
        if (!node || !edge) continue;
        const fromId = typeof row.fromId === "string" ? row.fromId : null;
        if (!fromId) continue;
        if (request.direction === "forward" ? edge.from !== fromId : edge.to !== fromId) {
          continue;
        }
        if (!fromIds.includes(fromId)) continue;
        const key = `${edge.type}\u0000${edge.from}\u0000${edge.to}`;
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push({ edge, node });
      }

      edges.sort((left, right) => {
        const nodeOrder = compareText(left.node.id, right.node.id);
        if (nodeOrder !== 0) return nodeOrder;
        return compareText(
          `${left.edge.type}:${left.edge.from}>${left.edge.to}`,
          `${right.edge.type}:${right.edge.from}>${right.edge.to}`,
        );
      });

      return {
        edges: edges.slice(0, request.limit),
        truncated: rows.length > request.limit,
      };
    },
  };
}

function stepStatement(direction: ChainStepExpansionRequest["direction"]): string {
  const pattern =
    direction === "forward"
      ? "(from:GraphEntity)-[edge]->(to:GraphEntity)"
      : "(from:GraphEntity)<-[edge]-(to:GraphEntity)";

  return `MATCH ${pattern}
WHERE coalesce(from.id, from.candidateClusterId) IN $fromIds
  AND from.buildId = $buildId
  AND to.buildId = $buildId
  AND edge.buildId = $buildId
  AND type(edge) = $edgeType
  AND any(label IN labels(to) WHERE label = $toLabel)
  AND from.publicationState = $published
  AND from.reviewState = $approved
  AND from.observationState = $promoted
  AND to.publicationState = $published
  AND to.reviewState = $approved
  AND to.observationState = $promoted
  AND edge.publicationState = $published
  AND edge.reviewState = $approved
  AND edge.observationState = $promoted
RETURN coalesce(from.id, from.candidateClusterId) AS fromId,
  {
    id: coalesce(to.id, to.candidateClusterId),
    labels: labels(to),
    properties: properties(to)
  } AS node,
  {
    type: type(edge),
    startNodeId: coalesce(startNode(edge).id, startNode(edge).candidateClusterId),
    endNodeId: coalesce(endNode(edge).id, endNode(edge).candidateClusterId),
    properties: properties(edge)
  } AS relationship
ORDER BY fromId ASC, coalesce(to.id, to.candidateClusterId) ASC, type(edge) ASC
LIMIT $limit`;
}

function publishedParameters(): Readonly<Record<string, string>> {
  return {
    published: GRAPH_PUBLISHED_RECORD.publicationState,
    approved: GRAPH_PUBLISHED_RECORD.reviewState,
    promoted: GRAPH_PUBLISHED_RECORD.observationState,
  };
}

/** Writer-reserved properties are rejected by the build validator. */
const WRITER_RESERVED_PROPERTIES: ReadonlySet<string> = new Set(["id", "buildId", "updatedAt"]);

function validatorProperties(
  properties: Readonly<Record<string, unknown>>,
): GraphNode["properties"] {
  const sanitized = { ...properties };
  for (const key of WRITER_RESERVED_PROPERTIES) delete sanitized[key];
  return sanitized as GraphNode["properties"];
}

function parseChainNode(value: unknown): GraphNode | null {
  if (!isRecord(value) || !isRecord(value.properties)) return null;
  const id = nonEmptyString(value.id);
  if (!id) return null;
  if (!Array.isArray(value.labels)) return null;
  if (!value.labels.every((label) => typeof label === "string" && label.length > 0)) return null;
  if (!isPublishedGraphRecord(value.properties)) return null;

  const knownTypes = (value.labels as string[]).filter(isGraphNodeLabel).sort(compareText);
  const label = knownTypes[0];
  if (!label) return null;

  return { id, label, properties: validatorProperties(value.properties) };
}

function parseChainEdge(value: unknown): Omit<GraphEdge, "fromLabel" | "toLabel"> | null {
  if (!isRecord(value) || !isRecord(value.properties)) return null;
  const type = nonEmptyString(value.type);
  const from = nonEmptyString(value.startNodeId);
  const to = nonEmptyString(value.endNodeId);
  if (!type || !isGraphEdgeType(type) || !from || !to) return null;
  if (!isPublishedGraphRecord(value.properties)) return null;
  return { type, from, to, properties: validatorProperties(value.properties) };
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
