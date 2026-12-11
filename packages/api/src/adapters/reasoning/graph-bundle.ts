import "server-only";

import { createHash } from "node:crypto";

import {
  GRAPH_EDGE_ENDPOINTS,
  GRAPH_NODE_LABELS,
  GRAPH_SCHEMA_VERSION,
  canonicalHttpUrls,
  validateEvidenceBundle,
  type EvidenceSnapshotIdentity,
  type GraphEdgeFact,
  type GraphEdgeType,
  type GraphEvidenceClaim,
  type GraphFactProperties,
  type GraphFactValue,
  type GraphLifecycle,
  type GraphNodeFact,
  type GraphNodeLabel,
  type GraphOffsetEncoding,
  type GraphTextEvidenceFact,
  type ReasoningEvidenceBundle,
  type ReasoningEvidencePort,
  type ReasoningEvidenceRequest,
} from "@repo/modules/retrieval";
import { queryTerms } from "@repo/services/retrieval";

import {
  graphMatchTerms,
  readPublishedGraph,
  type GraphNameResolution,
} from "../retrieval/graph-evidence";
import type { GraphReasoningBuildContext } from "../retrieval/graph-reasoning";
import type { Neo4jClient } from "../retrieval/neo4j-http";
import { deriveReasoningConclusion } from "./conclusion-bridge";
import { postgresSourceUrlReader, type SourceUrlReader } from "./source-urls";

/**
 * Read a verified reasoning evidence bundle from the published graph.
 *
 * This is an evidence reader, not a path engine. It resolves the question to
 * published `GraphEntity` seeds with the existing graph matcher, reads one hop
 * of structural relationships, reads provenance edges for register claims, and
 * reads the exact Evidence records attached to those entities. Whether a
 * relationship is a meaningful path is Person 1's rule-engine decision; this
 * adapter only supplies structurally valid, lifecycle-tagged facts.
 */

/**
 * Cypher parameter names used by every published-graph query in this adapter.
 * They intentionally match `$published`, `$approved`, `$promoted` in the
 * statements; the property names are not the parameter names.
 */
const PUBLISHED = {
  published: "published",
  approved: "approved",
  promoted: "promoted",
} as const;

const STRUCTURAL_EDGE_TYPES: readonly GraphEdgeType[] = [
  "HAS_PRODUCT",
  "CONTAINS_SUBSTANCE",
  "HAS_DOSE_FORM",
  "HAS_ROUTE",
  "CLASSIFIED_AS",
  "AUTHORIZATION_HOLDER",
];

const NODE_PROPERTY_KEYS = [
  "label",
  "aliases",
  "medicineId",
  "medicineIds",
  "sourceId",
  "sourceIds",
  "productKey",
  "registrationNumber",
  "brand",
  "registrationStatus",
  "dci",
  "dciNorm",
  "name",
  "nameNorm",
  "code",
  "key",
  "documentId",
  "title",
  "authorityLevel",
  "jurisdiction",
  "dosage",
  "form",
  "pack",
  "holder",
  "isCombination",
  "withdrawalReason",
] as const;

const EDGE_PROPERTY_KEYS = [
  "position",
  "role",
  "status",
  "strength",
  "schemaVersion",
  "reviewMethod",
  "publicationMethod",
] as const;

export interface ReasoningGraphLimits {
  readonly entityLimit: number;
  readonly neighborLimit: number;
  readonly evidenceLimit: number;
  readonly nodeLimit: number;
  readonly edgeLimit: number;
  readonly claimLimit: number;
}

const DEFAULT_LIMITS: ReasoningGraphLimits = {
  entityLimit: 24,
  neighborLimit: 48,
  evidenceLimit: 40,
  nodeLimit: 120,
  edgeLimit: 160,
  claimLimit: 80,
};

export interface ReasoningGraphOptions {
  readonly client: Neo4jClient;
  readonly limits?: Partial<ReasoningGraphLimits>;
  readonly sourceUrls?: SourceUrlReader;
  readonly warn?: (message: string) => void;
  /** Graph build identity from the independent registry manifest. */
  readonly conclusionBuild?: GraphReasoningBuildContext | null;
}

interface NodeRow extends Readonly<Record<string, unknown>> {}
interface EdgeRow extends Readonly<Record<string, unknown>> {}
interface EvidenceRow extends Readonly<Record<string, unknown>> {}

const NODE_QUERY = `MATCH (n:GraphEntity)
WHERE n.candidateClusterId IN $ids
  AND n.publicationState = $published
  AND n.reviewState = $approved
  AND n.observationState = $promoted
RETURN n.candidateClusterId AS graphId,
       labels(n) AS labels,
       n.label AS label,
       properties(n) AS properties,
       n.buildId AS buildId,
       n.publicationState AS publicationState,
       n.reviewState AS reviewState,
       n.observationState AS observationState,
       n.schemaVersion AS schemaVersion
LIMIT $limit`;

const STRUCTURAL_EDGE_QUERY = `MATCH (a:GraphEntity)-[r]->(b:GraphEntity)
WHERE (a.candidateClusterId IN $ids OR b.candidateClusterId IN $ids)
  AND a.publicationState = $published
  AND a.reviewState = $approved
  AND a.observationState = $promoted
  AND b.publicationState = $published
  AND b.reviewState = $approved
  AND b.observationState = $promoted
  AND r.publicationState = $published
  AND r.reviewState = $approved
  AND r.observationState = $promoted
  AND type(r) IN $edgeTypes
RETURN type(r) AS type,
       a.candidateClusterId AS from,
       b.candidateClusterId AS to,
       head([label IN labels(a) WHERE label IN $nodeLabels]) AS fromLabel,
       head([label IN labels(b) WHERE label IN $nodeLabels]) AS toLabel,
       properties(r) AS properties,
       r.buildId AS buildId,
       r.publicationState AS publicationState,
       r.reviewState AS reviewState,
       r.observationState AS observationState,
       r.schemaVersion AS schemaVersion
ORDER BY CASE type(r)
           WHEN 'HAS_PRODUCT' THEN 0
           WHEN 'CONTAINS_SUBSTANCE' THEN 1
           WHEN 'HAS_DOSE_FORM' THEN 2
           WHEN 'HAS_ROUTE' THEN 3
           WHEN 'CLASSIFIED_AS' THEN 4
           WHEN 'AUTHORIZATION_HOLDER' THEN 5
           ELSE 9
         END,
         a.candidateClusterId, b.candidateClusterId
LIMIT $limit`;

const PROVENANCE_EDGE_QUERY = `MATCH (p:MedicinalProduct)-[r:REGISTERED_IN]->(s:Source)
WHERE p.candidateClusterId IN $productIds
  AND p.publicationState = $published
  AND p.reviewState = $approved
  AND p.observationState = $promoted
  AND s.publicationState = $published
  AND s.reviewState = $approved
  AND s.observationState = $promoted
  AND r.publicationState = $published
  AND r.reviewState = $approved
  AND r.observationState = $promoted
RETURN p.candidateClusterId AS from,
       s.candidateClusterId AS to,
       head([label IN labels(p) WHERE label IN $nodeLabels]) AS fromLabel,
       head([label IN labels(s) WHERE label IN $nodeLabels]) AS toLabel,
       properties(r) AS properties,
       r.buildId AS buildId,
       r.publicationState AS publicationState,
       r.reviewState AS reviewState,
       r.observationState AS observationState,
       r.schemaVersion AS schemaVersion
ORDER BY p.candidateClusterId, s.candidateClusterId
LIMIT $limit`;

const EVIDENCE_QUERY = `MATCH (entity:GraphEntity)-[relationship:HAS_EVIDENCE]->(evidence:Evidence)
WHERE evidence.evidenceId IN $evidenceIds
  AND entity.publicationState = $published
  AND entity.reviewState = $approved
  AND entity.observationState = $promoted
  AND evidence.kind = 'text_span'
  AND evidence.publicationState = $published
  AND evidence.reviewState = $approved
  AND evidence.observationState = $promoted
  AND evidence.schemaVersion = $schemaVersion
  AND relationship.publicationState = $published
  AND relationship.reviewState = $approved
  AND relationship.observationState = $promoted
  AND relationship.schemaVersion = $schemaVersion
RETURN entity.candidateClusterId AS entityId,
       entity.buildId AS entityBuildId,
       evidence.evidenceId AS evidenceId,
       evidence.sourceId AS sourceId,
       evidence.artifactId AS artifactId,
       evidence.quote AS quote,
       evidence.documentSnapshotId AS documentSnapshotId,
       evidence.textUnitId AS textUnitId,
       evidence.offsetEncoding AS offsetEncoding,
       evidence.localStart AS localStart,
       evidence.localEnd AS localEnd,
       evidence.documentStart AS documentStart,
       evidence.documentEnd AS documentEnd,
       evidence.rawContentSha256 AS rawContentSha256,
       evidence.quoteSha256 AS quoteSha256,
       evidence.importRunId AS importRunId,
       evidence.publicationState AS evidencePublicationState,
       evidence.reviewState AS evidenceReviewState,
       evidence.observationState AS evidenceObservationState,
       evidence.schemaVersion AS evidenceSchemaVersion,
       relationship.publicationState AS relationshipPublicationState,
       relationship.reviewState AS relationshipReviewState,
       relationship.observationState AS relationshipObservationState,
       relationship.schemaVersion AS relationshipSchemaVersion,
       entity.publicationState AS entityPublicationState,
       entity.reviewState AS entityReviewState,
       entity.observationState AS entityObservationState,
       entity.schemaVersion AS entitySchemaVersion
LIMIT $limit`;

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0);
}

function graphLabel(value: unknown): GraphNodeLabel | null {
  return typeof value === "string" && (GRAPH_NODE_LABELS as readonly string[]).includes(value)
    ? (value as GraphNodeLabel)
    : null;
}

function graphEdgeType(value: unknown): GraphEdgeType | null {
  return typeof value === "string" && value in GRAPH_EDGE_ENDPOINTS
    ? (value as GraphEdgeType)
    : null;
}

function lifecycle(
  prefix: "node" | "edge" | "evidence" | "relationship" | "entity",
  source: Readonly<Record<string, unknown>>,
): GraphLifecycle | null {
  const key = (name: string): string =>
    prefix === "node" || prefix === "edge"
      ? name
      : `${prefix}${name.charAt(0).toUpperCase()}${name.slice(1)}`;
  const publicationState = stringValue(source[key("publicationState")]);
  const reviewState = stringValue(source[key("reviewState")]);
  const observationState = stringValue(source[key("observationState")]);
  const schemaVersion = stringValue(source[key("schemaVersion")]);
  if (!publicationState || !reviewState || !observationState || !schemaVersion) return null;
  return { publicationState, reviewState, observationState, schemaVersion };
}

function nodeProperties(raw: unknown): GraphFactProperties {
  const source = recordValue(raw);
  const properties: Record<string, GraphFactValue> = {};
  for (const key of NODE_PROPERTY_KEYS) {
    const value = source[key];
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null
    ) {
      properties[key] = value;
    } else if (Array.isArray(value)) {
      properties[key] = stringArray(value);
    }
  }
  return properties;
}

function edgeProperties(raw: unknown): GraphFactProperties {
  const source = recordValue(raw);
  const properties: Record<string, GraphFactValue> = {};
  for (const key of EDGE_PROPERTY_KEYS) {
    const value = source[key];
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null
    ) {
      properties[key] = value;
    } else if (Array.isArray(value)) {
      properties[key] = stringArray(value);
    }
  }
  return properties;
}

function labelsFrom(value: unknown): GraphNodeLabel | null {
  if (!Array.isArray(value)) return null;
  for (const label of value) {
    const parsed = graphLabel(label);
    if (parsed) return parsed;
  }
  return null;
}

async function queryNodes(
  client: Neo4jClient,
  ids: readonly string[],
  limit: number,
): Promise<GraphNodeFact[]> {
  if (ids.length === 0 || limit < 1) return [];
  const rows = (await client.query(NODE_QUERY, {
    ids: [...new Set(ids)],
    ...PUBLISHED,
    limit,
  })) as NodeRow[];
  const facts: GraphNodeFact[] = [];
  for (const row of rows) {
    const graphId = stringValue(row.graphId);
    const label = labelsFrom(row.labels) ?? graphLabel(row.label);
    if (!graphId || !label) continue;
    facts.push({
      kind: "node",
      bundleId: `node:${graphId}`,
      graphId,
      label,
      lifecycle: lifecycle("node", row),
      properties: nodeProperties(row.properties),
      buildId: stringValue(row.buildId),
    });
  }
  return facts;
}

async function queryStructuralEdges(
  client: Neo4jClient,
  ids: readonly string[],
  limit: number,
): Promise<GraphEdgeFact[]> {
  if (ids.length === 0 || limit < 1) return [];
  const rows = (await client.query(STRUCTURAL_EDGE_QUERY, {
    ids: [...new Set(ids)],
    edgeTypes: STRUCTURAL_EDGE_TYPES,
    nodeLabels: GRAPH_NODE_LABELS,
    ...PUBLISHED,
    limit,
  })) as EdgeRow[];
  return edgeFacts(rows);
}

async function queryProvenanceEdges(
  client: Neo4jClient,
  productIds: readonly string[],
  limit: number,
): Promise<GraphEdgeFact[]> {
  if (productIds.length === 0 || limit < 1) return [];
  const rows = (await client.query(PROVENANCE_EDGE_QUERY, {
    productIds: [...new Set(productIds)],
    nodeLabels: GRAPH_NODE_LABELS,
    ...PUBLISHED,
    limit,
  })) as EdgeRow[];
  return edgeFacts(rows);
}

function edgeFacts(rows: readonly EdgeRow[]): GraphEdgeFact[] {
  const facts: GraphEdgeFact[] = [];
  for (const row of rows) {
    const type = graphEdgeType(row.type);
    const from = stringValue(row.from);
    const to = stringValue(row.to);
    if (!type || !from || !to) continue;
    facts.push({
      kind: "edge",
      bundleId: `edge:${type}:${from}:${to}`,
      type,
      from,
      to,
      fromLabel: graphLabel(row.fromLabel),
      toLabel: graphLabel(row.toLabel),
      lifecycle: lifecycle("edge", row),
      properties: edgeProperties(row.properties),
      buildId: stringValue(row.buildId),
    });
  }
  return facts;
}

function snapshotFrom(row: EvidenceRow): EvidenceSnapshotIdentity | null {
  const artifactId = stringValue(row.artifactId);
  const documentSnapshotId = stringValue(row.documentSnapshotId);
  const rawContentSha256 = stringValue(row.rawContentSha256);
  const quoteSha256 = stringValue(row.quoteSha256);
  const offsetEncoding = stringValue(row.offsetEncoding) as GraphOffsetEncoding | null;
  const localStart = numberValue(row.localStart);
  const localEnd = numberValue(row.localEnd);
  const documentStart = numberValue(row.documentStart);
  const documentEnd = numberValue(row.documentEnd);
  if (
    !artifactId ||
    !documentSnapshotId ||
    !rawContentSha256 ||
    !quoteSha256 ||
    !offsetEncoding ||
    localStart === null ||
    localEnd === null ||
    documentStart === null ||
    documentEnd === null
  ) {
    return null;
  }
  return {
    // The Evidence node does not persist the chunking profile name, config
    // hash, or document hash. Empty strings are deliberate blockers; the
    // validator must not treat a snapshot id as verified without them.
    profile: "",
    configHash: "",
    documentContentSha256: "",
    artifactId,
    documentSnapshotId,
    rawContentSha256,
    quoteSha256,
    offsetEncoding,
    localStart,
    localEnd,
    documentStart,
    documentEnd,
  };
}

async function queryEvidence(
  client: Neo4jClient,
  evidenceIds: readonly string[],
  limit: number,
): Promise<GraphTextEvidenceFact[]> {
  if (evidenceIds.length === 0 || limit < 1) return [];
  const rows = (await client.query(EVIDENCE_QUERY, {
    evidenceIds: [...new Set(evidenceIds)],
    ...PUBLISHED,
    schemaVersion: GRAPH_SCHEMA_VERSION,
    limit,
  })) as EvidenceRow[];
  const facts: GraphTextEvidenceFact[] = [];
  for (const row of rows) {
    const evidenceId = stringValue(row.evidenceId);
    const entityId = stringValue(row.entityId);
    const quote = stringValue(row.quote);
    if (!evidenceId || !entityId || !quote) continue;
    const entityLifecycle = lifecycle("entity", row);
    const relationshipLifecycle = lifecycle("relationship", row);
    const evidenceLifecycle = lifecycle("evidence", row);
    facts.push({
      kind: "text_span",
      bundleId: `text:${evidenceId}`,
      evidenceId,
      entityId,
      sourceId: stringValue(row.sourceId),
      quote,
      // The graph reader does not load the raw text unit or the source
      // document. Without them, the hashes and offsets cannot be checked, so
      // this stays unverified.
      rawContent: null,
      documentContent: null,
      snapshot: snapshotFrom(row),
      entityLifecycle,
      relationshipLifecycle,
      evidenceLifecycle,
      sourceUrls: [],
      buildId: stringValue(row.entityBuildId),
    });
  }
  return facts;
}

function uniqueBy<T>(items: readonly T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    const value = key(item);
    if (seen.has(value)) continue;
    seen.add(value);
    result.push(item);
  }
  return result;
}

function commonBuildId(facts: readonly { readonly buildId: string | null }[]): string | null {
  const values = new Set<string>();
  for (const fact of facts) {
    if (fact.buildId) values.add(fact.buildId);
  }
  return values.size === 1 ? [...values][0]! : null;
}

function claimFacts(
  nodes: readonly GraphNodeFact[],
  provenance: readonly GraphEdgeFact[],
  sourceUrls: ReadonlyMap<string, readonly string[]>,
): GraphEvidenceClaim[] {
  const byId = new Map(nodes.map((node) => [node.graphId, node]));
  const claims: GraphEvidenceClaim[] = [];
  for (const edge of provenance) {
    const product = byId.get(edge.from);
    const source = byId.get(edge.to);
    if (!product || !source) continue;
    if (product.label !== "MedicinalProduct" || source.label !== "Source") continue;
    const edgeStatus = edge.properties.status;
    const status =
      typeof edgeStatus === "string" && edgeStatus.trim()
        ? edgeStatus
        : product.properties.registrationStatus;
    if (typeof status !== "string" || !status.trim()) continue;
    const sourceId = source.properties.sourceId;
    const authorityLevel = source.properties.authorityLevel;
    if (typeof sourceId !== "string" || typeof authorityLevel !== "number") continue;
    const rowReference =
      (typeof product.properties.registrationNumber === "string" &&
        product.properties.registrationNumber) ||
      (typeof product.properties.productKey === "string" && product.properties.productKey) ||
      product.graphId;
    const urls = canonicalHttpUrls(sourceUrls.get(sourceId) ?? []);
    claims.push({
      kind: "claim",
      bundleId: `claim:${product.graphId}:${sourceId}:registrationStatus`,
      subjectId: product.graphId,
      field: "registrationStatus",
      value: status,
      sourceId,
      sourceUrl: urls[0] ?? null,
      authorityLevel,
      rowReference,
      observedAt: null,
      subjectLifecycle: product.lifecycle,
      relationshipLifecycle: edge.lifecycle,
      sourceLifecycle: source.lifecycle,
      buildId: product.buildId,
    });
  }
  return uniqueBy(claims, (claim) => claim.bundleId);
}

/**
 * Ambiguity and gaps the resolver found while seeding the graph. They reach the
 * bundle's limitations, so the model reports them instead of treating a
 * multi-candidate term as one settled entity.
 */
function nameResolutionLimitations(resolution: GraphNameResolution): string[] {
  const limitations: string[] = [];
  if (resolution.ambiguousTerms.length > 0) {
    limitations.push(
      `Ambiguous graph terms: ${resolution.ambiguousTerms.join(", ")}. No candidate was chosen.`,
    );
  }
  if (resolution.truncated) {
    const truncatedTerms = resolution.terms
      .filter((term) => term.truncated)
      .map((term) => term.term);
    limitations.push(
      `The graph name resolver hit its candidate cap${
        truncatedTerms.length > 0 ? ` for: ${truncatedTerms.join(", ")}` : ""
      }; some candidates may be missing.`,
    );
  }
  if (resolution.unresolvedTerms.length > 0) {
    limitations.push(
      `No published graph entity resolved these terms: ${resolution.unresolvedTerms.join(", ")}.`,
    );
  }
  if (resolution.indexTruncated) {
    limitations.push("The graph name index hit its cap; a match beyond the cap may be missing.");
  }
  return limitations;
}

function emptyBundle(question: string, limitations: readonly string[]): ReasoningEvidenceBundle {
  const bundleId = `bundle:${createHash("sha256").update(question, "utf8").digest("hex").slice(0, 24)}`;
  return {
    bundleId,
    question,
    verdict: "insufficient_evidence",
    schemaVersion: GRAPH_SCHEMA_VERSION,
    buildId: null,
    artifactSha256: null,
    facts: [],
    textEvidence: [],
    claims: [],
    allowedSourceUrls: [],
    limitations,
    truncated: false,
  };
}

export function createNeo4jReasoningEvidenceReader(
  options: ReasoningGraphOptions,
): ReasoningEvidencePort {
  const limits: ReasoningGraphLimits = { ...DEFAULT_LIMITS, ...options.limits };
  const sourceUrlReader = options.sourceUrls ?? postgresSourceUrlReader;
  const warn = options.warn ?? (() => undefined);

  return {
    async loadBundle(input: ReasoningEvidenceRequest): Promise<ReasoningEvidenceBundle> {
      const terms = graphMatchTerms(queryTerms(input.question, 24));
      if (terms.length === 0) {
        return emptyBundle(input.question, [
          "No graph-matchable terms were found in the question.",
        ]);
      }
      const graph = await readPublishedGraph(options.client, { terms }, limits);
      const seedIds = [
        ...new Set([
          ...graph.anchors.map((anchor) => anchor.entityId),
          ...graph.evidence.map((entry) => entry.entityId),
        ]),
      ];
      if (seedIds.length === 0) {
        return emptyBundle(input.question, [
          "The published graph did not resolve any entity for this question.",
          ...nameResolutionLimitations(graph.nameResolution),
        ]);
      }

      const seedNodes = await queryNodes(options.client, seedIds, limits.nodeLimit);
      const structural = await queryStructuralEdges(options.client, seedIds, limits.edgeLimit);
      const endpointIds = structural.flatMap((edge) => [edge.from, edge.to]);
      const extraNodes = await queryNodes(
        options.client,
        endpointIds.filter((id) => !seedNodes.some((node) => node.graphId === id)),
        limits.nodeLimit,
      );
      let nodes = uniqueBy([...seedNodes, ...extraNodes], (node) => node.graphId);

      const productIds = nodes
        .filter((node) => node.label === "MedicinalProduct")
        .map((node) => node.graphId);
      const provenance = await queryProvenanceEdges(options.client, productIds, limits.claimLimit);
      const sourceIds = provenance
        .map((edge) => edge.to)
        .filter((id) => id.startsWith("source:"))
        .map((id) => id.slice("source:".length));
      const missingSourceNodes = provenance
        .map((edge) => edge.to)
        .filter((id) => !nodes.some((node) => node.graphId === id));
      const sourceNodes = await queryNodes(options.client, missingSourceNodes, limits.nodeLimit);
      nodes = uniqueBy([...nodes, ...sourceNodes], (node) => node.graphId);

      let urls: ReadonlyMap<string, readonly string[]> = new Map();
      try {
        urls = await sourceUrlReader.load(sourceIds);
      } catch {
        warn("Reasoning source URL lookup failed; the bundle will carry no source URLs");
      }
      const allowedSourceUrls = canonicalHttpUrls([...urls.values()].flat()).slice(0, 40);

      const evidence = (
        await queryEvidence(
          options.client,
          graph.evidence.map((entry) => entry.evidenceId),
          limits.evidenceLimit,
        )
      ).map((entry) => ({
        ...entry,
        sourceUrls:
          entry.sourceId && urls.has(entry.sourceId) ? (urls.get(entry.sourceId) ?? []) : [],
      }));
      const facts = [...nodes, ...structural, ...provenance];
      const claims = claimFacts(nodes, provenance, urls);
      const buildId = commonBuildId([...facts, ...evidence, ...claims]);
      const limitations = [
        "Graph evidence is a derived projection of the Postgres register, not a clinical document.",
        "The graph matcher starts from folded substring/equality seeds and falls back to the register-name resolver; a question that contains only a registration number may not resolve an entity.",
        ...nameResolutionLimitations(graph.nameResolution),
        "The current Evidence contract does not carry the chunking profile name, config hash, or document hash, so text-span snapshot ids cannot be recomputed.",
        "Evidence and HAS_EVIDENCE records do not carry their own build id, so text-span build identity can only be inherited from the entity.",
        "The graph reader does not load the raw text unit, so text-span hash and offset checks remain blocked.",
        ...(options.conclusionBuild
          ? []
          : [
              "No graph artifact SHA-256 is available from the Neo4j reader, so text-span evidence cannot be fully snapshot-verified.",
            ]),
        "No per-principal or tenant authorization filter is applied; this reasoning path treats the register corpus as public.",
        "The deterministic rule-engine conclusion is available only when RETRIEVAL_GRAPH_MANIFEST supplies the independent build identity.",
        ...(claims.length === 0
          ? ["No source-specific register claims were available for this question."]
          : []),
      ];
      const bundleId = `bundle:${createHash("sha256")
        .update(`${input.question}\u0000${buildId ?? "no-build"}`)
        .digest("hex")
        .slice(0, 24)}`;
      const rawBundle: ReasoningEvidenceBundle = {
        bundleId,
        question: input.question,
        verdict:
          facts.length > 0 || evidence.length > 0 || claims.length > 0
            ? "evidence_only"
            : "insufficient_evidence",
        schemaVersion: GRAPH_SCHEMA_VERSION,
        buildId: buildId ?? options.conclusionBuild?.buildId ?? null,
        artifactSha256: options.conclusionBuild?.artifactSha256 ?? null,
        facts,
        textEvidence: evidence,
        claims,
        allowedSourceUrls,
        limitations,
        truncated:
          nodes.length >= limits.nodeLimit ||
          structural.length >= limits.edgeLimit ||
          provenance.length >= limits.claimLimit ||
          graph.anchors.length >= limits.entityLimit ||
          graph.evidence.length >= limits.evidenceLimit,
      };
      let verifiedClaims = rawBundle.claims;
      try {
        verifiedClaims = validateEvidenceBundle(rawBundle)
          .claims.filter((entry) => entry.status === "verified")
          .map((entry) => entry.item);
      } catch {
        // The service will validate the full bundle and fail closed.
      }
      const conclusion = options.conclusionBuild
        ? deriveReasoningConclusion({
            bundle: { ...rawBundle, claims: verifiedClaims },
            build: options.conclusionBuild,
          })
        : null;
      return {
        ...rawBundle,
        limitations:
          options.conclusionBuild && !conclusion
            ? [
                ...rawBundle.limitations,
                "The deterministic rule engine could not build a complete conclusion from this graph bundle.",
              ]
            : rawBundle.limitations,
        verdict: conclusion ? (conclusion.verdict ?? "insufficient_evidence") : rawBundle.verdict,
        conclusion,
      };
    },
  };
}
