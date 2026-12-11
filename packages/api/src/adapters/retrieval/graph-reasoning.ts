/**
 * Read-only graph reasoning adapters.
 *
 * T1 — entity resolution: exact after normalisation (canonical id, folded
 * label, folded alias) first, then the measured register-name resolver
 * (`resolveMedicineName`) over a bounded published name index. Match basis and
 * ambiguity are always surfaced; a name never resolves silently.
 * T2 — bounded path reading: directed one- and two-hop patterns under Person 1's
 * adopted allowlist and depth policy, returning complete node/edge paths with
 * stored direction and provenance.
 */
import { createHash } from "node:crypto";

import {
  FOLD_PAIRS,
  GRAPH_EDGE_TYPES,
  GRAPH_NODE_LABELS,
  GRAPH_PUBLISHED_RECORD,
  REASONING_MAX_DEPTH,
  REASONING_PROVENANCE_ONLY_EDGE_TYPES,
  REASONING_REVERSE_EDGE_TYPES,
  foldKgText,
  isGraphEdgeType,
  isGraphNodeLabel,
  isPublishedGraphRecord,
  resolveMedicineName,
  type EvidenceClaimInput,
  type EvidenceSourceFields,
  type GraphBatch,
  type GraphEdge,
  type GraphEdgeType,
  type GraphNode,
  type GraphNodeLabel,
  type MissingEvidenceDetectionInput,
  type MissingEvidenceRequest,
  type NameEntityKind,
  type NameIndexEntry,
  type NameResolutionCandidate,
  type NameVerdict,
  type ReasoningConclusionInput,
  type ReasoningGraphPath,
} from "@repo/modules/retrieval";
import { claimScopeForSource, isRecord } from "@repo/contracts";
import type { Neo4jClient, Neo4jQueryResult, Neo4jStatement } from "./neo4j-http";

export const DEFAULT_ENTITY_CANDIDATE_LIMIT = 20;
export const MAX_ENTITY_CANDIDATE_LIMIT = 50;

export type GraphEntityMatchBasis =
  | "exact_id"
  | "exact_label"
  | "exact_alias"
  | "brand_key"
  | "ingredient_key"
  | "organization_key"
  | "atc_code"
  | "registration"
  | "fuzzy";

export interface GraphEntityResolutionRequest {
  /** Canonical application id. Mutually exclusive with `term`. */
  readonly id?: string;
  /** Label or alias, matched exactly after folding. Mutually exclusive with `id`. */
  readonly term?: string;
  /** Optional restriction to one or more known kg-v1 node labels. */
  readonly labels?: readonly GraphNodeLabel[];
  readonly limit?: number;
}

export interface GraphEntityCandidate {
  readonly id: string;
  /** Human-readable label (`properties.label`), falling back to the id. */
  readonly label: string;
  /** All Neo4j labels, sorted for deterministic output. */
  readonly labels: readonly string[];
  /** The known kg-v1 node labels carried by this node. */
  readonly types: readonly GraphNodeLabel[];
  readonly matchBasis: GraphEntityMatchBasis;
  /** The raw label or alias that matched. Null for an id match. */
  readonly matchedName: string | null;
  /** Damerau-Levenshtein distance when the name resolver matched fuzzily. */
  readonly editDistance?: number | null;
  readonly properties: Readonly<Record<string, unknown>>;
}

export interface GraphEntityResolutionResult {
  readonly candidates: readonly GraphEntityCandidate[];
  /** True when another exact match may exist beyond the requested limit. */
  readonly truncated: boolean;
  /**
   * The bounded name resolver's own result for a term request. `verdict` is
   * never collapsed: an ambiguous name returns every candidate.
   */
  readonly nameResolution?: GraphEntityNameResolution;
  /** Complete published product-to-dossier evidence when valid multi-membership is present. */
  readonly multiMembership?: GraphEntityMultiMembership;
}

export interface GraphEntityNameResolution {
  readonly verdict: NameVerdict;
  /** Fuzzy rivals further than the winning distance, kept as a risk signal. */
  readonly nearMatches: readonly NameResolutionCandidate[];
  /** True when the candidate limit dropped a match. */
  readonly truncated: boolean;
  /** True when the bounded name index itself was capped. */
  readonly indexTruncated: boolean;
  readonly version: string;
}

export interface GraphEntityDossierMembership {
  readonly productId: string;
  readonly dossier: GraphNode;
  readonly edge: GraphEdge;
}

export interface GraphEntityMultiMembership {
  readonly label: "multi_membership";
  readonly productIds: readonly string[];
  readonly dossierIds: readonly string[];
  readonly memberships: readonly GraphEntityDossierMembership[];
}

export interface GraphEntityResolver {
  resolve(request: GraphEntityResolutionRequest): Promise<GraphEntityResolutionResult>;
}

function cypherString(value: string): string {
  return `'${value.replace(/\\/gu, "\\\\").replace(/'/gu, "\\'")}'`;
}

/** Static, injection-safe mirror of `foldKgText` for a fixed property path. */
function foldedExpression(expression: string): string {
  return FOLD_PAIRS.reduce(
    (current, [from, to]) => `replace(${current}, ${cypherString(from)}, ${cypherString(to)})`,
    `trim(toLower(${expression}))`,
  );
}

/**
 * Shared entity select. `exactNames` is kept in the projection because the
 * probe and diagnostics read it, but the adapter re-checks the folded match in
 * TypeScript instead of trusting the Cypher predicate alone.
 */
const ENTITY_SELECT = `MATCH (entity:GraphEntity)
WITH entity,
     coalesce(entity.id, entity.candidateClusterId) AS entityId,
     [name IN coalesce(entity.aliases, []) + [coalesce(entity.label, '')]
       WHERE ${foldedExpression("name")} = $term] AS exactNames
WHERE entityId IS NOT NULL
  AND entity.publicationState = $published
  AND entity.reviewState = $approved
  AND entity.observationState = $promoted`;

const ENTITY_RESOLUTION_QUERY = `${ENTITY_SELECT}
  AND ($id IS NULL OR entityId = $id)
  AND ($term IS NULL OR size(exactNames) > 0)
  AND (size($labels) = 0 OR any(label IN $labels WHERE label IN labels(entity)))
RETURN {
  id: entityId,
  labels: labels(entity),
  properties: properties(entity),
  exactNames: exactNames
} AS candidate
ORDER BY entityId ASC
LIMIT $limit`;

/**
 * Term read for the name resolver. It returns every published entity the
 * caller's label filter allows, in deterministic order and bounded by
 * `MAX_ENTITY_NAME_INDEX`: the resolver indexes the name-bearing ones, and the
 * exact match is kept for the rest. Exact rows stay in the same result set, so
 * a resolver strength filter can never drop a match the previous exact stage
 * accepted.
 */
const ENTITY_NAME_RESOLUTION_QUERY = `${ENTITY_SELECT}
  AND $id IS NULL
  AND (size($labels) = 0 OR any(label IN $labels WHERE label IN labels(entity)))
RETURN {
  id: entityId,
  labels: labels(entity),
  properties: properties(entity),
  exactNames: exactNames
} AS candidate
ORDER BY entityId ASC
LIMIT $indexLimit`;

const ENTITY_DOSSIER_MEMBERSHIPS_QUERY = `MATCH (dossier:GraphEntity:MedicineGroup)-[membership:HAS_PRODUCT]->(product:GraphEntity:MedicinalProduct)
WITH dossier, membership, product,
     coalesce(product.id, product.candidateClusterId) AS productId,
     coalesce(dossier.id, dossier.candidateClusterId) AS dossierId
WHERE productId IN $productIds
  AND dossier.publicationState = $published
  AND dossier.reviewState = $approved
  AND dossier.observationState = $promoted
  AND product.publicationState = $published
  AND product.reviewState = $approved
  AND product.observationState = $promoted
  AND membership.publicationState = $published
  AND membership.reviewState = $approved
  AND membership.observationState = $promoted
RETURN {
  productId: productId,
  dossier: {
    id: dossierId,
    labels: labels(dossier),
    properties: properties(dossier)
  },
  edge: {
    type: type(membership),
    startNodeId: dossierId,
    endNodeId: productId,
    properties: properties(membership)
  }
} AS membership
ORDER BY productId ASC, dossierId ASC`;

const KNOWN_LABEL_SET: ReadonlySet<string> = new Set(GRAPH_NODE_LABELS);

export const MAX_ENTITY_NAME_INDEX = 10_000;

const NAME_KIND_BY_LABEL: ReadonlyArray<readonly [GraphNodeLabel, NameEntityKind]> = [
  ["MedicinalProduct", "product"],
  ["Substance", "substance"],
  ["TherapeuticClass", "class"],
  ["MedicineGroup", "dossier"],
  ["Organization", "organization"],
];

export interface NameIndexNode {
  readonly entry: NameIndexEntry;
  readonly candidate: Omit<GraphEntityCandidate, "matchBasis" | "matchedName" | "editDistance">;
}

/**
 * Read the bounded published name index once for callers that resolve several
 * terms against the same graph (the live reasoning seed lookup). The read is
 * the same query and cap as the entity resolver's name stage.
 */
export async function readEntityNameIndex(
  client: Neo4jClient,
  labels: readonly GraphNodeLabel[] = [],
): Promise<{ readonly nodes: readonly NameIndexNode[]; readonly truncated: boolean }> {
  const rows = await client.query(ENTITY_NAME_RESOLUTION_QUERY, {
    id: null,
    term: null,
    labels,
    limit: MAX_ENTITY_NAME_INDEX + 1,
    indexLimit: MAX_ENTITY_NAME_INDEX + 1,
    ...publishedParameters(),
  });
  const truncated = rows.length > MAX_ENTITY_NAME_INDEX;
  const nodes: NameIndexNode[] = [];
  const seen = new Set<string>();
  for (const row of rows.slice(0, MAX_ENTITY_NAME_INDEX)) {
    const node = parseNameIndexRow(row.candidate, labels);
    if (!node || seen.has(node.entry.id)) continue;
    seen.add(node.entry.id);
    nodes.push(node);
  }
  return { nodes, truncated };
}

/** Query parameter names used by the lifecycle predicates. */
function publishedParameters(): Readonly<Record<string, string>> {
  return {
    published: GRAPH_PUBLISHED_RECORD.publicationState,
    approved: GRAPH_PUBLISHED_RECORD.reviewState,
    promoted: GRAPH_PUBLISHED_RECORD.observationState,
  };
}

export function createNeo4jGraphEntityResolver(client: Neo4jClient): GraphEntityResolver {
  return {
    async resolve(input) {
      const selector = normalizeSelector(input);
      const labels = normalizeLabels(input.labels);
      const limit = normalizeLimit(input.limit);

      if (selector.id !== undefined) {
        const rows = await client.query(ENTITY_RESOLUTION_QUERY, {
          id: selector.id,
          term: null,
          labels,
          limit: limit + 1,
          indexLimit: MAX_ENTITY_NAME_INDEX + 1,
          ...publishedParameters(),
        });

        const candidates = new Map<string, GraphEntityCandidate>();
        for (const row of rows) {
          const candidate = parseCandidate(row.candidate, selector.id, null, labels);
          if (candidate && !candidates.has(candidate.id)) candidates.set(candidate.id, candidate);
        }

        const ordered = [...candidates.values()].sort((left, right) =>
          compareText(left.id, right.id),
        );
        const truncated = rows.length > limit || ordered.length > limit;
        const resolvedCandidates = ordered.slice(0, limit);
        const multiMembership = truncated
          ? undefined
          : await resolveMultiMembership(client, resolvedCandidates);
        return {
          candidates: resolvedCandidates,
          truncated,
          ...(multiMembership ? { multiMembership } : {}),
        };
      }

      const rawTerm = selector.term;
      if (rawTerm === undefined) {
        throw new Error("Entity resolution requires exactly one of id or term");
      }
      const term = foldKgText(rawTerm);
      const rows = await client.query(ENTITY_NAME_RESOLUTION_QUERY, {
        id: null,
        term,
        labels,
        limit: limit + 1,
        indexLimit: MAX_ENTITY_NAME_INDEX + 1,
        ...publishedParameters(),
      });

      const indexTruncated = rows.length > MAX_ENTITY_NAME_INDEX;
      const indexNodes: NameIndexNode[] = [];
      const exactOnly = new Map<string, GraphEntityCandidate>();
      const seen = new Set<string>();
      for (const row of rows.slice(0, MAX_ENTITY_NAME_INDEX)) {
        const node = parseNameIndexRow(row.candidate, labels);
        if (node && !seen.has(node.entry.id)) {
          seen.add(node.entry.id);
          indexNodes.push(node);
        }
        const exact = parseCandidate(row.candidate, null, term, labels);
        if (exact && !exactOnly.has(exact.id)) exactOnly.set(exact.id, exact);
      }

      const kinds = nameKindsForLabels(labels);
      const resolved = resolveMedicineName(
        rawTerm,
        indexNodes.map((node) => node.entry),
        {
          limit,
          ...(kinds.length === 0 ? {} : { kinds }),
        },
      );
      const nodesById = new Map(indexNodes.map((node) => [node.entry.id, node]));
      const merged = new Map<string, GraphEntityCandidate>();
      for (const candidate of resolved.candidates) {
        const node = nodesById.get(candidate.id);
        if (node) merged.set(candidate.id, nameResolvedCandidate(candidate, node));
      }
      // An exact candidate can be rejected by the resolver's strength filter
      // (for example an alias that carries a dose the row does not store).
      // Exact matching is the previous behaviour, so it is kept as a floor.
      for (const [id, candidate] of exactOnly) {
        if (!merged.has(id)) merged.set(id, candidate);
      }

      const nameResolution: GraphEntityNameResolution = {
        verdict: resolved.verdict,
        nearMatches: resolved.nearMatches,
        truncated: resolved.truncated,
        indexTruncated,
        version: resolved.version,
      };
      const mergedCandidates = [...merged.values()];
      const truncated = indexTruncated || resolved.truncated || mergedCandidates.length > limit;
      const candidates = mergedCandidates.slice(0, limit);
      const multiMembership = truncated
        ? undefined
        : await resolveMultiMembership(client, candidates);
      return {
        candidates,
        truncated,
        nameResolution,
        ...(multiMembership ? { multiMembership } : {}),
      };
    },
  };
}

function parseNameIndexRow(
  value: unknown,
  requestedLabels: readonly GraphNodeLabel[],
): NameIndexNode | null {
  if (!isRecord(value) || !isRecord(value.properties)) return null;

  const id = nonEmptyString(value.id);
  if (!id) return null;
  if (!Array.isArray(value.labels)) return null;
  if (!value.labels.every((label) => typeof label === "string" && label.length > 0)) return null;
  const nodeLabels = [...new Set(value.labels as string[])].sort(compareText);
  if (!nodeLabels.includes("GraphEntity")) return null;

  const types = nodeLabels.filter(isGraphNodeLabel);
  if (types.length === 0) return null;
  if (requestedLabels.length > 0 && !requestedLabels.some((label) => types.includes(label))) {
    return null;
  }

  const properties = { ...value.properties };
  if (!isPublishedGraphRecord(properties)) return null;
  const propertyId = nonEmptyString(properties.id) ?? nonEmptyString(properties.candidateClusterId);
  if (propertyId !== null && propertyId !== id) return null;

  const label = nonEmptyString(properties.label) ?? id;
  const entry = nameIndexEntry(id, types, properties, label);
  if (!entry) return null;

  return {
    entry,
    candidate: { id, label, labels: nodeLabels, types, properties },
  };
}

function nameIndexEntry(
  id: string,
  types: readonly GraphNodeLabel[],
  properties: Readonly<Record<string, unknown>>,
  label: string,
): NameIndexEntry | null {
  const kind = NAME_KIND_BY_LABEL.find(([nodeLabel]) => types.includes(nodeLabel))?.[1];
  if (!kind) return null;
  const aliases = aliasesOf(properties);

  switch (kind) {
    case "product": {
      const brand = nonEmptyString(properties.brand) ?? label;
      const registrationNumber = nonEmptyString(properties.registrationNumber);
      const dci = nonEmptyString(properties.dci);
      const dosage = nonEmptyString(properties.dosage);
      const form = nonEmptyString(properties.form);
      return {
        id,
        kind,
        label: brand,
        aliases: uniqueStrings([
          brand,
          ...(registrationNumber ? [registrationNumber] : []),
          ...aliases,
        ]),
        ...(dosage ? { dosage } : {}),
        ...(form ? { form } : {}),
        substances: dci ? [dci] : [],
      };
    }
    case "substance": {
      const dci = nonEmptyString(properties.dci) ?? label;
      return { id, kind, label: dci, aliases: uniqueStrings([dci, label, ...aliases]) };
    }
    case "class": {
      const code = nonEmptyString(properties.code) ?? label;
      return { id, kind, label: code, aliases: uniqueStrings([code, label, ...aliases]) };
    }
    case "dossier": {
      const medicineId = nonEmptyString(properties.medicineId);
      return {
        id,
        kind,
        label,
        aliases: uniqueStrings([label, ...(medicineId ? [medicineId] : []), ...aliases]),
      };
    }
    case "organization": {
      const name = nonEmptyString(properties.name) ?? label;
      return { id, kind, label: name, aliases: uniqueStrings([name, label, ...aliases]) };
    }
  }
}

function nameKindsForLabels(labels: readonly GraphNodeLabel[]): readonly NameEntityKind[] {
  const kinds = new Set<NameEntityKind>();
  for (const label of labels) {
    const kind = NAME_KIND_BY_LABEL.find(([nodeLabel]) => nodeLabel === label)?.[1];
    if (kind) kinds.add(kind);
  }
  return [...kinds];
}

function nameResolvedCandidate(
  candidate: NameResolutionCandidate,
  node: NameIndexNode,
): GraphEntityCandidate {
  return {
    ...node.candidate,
    matchBasis: candidate.matchBasis,
    matchedName: candidate.matchedName,
    editDistance: candidate.editDistance,
  };
}

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => value.length > 0))];
}

async function resolveMultiMembership(
  client: Neo4jClient,
  candidates: readonly GraphEntityCandidate[],
): Promise<GraphEntityMultiMembership | undefined> {
  const products = candidates.filter(
    (candidate) =>
      candidate.types.includes("MedicinalProduct") &&
      medicineIdsOf(candidate.properties).length > 1,
  );
  if (products.length === 0) return undefined;

  const membershipsRows = await client.query(ENTITY_DOSSIER_MEMBERSHIPS_QUERY, {
    productIds: products.map((product) => product.id),
    ...publishedParameters(),
  });
  const productsById = new Map(products.map((product) => [product.id, product]));
  const memberships = membershipsRows
    .map((row) => parseDossierMembership(row.membership, productsById))
    .filter((membership): membership is GraphEntityDossierMembership => membership !== null)
    .sort(
      (left, right) =>
        compareText(left.productId, right.productId) ||
        compareText(left.dossier.id, right.dossier.id),
    );

  const completeProductIds = products
    .filter((product) => {
      const expectedMedicineIds = medicineIdsOf(product.properties);
      const actualMedicineIds = new Set(
        memberships
          .filter((membership) => membership.productId === product.id)
          .map((membership) => nonEmptyString(membership.dossier.properties.medicineId))
          .filter((medicineId): medicineId is string => medicineId !== null),
      );
      return (
        expectedMedicineIds.length > 1 &&
        expectedMedicineIds.length === actualMedicineIds.size &&
        expectedMedicineIds.every((medicineId) => actualMedicineIds.has(medicineId))
      );
    })
    .map((product) => product.id);

  if (completeProductIds.length === 0 || completeProductIds.length !== products.length) {
    return undefined;
  }

  const productIds = new Set(completeProductIds);
  const completeMemberships = memberships.filter((membership) =>
    productIds.has(membership.productId),
  );
  const dossierIds = [
    ...new Set(completeMemberships.map((membership) => membership.dossier.id)),
  ].sort(compareText);
  if (dossierIds.length < 2) return undefined;

  return {
    label: "multi_membership",
    productIds: completeProductIds.sort(compareText),
    dossierIds,
    memberships: completeMemberships,
  };
}

function parseDossierMembership(
  value: unknown,
  products: ReadonlyMap<string, GraphEntityCandidate>,
): GraphEntityDossierMembership | null {
  if (!isRecord(value)) return null;
  const productId = nonEmptyString(value.productId);
  if (!productId || !products.has(productId)) return null;

  const dossier = parseReasoningNode(value.dossier);
  const edge = parseReasoningEdge(value.edge);
  if (
    !dossier ||
    dossier.label !== "MedicineGroup" ||
    !edge ||
    edge.type !== "HAS_PRODUCT" ||
    edge.from !== dossier.id ||
    edge.to !== productId
  ) {
    return null;
  }

  const productMedicineIds = medicineIdsOf(products.get(productId)?.properties ?? {});
  const dossierMedicineId = nonEmptyString(dossier.properties.medicineId);
  if (!dossierMedicineId || !productMedicineIds.includes(dossierMedicineId)) return null;

  return {
    productId,
    dossier,
    edge: {
      ...edge,
      fromLabel: dossier.label,
      toLabel: "MedicinalProduct",
    },
  };
}

function medicineIdsOf(properties: Readonly<Record<string, unknown>>): readonly string[] {
  const value = properties.medicineIds;
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(value.map(nonEmptyString).filter((entry): entry is string => entry !== null)),
  ].sort(compareText);
}

function normalizeSelector(input: GraphEntityResolutionRequest): {
  readonly id?: string;
  readonly term?: string;
} {
  const id = normalizeOptionalString(input.id, "id");
  const term = normalizeOptionalString(input.term, "term");
  if ((id === undefined) === (term === undefined)) {
    throw new Error("Entity resolution requires exactly one of id or term");
  }
  return id === undefined ? { term } : { id };
}

function normalizeOptionalString(value: unknown, name: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Entity resolution ${name} must be a non-empty string`);
  }
  return value.trim();
}

function normalizeLabels(values: readonly GraphNodeLabel[] | undefined): readonly GraphNodeLabel[] {
  if (values === undefined) return [];
  if (!Array.isArray(values)) throw new Error("Entity resolution labels must be an array");
  const labels = new Set<GraphNodeLabel>();
  for (const value of values) {
    if (typeof value !== "string" || !KNOWN_LABEL_SET.has(value) || !isGraphNodeLabel(value)) {
      throw new Error(`Unknown kg-v1 entity label: ${String(value)}`);
    }
    labels.add(value);
  }
  return [...labels].sort(compareText);
}

function normalizeLimit(value: number | undefined): number {
  const limit = value ?? DEFAULT_ENTITY_CANDIDATE_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_ENTITY_CANDIDATE_LIMIT) {
    throw new Error(
      `Entity resolution limit must be an integer between 1 and ${MAX_ENTITY_CANDIDATE_LIMIT}`,
    );
  }
  return limit;
}

function parseCandidate(
  value: unknown,
  requestedId: string | null,
  term: string | null,
  labels: readonly GraphNodeLabel[],
): GraphEntityCandidate | null {
  if (!isRecord(value) || !isRecord(value.properties)) return null;

  const id = nonEmptyString(value.id);
  if (!id) return null;
  if (requestedId !== null && id !== requestedId) return null;

  if (!Array.isArray(value.labels)) return null;
  if (!value.labels.every((label) => typeof label === "string" && label.length > 0)) {
    return null;
  }
  const nodeLabels = [...new Set(value.labels as string[])].sort(compareText);
  if (!nodeLabels.includes("GraphEntity")) return null;

  const types = nodeLabels.filter(isGraphNodeLabel);
  if (types.length === 0) return null;
  if (labels.length > 0 && !labels.some((label) => types.includes(label))) return null;

  const properties = { ...value.properties };
  const propertyId = nonEmptyString(properties.id) ?? nonEmptyString(properties.candidateClusterId);
  if (propertyId !== null && propertyId !== id) return null;
  if (!isPublishedGraphRecord(properties)) return null;

  const label = nonEmptyString(properties.label) ?? id;
  const match =
    term === null
      ? ({ basis: "exact_id", matchedName: null } as const)
      : (labelMatch(label, term) ?? aliasMatch(aliasesOf(properties), term));
  if (!match) return null;

  return {
    id,
    label,
    labels: nodeLabels,
    types,
    matchBasis: match.basis,
    matchedName: match.matchedName,
    properties,
  };
}

function labelMatch(
  label: string,
  term: string,
):
  | { readonly basis: "exact_label"; readonly matchedName: string }
  | { readonly basis: "exact_alias"; readonly matchedName: string }
  | null {
  if (foldKgText(label) === term) {
    return { basis: "exact_label", matchedName: label };
  }
  return null;
}

function aliasMatch(
  aliases: readonly string[],
  term: string,
): { readonly basis: "exact_alias"; readonly matchedName: string } | null {
  for (const alias of aliases) {
    if (foldKgText(alias) === term) return { basis: "exact_alias", matchedName: alias };
  }
  return null;
}

function aliasesOf(properties: Readonly<Record<string, unknown>>): readonly string[] {
  const value = properties.aliases;
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0);
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

// ---------------------------------------------------------------------------
// T2 — bounded directed path reading
// ---------------------------------------------------------------------------

export const DEFAULT_PATH_LIMIT = 20;
export const MAX_PATH_LIMIT = 50;

export type GraphPathDirection = "forward" | "reverse";

export interface GraphPathReadRequest {
  readonly startId: string;
  /** Omit to retrieve every bounded completion. */
  readonly endId?: string;
  /** Relationship-type allowlist supplied by the calling rule. */
  readonly relationshipTypes: readonly GraphEdgeType[];
  readonly minHops?: number;
  readonly maxHops?: number;
  readonly limit?: number;
}

export interface GraphPathReadResult {
  /** Complete paths in deterministic order, each node and edge preserved. */
  readonly paths: readonly ReasoningGraphPath[];
  /** Build identity and source provenance for each returned path. */
  readonly provenance: readonly GraphPathProvenance[];
  /** Number of paths returned in this page. */
  readonly returned: number;
  /**
   * Exact number of valid matching paths when the read is complete.
   * Null when the read is truncated: a bounded read never claims a total.
   */
  readonly total: number | null;
  /** True when another path may exist beyond the requested limit. */
  readonly truncated: boolean;
  /** Deterministic continuation key (the last returned path key), or null. */
  readonly cursor: string | null;
  /** Counts and reason codes only; unpublished content is never returned. */
  readonly diagnostics: GraphReasoningPathDiagnostics;
}

export interface GraphReasoningPathDiagnostics {
  /** Structural candidates matched before the published gate. */
  readonly candidatePaths: number;
  readonly evaluatedPatterns: number;
  readonly filteredByPublication: {
    readonly paths: number;
    readonly nodes: number;
    readonly edges: number;
  };
  /** Direction/type patterns not generated because the allowlist forbids them. */
  readonly allowlistSkippedPatterns: number;
  readonly reasonCodes: readonly ("filtered_by_publication_gate" | "edge_type_not_allowed")[];
}

/**
 * Provenance that cannot live on the validator-facing records: the graph
 * validator treats `id`, `buildId` and `updatedAt` as writer-reserved
 * properties. The adapter keeps them here instead of dropping them.
 */
export interface GraphPathProvenance {
  readonly pathKey: string;
  readonly buildIds: readonly string[];
  readonly updatedAts: readonly string[];
  readonly sourceIds: readonly string[];
  readonly artifactIds: readonly string[];
}

export interface GraphPathReader {
  findPaths(request: GraphPathReadRequest): Promise<GraphPathReadResult>;
}

/** A request deeper than the adopted policy; never silently shortened. */
export class GraphReasoningDepthError extends Error {
  readonly code = "unsupported_depth" as const;

  constructor(readonly requestedDepth: number) {
    super(
      `Requested reasoning depth ${requestedDepth} exceeds the adopted maximum of ${REASONING_MAX_DEPTH}`,
    );
    this.name = "GraphReasoningDepthError";
  }
}

/** No legal directed pattern exists for the requested types and depth. */
export class GraphReasoningPatternError extends Error {
  readonly code = "edge_type_not_allowed" as const;

  constructor(message: string) {
    super(message);
    this.name = "GraphReasoningPatternError";
  }
}

const REVERSE_EDGE_TYPE_SET: ReadonlySet<GraphEdgeType> = new Set(REASONING_REVERSE_EDGE_TYPES);
const PROVENANCE_ONLY_EDGE_TYPE_SET: ReadonlySet<GraphEdgeType> = new Set(
  REASONING_PROVENANCE_ONLY_EDGE_TYPES,
);
const KNOWN_EDGE_TYPE_SET: ReadonlySet<string> = new Set(GRAPH_EDGE_TYPES);

interface DirectedPatternBranch {
  readonly depth: number;
  readonly directions: readonly GraphPathDirection[];
  readonly hopTypes: readonly (readonly GraphEdgeType[])[];
  readonly statement: string;
  readonly bindEnd: boolean;
  readonly parameters: Readonly<Record<string, unknown>>;
}

const PATTERN_QUERY_CHUNK_SIZE = 4;

/**
 * Runs independent pattern statements in small concurrent batches. A four-hop
 * read expands to sixteen patterns; one HTTP transaction for all sixteen can
 * exceed the transport budget on a cold graph, while four smaller concurrent
 * batches stay bounded and preserve the deterministic result order.
 */
async function runPatternChunks(
  client: Neo4jClient,
  statements: readonly Neo4jStatement[],
): Promise<readonly Neo4jQueryResult[]> {
  const chunks: Neo4jStatement[][] = [];
  for (let index = 0; index < statements.length; index += PATTERN_QUERY_CHUNK_SIZE) {
    chunks.push(statements.slice(index, index + PATTERN_QUERY_CHUNK_SIZE));
  }
  const results = await Promise.all(chunks.map((chunk) => client.run(chunk)));
  return results.flat();
}

export function createNeo4jGraphPathReader(client: Neo4jClient): GraphPathReader {
  return {
    async findPaths(input) {
      const startId = requiredPathId(input.startId, "startId");
      const endId = input.endId === undefined ? null : requiredPathId(input.endId, "endId");
      const relationshipTypes = normalizeRelationshipTypes(input.relationshipTypes);
      const { minHops, maxHops } = normalizePathDepth(input.minHops, input.maxHops);
      const limit = normalizePathLimit(input.limit);
      const { branches, skippedPatterns } = buildPatternBranches(
        startId,
        endId,
        relationshipTypes,
        minHops,
        maxHops,
        limit,
      );
      if (branches.length === 0) {
        throw new GraphReasoningPatternError(
          "No legal directed reasoning pattern exists for the requested relationship types and depth",
        );
      }

      // The path read and its publication diagnostics are independent. Running
      // them together keeps a four-hop request inside the transport budget
      // instead of serializing two full pattern batches.
      const [results, publication] = await Promise.all([
        runPatternChunks(
          client,
          branches.map((branch) => ({
            statement: branch.statement,
            parameters: branch.parameters,
          })),
        ),
        readPublicationDiagnostics(client, branches),
      ]);

      const byKey = new Map<
        string,
        { readonly path: ReasoningGraphPath; readonly provenance: GraphPathProvenance }
      >();
      let anyBranchMore = false;
      for (const [index, branch] of branches.entries()) {
        const result = results[index];
        const rows = result?.rows ?? [];
        if (rows.length > limit) anyBranchMore = true;
        for (const row of rows) {
          const parsed = parseReasoningPath(
            row.path,
            branch.directions,
            branch.hopTypes,
            startId,
            endId,
          );
          if (!parsed) continue;
          const key = reasoningPathKey(parsed.path);
          if (!byKey.has(key)) byKey.set(key, parsed);
        }
      }

      const entries = [...byKey.values()].sort((left, right) =>
        compareReasoningPaths(left.path, right.path),
      );
      const truncated = anyBranchMore || entries.length > limit;
      const selected = entries.slice(0, limit);
      return {
        paths: selected.map((entry) => entry.path),
        provenance: selected.map((entry) => entry.provenance),
        returned: selected.length,
        total: truncated ? null : entries.length,
        truncated,
        cursor:
          truncated && selected.length > 0
            ? selected[selected.length - 1]!.provenance.pathKey
            : null,
        diagnostics: {
          candidatePaths: publication.candidatePaths,
          evaluatedPatterns: branches.length,
          filteredByPublication: {
            paths: publication.filteredPaths,
            nodes: publication.unpublishedNodes,
            edges: publication.unpublishedEdges,
          },
          allowlistSkippedPatterns: skippedPatterns,
          reasonCodes: publicationReasonCodes(publication.filteredPaths, skippedPatterns),
        },
      };
    },
  };
}

function requiredPathId(value: unknown, name: string): string {
  const id = nonEmptyString(value);
  if (!id) throw new Error(`Graph path ${name} must be a non-empty canonical id`);
  return id;
}

function normalizeRelationshipTypes(values: readonly GraphEdgeType[]): readonly GraphEdgeType[] {
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error("Graph path relationshipTypes must contain at least one kg-v1 edge type");
  }
  const types = new Set<GraphEdgeType>();
  for (const value of values) {
    if (typeof value !== "string" || !KNOWN_EDGE_TYPE_SET.has(value) || !isGraphEdgeType(value)) {
      throw new GraphReasoningPatternError(`Unknown kg-v1 relationship type: ${String(value)}`);
    }
    types.add(value);
  }
  return [...types].sort(compareText);
}

function normalizePathDepth(
  minValue: number | undefined,
  maxValue: number | undefined,
): { readonly minHops: number; readonly maxHops: number } {
  const minHops = minValue ?? 1;
  const maxHops = maxValue ?? REASONING_MAX_DEPTH;
  if (!Number.isInteger(minHops) || minHops < 1) {
    throw new Error("Graph path minHops must be an integer of at least 1");
  }
  if (!Number.isInteger(maxHops) || maxHops < 1) {
    throw new Error("Graph path maxHops must be an integer of at least 1");
  }
  if (maxHops > REASONING_MAX_DEPTH) throw new GraphReasoningDepthError(maxHops);
  if (minHops > maxHops) {
    throw new Error("Graph path minHops must not exceed maxHops");
  }
  return { minHops, maxHops };
}

function normalizePathLimit(value: number | undefined): number {
  const limit = value ?? DEFAULT_PATH_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PATH_LIMIT) {
    throw new Error(`Graph path limit must be an integer between 1 and ${MAX_PATH_LIMIT}`);
  }
  return limit;
}

function buildPatternBranches(
  startId: string,
  endId: string | null,
  relationshipTypes: readonly GraphEdgeType[],
  minHops: number,
  maxHops: number,
  limit: number,
): {
  readonly branches: readonly DirectedPatternBranch[];
  readonly skippedPatterns: number;
} {
  const branches: DirectedPatternBranch[] = [];
  let skippedPatterns = 0;
  for (let depth = minHops; depth <= maxHops; depth += 1) {
    const directionTuples = directedPatternTuples(depth);
    for (const directions of directionTuples) {
      const hopTypes = hopTypesForDirections(relationshipTypes, directions, depth);
      if (hopTypes.some((types) => types.length === 0)) {
        skippedPatterns += 1;
        continue;
      }
      branches.push({
        depth,
        directions,
        hopTypes,
        statement: pathStatement(directions, endId !== null),
        bindEnd: endId !== null,
        parameters: {
          startId,
          endId,
          types1: hopTypes[0],
          ...(depth > 1
            ? Object.fromEntries(
                hopTypes.slice(1).map((types, index) => [`types${index + 2}`, types]),
              )
            : {}),
          limit: limit + 1,
          ...publishedParameters(),
        },
      });
    }
  }
  return { branches, skippedPatterns };
}

function hopTypesForDirections(
  relationshipTypes: readonly GraphEdgeType[],
  directions: readonly GraphPathDirection[],
  depth: number,
): readonly (readonly GraphEdgeType[])[] {
  return directions.map((direction, index) => {
    const atTerminalHop = index === depth - 1;
    const legalTypes = atTerminalHop
      ? relationshipTypes
      : relationshipTypes.filter((type) => !PROVENANCE_ONLY_EDGE_TYPE_SET.has(type));
    return direction === "forward"
      ? legalTypes
      : legalTypes.filter((type) => REVERSE_EDGE_TYPE_SET.has(type));
  });
}

function directedPatternTuples(depth: number): readonly (readonly GraphPathDirection[])[] {
  let tuples: GraphPathDirection[][] = [[]];
  for (let index = 0; index < depth; index += 1) {
    tuples = tuples.flatMap((tuple) => [
      [...tuple, "forward"],
      [...tuple, "reverse"],
    ]);
  }
  return tuples;
}

function endBinding(bindEnd: boolean): string {
  return bindEnd
    ? `MATCH (end:GraphEntity)
WHERE coalesce(end.id, end.candidateClusterId) = $endId
`
    : "";
}

function pathStatement(directions: readonly GraphPathDirection[], bindEnd: boolean): string {
  let pattern = "(start:GraphEntity)";
  for (const [index, direction] of directions.entries()) {
    const variable = `r${index + 1}`;
    const node = index === directions.length - 1 ? "end" : `n${index + 1}`;
    pattern += `${relationshipPattern(variable, index, direction)}(${node}:GraphEntity)`;
  }

  return `MATCH (start:GraphEntity)
WHERE coalesce(start.id, start.candidateClusterId) = $startId
${endBinding(bindEnd)}MATCH p = ${pattern}
WHERE all(node IN nodes(p) WHERE
  node:GraphEntity
  AND coalesce(node.id, node.candidateClusterId) IS NOT NULL
  AND node.publicationState = $published
  AND node.reviewState = $approved
  AND node.observationState = $promoted
)
  AND ($endId IS NULL OR coalesce(end.id, end.candidateClusterId) = $endId)
RETURN {
  nodes: [node IN nodes(p) | {
    id: coalesce(node.id, node.candidateClusterId),
    labels: labels(node),
    properties: properties(node)
  }],
  relationships: [edge IN relationships(p) | {
    type: type(edge),
    startNodeId: coalesce(startNode(edge).id, startNode(edge).candidateClusterId),
    endNodeId: coalesce(endNode(edge).id, endNode(edge).candidateClusterId),
    properties: properties(edge)
  }]
} AS path
ORDER BY coalesce(end.id, end.candidateClusterId) ASC,
  [node IN nodes(p) | coalesce(node.id, node.candidateClusterId)] ASC,
  [edge IN relationships(p) | type(edge)] ASC
LIMIT $limit`;
}

function relationshipPattern(
  variable: string,
  index: number,
  direction: GraphPathDirection,
  includePublication = true,
): string {
  const lifecycle = includePublication
    ? `
    AND ${variable}.publicationState = $published
    AND ${variable}.reviewState = $approved
    AND ${variable}.observationState = $promoted`
    : "";
  const predicate = `type(${variable}) IN $types${index + 1}${lifecycle}`;
  return direction === "forward"
    ? `-[${variable} WHERE ${predicate}]->`
    : `<-[${variable} WHERE ${predicate}]-`;
}

function diagnosticStatement(directions: readonly GraphPathDirection[], bindEnd: boolean): string {
  let pattern = "(start:GraphEntity)";
  for (const [index, direction] of directions.entries()) {
    const variable = `r${index + 1}`;
    const node = index === directions.length - 1 ? "end" : `n${index + 1}`;
    pattern += `${relationshipPattern(variable, index, direction, false)}(${node}:GraphEntity)`;
  }

  const nodePublished = `node.publicationState = $published
      AND node.reviewState = $approved
      AND node.observationState = $promoted`;
  const edgePublished = `edge.publicationState = $published
      AND edge.reviewState = $approved
      AND edge.observationState = $promoted`;

  return `MATCH (start:GraphEntity)
WHERE coalesce(start.id, start.candidateClusterId) = $startId
${endBinding(bindEnd)}MATCH p = ${pattern}
WHERE ($endId IS NULL OR coalesce(end.id, end.candidateClusterId) = $endId)
RETURN count(*) AS candidatePaths,
  sum(CASE WHEN all(node IN nodes(p) WHERE ${nodePublished})
       AND all(edge IN relationships(p) WHERE ${edgePublished})
    THEN 0 ELSE 1 END) AS filteredPaths,
  sum(size([node IN nodes(p) WHERE NOT (${nodePublished})])) AS unpublishedNodes,
  sum(size([edge IN relationships(p) WHERE NOT (${edgePublished})])) AS unpublishedEdges`;
}

interface PublicationDiagnostics {
  readonly candidatePaths: number;
  readonly filteredPaths: number;
  readonly unpublishedNodes: number;
  readonly unpublishedEdges: number;
}

async function readPublicationDiagnostics(
  client: Neo4jClient,
  branches: readonly DirectedPatternBranch[],
): Promise<PublicationDiagnostics> {
  const results = await runPatternChunks(
    client,
    branches.map((branch) => ({
      statement: diagnosticStatement(branch.directions, branch.bindEnd),
      parameters: branch.parameters,
    })),
  );

  const total = {
    candidatePaths: 0,
    filteredPaths: 0,
    unpublishedNodes: 0,
    unpublishedEdges: 0,
  };
  for (const result of results) {
    for (const row of result.rows) {
      total.candidatePaths += nonNegativeInteger(row.candidatePaths);
      total.filteredPaths += nonNegativeInteger(row.filteredPaths);
      total.unpublishedNodes += nonNegativeInteger(row.unpublishedNodes);
      total.unpublishedEdges += nonNegativeInteger(row.unpublishedEdges);
    }
  }
  return total;
}

function nonNegativeInteger(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}

function publicationReasonCodes(
  filteredPaths: number,
  skippedPatterns: number,
): GraphReasoningPathDiagnostics["reasonCodes"] {
  const codes: ("filtered_by_publication_gate" | "edge_type_not_allowed")[] = [];
  if (filteredPaths > 0) codes.push("filtered_by_publication_gate");
  if (skippedPatterns > 0) codes.push("edge_type_not_allowed");
  return codes;
}

function parseReasoningPath(
  value: unknown,
  directions: readonly GraphPathDirection[],
  hopTypes: readonly (readonly GraphEdgeType[])[],
  startId: string,
  endId: string | null,
): { readonly path: ReasoningGraphPath; readonly provenance: GraphPathProvenance } | null {
  if (!isRecord(value) || !Array.isArray(value.nodes) || !Array.isArray(value.relationships)) {
    return null;
  }
  if (value.nodes.length !== directions.length + 1) return null;
  if (value.relationships.length !== directions.length) return null;

  const nodes: GraphNode[] = [];
  for (const rawNode of value.nodes) {
    const node = parseReasoningNode(rawNode);
    if (!node) return null;
    nodes.push(node);
  }
  if (nodes[0]?.id !== startId) return null;
  if (endId !== null && nodes.at(-1)?.id !== endId) return null;

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const edges: GraphEdge[] = [];
  for (const [index, rawEdge] of value.relationships.entries()) {
    const parsed = parseReasoningEdge(rawEdge);
    if (!parsed) return null;
    const current = nodes[index]!;
    const next = nodes[index + 1]!;
    const direction = directions[index]!;
    const connected =
      direction === "forward"
        ? parsed.from === current.id && parsed.to === next.id
        : parsed.from === next.id && parsed.to === current.id;
    if (!connected) return null;
    if (!hopTypes[index]!.includes(parsed.type)) return null;

    const from = nodeById.get(parsed.from);
    const to = nodeById.get(parsed.to);
    if (!from || !to) return null;
    edges.push({
      type: parsed.type,
      from: parsed.from,
      to: parsed.to,
      fromLabel: from.label,
      toLabel: to.label,
      properties: parsed.properties,
    });
  }

  const path = { nodes, edges };
  return {
    path,
    provenance: aggregatePathProvenance(value.nodes, value.relationships, reasoningPathKey(path)),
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

function parseReasoningNode(value: unknown, requirePublished = true): GraphNode | null {
  if (!isRecord(value) || !isRecord(value.properties)) return null;
  const id = nonEmptyString(value.id);
  if (!id) return null;
  if (!Array.isArray(value.labels)) return null;
  if (!value.labels.every((label) => typeof label === "string" && label.length > 0)) return null;
  if (requirePublished && !isPublishedGraphRecord(value.properties)) return null;

  const knownTypes = (value.labels as string[]).filter(isGraphNodeLabel).sort(compareText);
  const label = knownTypes[0];
  if (!label) return null;

  return {
    id,
    label,
    properties: validatorProperties(value.properties),
  };
}

function parseReasoningEdge(
  value: unknown,
  requirePublished = true,
): {
  readonly type: GraphEdgeType;
  readonly from: string;
  readonly to: string;
  readonly properties: GraphEdge["properties"];
} | null {
  if (!isRecord(value) || !isRecord(value.properties)) return null;
  const type = nonEmptyString(value.type);
  const from = nonEmptyString(value.startNodeId);
  const to = nonEmptyString(value.endNodeId);
  if (!type || !isGraphEdgeType(type) || !from || !to) return null;
  if (requirePublished && !isPublishedGraphRecord(value.properties)) return null;
  return {
    type,
    from,
    to,
    properties: validatorProperties(value.properties),
  };
}

function aggregatePathProvenance(
  rawNodes: readonly unknown[],
  rawEdges: readonly unknown[],
  pathKey: string,
): GraphPathProvenance {
  const buildIds = new Set<string>();
  const updatedAts = new Set<string>();
  const sourceIds = new Set<string>();
  const artifactIds = new Set<string>();

  for (const record of [...rawNodes, ...rawEdges]) {
    if (!isRecord(record) || !isRecord(record.properties)) continue;
    addStringValues(buildIds, record.properties, "buildId", "buildIds");
    addStringValues(updatedAts, record.properties, "updatedAt", "updatedAts");
    addStringValues(sourceIds, record.properties, "sourceId", "sourceIds");
    addStringValues(artifactIds, record.properties, "artifactId", "artifactIds");
  }

  return {
    pathKey,
    buildIds: [...buildIds].sort(compareText),
    updatedAts: [...updatedAts].sort(compareText),
    sourceIds: [...sourceIds].sort(compareText),
    artifactIds: [...artifactIds].sort(compareText),
  };
}

function addStringValues(
  target: Set<string>,
  properties: Readonly<Record<string, unknown>>,
  singular: string,
  plural: string,
): void {
  for (const key of [singular, plural]) {
    const value = properties[key];
    if (typeof value === "string" && value.trim()) target.add(value.trim());
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (typeof entry === "string" && entry.trim()) target.add(entry.trim());
      }
    }
  }
}

function reasoningPathKey(path: ReasoningGraphPath): string {
  const nodes = path.nodes.map((node) => node.id).join("\u0000");
  const edges = path.edges
    .map((edge) => `${edge.type}\u0000${edge.from}\u0000${edge.to}`)
    .join("\u0001");
  return `${nodes}\u0002${edges}`;
}

function compareReasoningPaths(left: ReasoningGraphPath, right: ReasoningGraphPath): number {
  const depth = left.edges.length - right.edges.length;
  if (depth !== 0) return depth;
  const end = compareText(left.nodes.at(-1)!.id, right.nodes.at(-1)!.id);
  if (end !== 0) return end;
  const nodeOrder = compareStringLists(
    left.nodes.map((node) => node.id),
    right.nodes.map((node) => node.id),
  );
  if (nodeOrder !== 0) return nodeOrder;
  return compareStringLists(
    left.edges.map((edge) => `${edge.type}:${edge.from}>${edge.to}`),
    right.edges.map((edge) => `${edge.type}:${edge.from}>${edge.to}`),
  );
}

function compareStringLists(left: readonly string[], right: readonly string[]): number {
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const delta = compareText(left[index]!, right[index]!);
    if (delta !== 0) return delta;
  }
  return left.length - right.length;
}

// ---------------------------------------------------------------------------
// T3 — runtime evidence bundle (R-10)
// ---------------------------------------------------------------------------

export interface GraphReasoningBuildContext {
  readonly buildId: string;
  readonly artifactSha256: string;
  readonly edgeCounts: Readonly<Partial<Record<GraphEdgeType, number>>>;
}

export interface GraphReasoningClaimRequest {
  readonly claimId?: string;
  readonly medicineId: string;
  readonly sectionCode: string;
  readonly field: string;
  readonly value: string;
  /** Optional source binding; the first published source in the chain is used otherwise. */
  readonly sourceId?: string;
  readonly rowId?: string;
  readonly observedAt?: string;
  readonly claimScope?: "clinical" | "registration";
}

export interface GraphReasoningEdgeReference {
  readonly type: GraphEdgeType;
  readonly from: string;
  readonly to: string;
  readonly direction: GraphPathDirection;
}

export interface GraphReasoningEvidenceItem {
  readonly evidenceId: string;
  readonly claimId: string;
  readonly kind: "registry_fact";
  readonly edgeReferences: readonly GraphReasoningEdgeReference[];
}

export interface GraphReasoningEvidenceBundle {
  /** Exactly the input Person 1's deterministic conclusion engine consumes. */
  readonly input: ReasoningConclusionInput;
  /** Bundle-level ids and edge references required by R-10. */
  readonly evidenceItems: readonly GraphReasoningEvidenceItem[];
  readonly pathProvenance: GraphPathProvenance;
}

export interface GraphReasoningBundleAssemblerInput {
  readonly question?: string;
  readonly path: ReasoningGraphPath;
  readonly pathProvenance?: GraphPathProvenance;
  /** Must include the path and the registry chain the claim rests on. */
  readonly graph: GraphBatch;
  readonly build: GraphReasoningBuildContext;
  readonly claim: GraphReasoningClaimRequest;
  readonly absence?: {
    readonly request: MissingEvidenceRequest;
    readonly graph: GraphBatch;
  };
}

export interface GraphReasoningBundleReadRequest {
  readonly question?: string;
  readonly startId: string;
  readonly endId?: string;
  readonly relationshipTypes: readonly GraphEdgeType[];
  readonly minHops?: number;
  readonly maxHops?: number;
  readonly limit?: number;
  readonly claim: GraphReasoningClaimRequest;
  readonly absence?: MissingEvidenceRequest;
}

export interface GraphReasoningBundleReadResult {
  readonly bundles: readonly GraphReasoningEvidenceBundle[];
  readonly returned: number;
  readonly total: number | null;
  readonly truncated: boolean;
  readonly cursor: string | null;
  readonly diagnostics: GraphReasoningPathDiagnostics;
}

/**
 * User-facing bundle reads are capped at two hops. Deeper reads remain
 * available through the diagnostic path reader, where the caller can budget
 * the slower four-hop traversal explicitly.
 */
export const MAX_BUNDLE_HOPS = 2;

export interface GraphReasoningBundleReader {
  readBundles(request: GraphReasoningBundleReadRequest): Promise<GraphReasoningBundleReadResult>;
}

export class GraphReasoningBundleError extends Error {
  readonly code:
    | "invalid_build_context"
    | "absence_candidates_truncated"
    | "registry_chain_truncated";

  constructor(code: GraphReasoningBundleError["code"], message: string) {
    super(message);
    this.name = "GraphReasoningBundleError";
    this.code = code;
  }
}

const ABSENCE_CANDIDATE_LIMIT = 200;
const REGISTRY_CHAIN_LIMIT = 200;
const SHA256_HEX = /^[a-f0-9]{64}$/u;

const REGISTRY_CHAIN_QUERY = `MATCH (product:MedicinalProduct)-[r:REGISTERED_IN]->(source:Source)
WHERE coalesce(product.id, product.candidateClusterId) IN $productIds
  AND product.publicationState = $published
  AND product.reviewState = $approved
  AND product.observationState = $promoted
  AND r.publicationState = $published
  AND r.reviewState = $approved
  AND r.observationState = $promoted
  AND source.publicationState = $published
  AND source.reviewState = $approved
  AND source.observationState = $promoted
RETURN {
  product: {
    id: coalesce(product.id, product.candidateClusterId),
    labels: labels(product),
    properties: properties(product)
  },
  relationship: {
    type: type(r),
    startNodeId: coalesce(startNode(r).id, startNode(r).candidateClusterId),
    endNodeId: coalesce(endNode(r).id, endNode(r).candidateClusterId),
    properties: properties(r)
  },
  source: {
    id: coalesce(source.id, source.candidateClusterId),
    labels: labels(source),
    properties: properties(source)
  }
} AS chain
ORDER BY coalesce(product.id, product.candidateClusterId) ASC,
  coalesce(source.sourceId, source.id, source.candidateClusterId) ASC
LIMIT $limit`;

const ABSENCE_CANDIDATE_QUERY = `MATCH (from:GraphEntity)-[r WHERE type(r) = $edgeType]->(to:GraphEntity)
WHERE coalesce(from.id, from.candidateClusterId) = $fromId
  AND ($toId IS NULL OR coalesce(to.id, to.candidateClusterId) = $toId)
RETURN {
  from: {
    id: coalesce(from.id, from.candidateClusterId),
    labels: labels(from),
    properties: properties(from)
  },
  relationship: {
    type: type(r),
    startNodeId: coalesce(startNode(r).id, startNode(r).candidateClusterId),
    endNodeId: coalesce(endNode(r).id, endNode(r).candidateClusterId),
    properties: properties(r)
  },
  to: {
    id: coalesce(to.id, to.candidateClusterId),
    labels: labels(to),
    properties: properties(to)
  }
} AS candidate
ORDER BY coalesce(to.id, to.candidateClusterId) ASC
LIMIT $limit`;

/** Assemble a Person 1-compatible bundle from already-read graph records. */
export function assembleGraphReasoningEvidenceBundle(
  input: GraphReasoningBundleAssemblerInput,
): GraphReasoningEvidenceBundle {
  const build = normalizeBuildContext(input.build);
  const claimRequest = normalizeClaimRequest(input.claim);
  if (input.path.nodes.length === 0) {
    throw new Error("Evidence bundle path must contain at least one node");
  }
  const pathKey = input.pathProvenance?.pathKey ?? reasoningPathKey(input.path);
  const pathProvenance: GraphPathProvenance = input.pathProvenance ?? {
    pathKey,
    ...collectFlatProvenance(input.path),
  };

  const source = selectSource(input.graph, claimRequest.sourceId);
  const product = input.graph.nodes.find((node) => node.label === "MedicinalProduct");
  const sourceId = stringProperty(source?.properties, "sourceId");
  const productKey = stringProperty(product?.properties, "productKey");
  const claimId =
    claimRequest.claimId ??
    `reasoning-claim:${stableHash([
      pathKey,
      claimRequest.medicineId,
      claimRequest.sectionCode,
      claimRequest.field,
      claimRequest.value,
      sourceId ?? "",
    ])}`;
  const evidenceId = `reasoning-evidence:${stableHash([claimId, pathKey, "registry_fact"])}`;
  const claimSource = sourceFields(source?.properties, claimRequest);
  const evidenceSource = claimSource === undefined ? undefined : { ...claimSource };
  const claimScope =
    claimRequest.claimScope ?? (sourceId === undefined ? undefined : claimScopeForSource(sourceId));
  const lifecycle = lifecycleOf(product ?? input.path.nodes[0]);

  const claim: EvidenceClaimInput = {
    claimId,
    medicineId: claimRequest.medicineId,
    sectionCode: claimRequest.sectionCode,
    field: claimRequest.field,
    value: claimRequest.value,
    ...(claimScope === undefined ? {} : { claimScope }),
    ...(claimSource === undefined ? {} : { source: claimSource }),
    ...(lifecycle === undefined ? {} : { lifecycle }),
    evidence: [
      {
        evidenceId,
        ...(evidenceSource === undefined ? {} : { source: evidenceSource }),
        evidence: {
          kind: "registry_fact",
          graph: input.graph,
          build: { buildId: build.buildId, artifactSha256: build.artifactSha256 },
          ...(sourceId === undefined ? {} : { sourceId }),
          ...(productKey === undefined ? {} : { productKey }),
        },
      },
    ],
  };

  const edgeReferences = collectEdgeReferences(input.path, input.graph);
  const evidenceItems: GraphReasoningEvidenceItem[] = [
    { evidenceId, claimId, kind: "registry_fact", edgeReferences },
  ];

  const absence =
    input.absence === undefined
      ? undefined
      : ({
          request: input.absence.request,
          graph: input.absence.graph,
          buildEdgeCounts: build.edgeCounts,
          build: { buildId: build.buildId, artifactSha256: build.artifactSha256 },
        } satisfies MissingEvidenceDetectionInput);

  return {
    input: {
      ...(input.question === undefined ? {} : { question: input.question }),
      path: input.path,
      claims: [claim],
      ...(absence === undefined ? {} : { absence }),
    },
    evidenceItems,
    pathProvenance,
  };
}

export function createNeo4jGraphReasoningBundleReader(
  client: Neo4jClient,
  options: { readonly build: GraphReasoningBuildContext },
): GraphReasoningBundleReader {
  const build = normalizeBuildContext(options.build);
  const pathReader = createNeo4jGraphPathReader(client);

  return {
    async readBundles(request) {
      if (request.minHops !== undefined && request.minHops > MAX_BUNDLE_HOPS) {
        throw new Error(`Graph reasoning bundle requests support at most ${MAX_BUNDLE_HOPS} hops`);
      }
      const paths = await pathReader.findPaths({
        startId: request.startId,
        ...(request.endId === undefined ? {} : { endId: request.endId }),
        relationshipTypes: request.relationshipTypes,
        ...(request.minHops === undefined ? {} : { minHops: request.minHops }),
        maxHops: Math.min(request.maxHops ?? MAX_BUNDLE_HOPS, MAX_BUNDLE_HOPS),
        ...(request.limit === undefined ? {} : { limit: request.limit }),
      });
      if (paths.paths.length === 0) {
        return {
          bundles: [],
          returned: paths.returned,
          total: paths.total,
          truncated: paths.truncated,
          cursor: paths.cursor,
          diagnostics: paths.diagnostics,
        };
      }

      const absenceGraph =
        request.absence === undefined ? undefined : await loadAbsenceGraph(client, request.absence);
      const chainGraphs = await Promise.all(
        paths.paths.map((path) => loadRegistryChain(client, path)),
      );

      const bundles = paths.paths.map((path, index) =>
        assembleGraphReasoningEvidenceBundle({
          ...(request.question === undefined ? {} : { question: request.question }),
          path,
          pathProvenance: paths.provenance[index],
          graph: mergeGraphBatches(graphFromPath(path), chainGraphs[index]!),
          build,
          claim: request.claim,
          ...(absenceGraph === undefined || request.absence === undefined
            ? {}
            : { absence: { request: request.absence, graph: absenceGraph } }),
        }),
      );

      return {
        bundles,
        returned: paths.returned,
        total: paths.total,
        truncated: paths.truncated,
        cursor: paths.cursor,
        diagnostics: paths.diagnostics,
      };
    },
  };
}

function normalizeBuildContext(build: GraphReasoningBuildContext): GraphReasoningBuildContext {
  const buildId = nonEmptyString(build?.buildId);
  const artifactSha256 = nonEmptyString(build?.artifactSha256);
  if (!buildId || !artifactSha256 || !SHA256_HEX.test(artifactSha256)) {
    throw new GraphReasoningBundleError(
      "invalid_build_context",
      "Reasoning bundles require a non-empty buildId and a lowercase SHA-256 artifact hash",
    );
  }
  const edgeCounts = build.edgeCounts;
  if (!isRecord(edgeCounts)) {
    throw new GraphReasoningBundleError(
      "invalid_build_context",
      "Reasoning bundles require build edge counts",
    );
  }
  return { buildId, artifactSha256, edgeCounts };
}

function normalizeClaimRequest(claim: GraphReasoningClaimRequest): GraphReasoningClaimRequest {
  const medicineId = nonEmptyString(claim?.medicineId);
  const sectionCode = nonEmptyString(claim?.sectionCode);
  const field = nonEmptyString(claim?.field);
  const value = nonEmptyString(claim?.value);
  if (!medicineId || !sectionCode || !field || !value) {
    throw new Error("Reasoning claim requires non-empty medicineId, sectionCode, field and value");
  }
  if (
    claim.claimScope !== undefined &&
    claim.claimScope !== "clinical" &&
    claim.claimScope !== "registration"
  ) {
    throw new Error('Reasoning claim claimScope must be "clinical" or "registration"');
  }
  return {
    ...(claim.claimId === undefined ? {} : { claimId: requiredPathId(claim.claimId, "claimId") }),
    medicineId,
    sectionCode,
    field,
    value,
    ...(claim.sourceId === undefined
      ? {}
      : { sourceId: requiredPathId(claim.sourceId, "sourceId") }),
    ...(claim.rowId === undefined ? {} : { rowId: requiredPathId(claim.rowId, "rowId") }),
    ...(claim.observedAt === undefined
      ? {}
      : { observedAt: requiredPathId(claim.observedAt, "observedAt") }),
    ...(claim.claimScope === undefined ? {} : { claimScope: claim.claimScope }),
  };
}

function selectSource(
  graph: GraphBatch,
  requestedSourceId: string | undefined,
): GraphNode | undefined {
  const sources = graph.nodes
    .filter((node) => node.label === "Source")
    .sort((left, right) =>
      compareText(
        stringProperty(left.properties, "sourceId") ?? left.id,
        stringProperty(right.properties, "sourceId") ?? right.id,
      ),
    );
  if (requestedSourceId === undefined) return sources[0];
  return sources.find(
    (source) => stringProperty(source.properties, "sourceId") === requestedSourceId,
  );
}

function sourceFields(
  properties: Readonly<Record<string, unknown>> | undefined,
  claim: GraphReasoningClaimRequest,
): EvidenceSourceFields | undefined {
  if (properties === undefined) {
    if (
      claim.sourceId === undefined &&
      claim.rowId === undefined &&
      claim.observedAt === undefined
    ) {
      return undefined;
    }
    return {
      ...(claim.sourceId === undefined ? {} : { sourceId: claim.sourceId }),
      ...(claim.rowId === undefined ? {} : { rowId: claim.rowId }),
      ...(claim.observedAt === undefined ? {} : { observedAt: claim.observedAt }),
    };
  }

  const sourceId = stringProperty(properties, "sourceId") ?? claim.sourceId;
  const sourceName = stringProperty(properties, "name");
  const rawLevel = properties.authorityLevel;
  const authorityLevel =
    typeof rawLevel === "number" && Number.isFinite(rawLevel) ? rawLevel : undefined;
  return {
    ...(sourceId === undefined ? {} : { sourceId }),
    ...(sourceName === undefined ? {} : { sourceName }),
    ...(authorityLevel === undefined ? {} : { authorityLevel }),
    ...(claim.rowId === undefined ? {} : { rowId: claim.rowId }),
    ...(claim.observedAt === undefined ? {} : { observedAt: claim.observedAt }),
  };
}

function lifecycleOf(node: GraphNode | undefined): Readonly<Record<string, string>> | undefined {
  if (node === undefined) return undefined;
  const publicationState = stringProperty(node.properties, "publicationState");
  const reviewState = stringProperty(node.properties, "reviewState");
  const observationState = stringProperty(node.properties, "observationState");
  if (!publicationState || !reviewState || !observationState) return undefined;
  return { publicationState, reviewState, observationState };
}

function collectEdgeReferences(
  path: ReasoningGraphPath,
  graph: GraphBatch,
): readonly GraphReasoningEdgeReference[] {
  const byKey = new Map<string, GraphReasoningEdgeReference>();
  for (const [index, edge] of path.edges.entries()) {
    const current = path.nodes[index]!.id;
    const next = path.nodes[index + 1]!.id;
    if (
      (edge.from !== current || edge.to !== next) &&
      (edge.from !== next || edge.to !== current)
    ) {
      throw new Error(`Evidence bundle path edge ${edge.type} is not connected`);
    }
    const direction: GraphPathDirection =
      edge.from === current && edge.to === next ? "forward" : "reverse";
    const reference = { type: edge.type, from: edge.from, to: edge.to, direction };
    byKey.set(edgeReferenceKey(reference), reference);
  }
  for (const edge of graph.edges) {
    const reference: GraphReasoningEdgeReference = {
      type: edge.type,
      from: edge.from,
      to: edge.to,
      direction: "forward",
    };
    const key = edgeReferenceKey(reference);
    if (!byKey.has(key)) byKey.set(key, reference);
  }
  return [...byKey.values()].sort((left, right) =>
    compareText(edgeReferenceKey(left), edgeReferenceKey(right)),
  );
}

function edgeReferenceKey(reference: GraphReasoningEdgeReference): string {
  return `${reference.type}\u0000${reference.from}\u0000${reference.to}\u0000${reference.direction}`;
}

function collectFlatProvenance(path: ReasoningGraphPath): Omit<GraphPathProvenance, "pathKey"> {
  const buildIds = new Set<string>();
  const updatedAts = new Set<string>();
  const sourceIds = new Set<string>();
  const artifactIds = new Set<string>();
  for (const properties of [
    ...path.nodes.map((node) => node.properties),
    ...path.edges.map((edge) => edge.properties),
  ]) {
    addStringValues(buildIds, properties, "buildId", "buildIds");
    addStringValues(updatedAts, properties, "updatedAt", "updatedAts");
    addStringValues(sourceIds, properties, "sourceId", "sourceIds");
    addStringValues(artifactIds, properties, "artifactId", "artifactIds");
  }
  return {
    buildIds: [...buildIds].sort(compareText),
    updatedAts: [...updatedAts].sort(compareText),
    sourceIds: [...sourceIds].sort(compareText),
    artifactIds: [...artifactIds].sort(compareText),
  };
}

function graphFromPath(path: ReasoningGraphPath): GraphBatch {
  return { nodes: [...path.nodes], edges: [...path.edges] };
}

function mergeGraphBatches(...batches: readonly GraphBatch[]): GraphBatch {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  for (const batch of batches) {
    for (const node of batch.nodes) if (!nodes.has(node.id)) nodes.set(node.id, node);
    for (const edge of batch.edges) {
      const key = `${edge.type}|${edge.from}|${edge.to}`;
      if (!edges.has(key)) edges.set(key, edge);
    }
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

async function loadRegistryChain(
  client: Neo4jClient,
  path: ReasoningGraphPath,
): Promise<GraphBatch> {
  const productIds = path.nodes
    .filter((node) => node.label === "MedicinalProduct")
    .map((node) => node.id)
    .sort(compareText);
  if (productIds.length === 0) return { nodes: [], edges: [] };

  const rows = await client.query(REGISTRY_CHAIN_QUERY, {
    productIds,
    limit: REGISTRY_CHAIN_LIMIT + 1,
    ...publishedParameters(),
  });
  if (rows.length > REGISTRY_CHAIN_LIMIT) {
    throw new GraphReasoningBundleError(
      "registry_chain_truncated",
      "Registry evidence chain exceeded its bounded read",
    );
  }

  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  for (const row of rows) {
    if (!isRecord(row.chain)) continue;
    const product = parseReasoningNode(row.chain.product);
    const relationship = parseReasoningEdge(row.chain.relationship);
    const source = parseReasoningNode(row.chain.source);
    if (!product || !relationship || !source) continue;
    nodes.set(product.id, product);
    nodes.set(source.id, source);
    edges.set(`${relationship.type}|${relationship.from}|${relationship.to}`, {
      type: relationship.type,
      from: relationship.from,
      to: relationship.to,
      fromLabel: product.label,
      toLabel: source.label,
      properties: relationship.properties,
    });
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

async function loadAbsenceGraph(
  client: Neo4jClient,
  request: MissingEvidenceRequest,
): Promise<GraphBatch> {
  const edgeType = request.edgeType;
  if (!isGraphEdgeType(edgeType)) {
    throw new Error(`Unknown kg-v1 relationship type: ${String(edgeType)}`);
  }
  const fromId = requiredPathId(request.from, "absence.from");
  const toId = request.to === undefined ? null : requiredPathId(request.to, "absence.to");

  const rows = await client.query(ABSENCE_CANDIDATE_QUERY, {
    edgeType,
    fromId,
    toId,
    limit: ABSENCE_CANDIDATE_LIMIT + 1,
  });
  if (rows.length > ABSENCE_CANDIDATE_LIMIT) {
    throw new GraphReasoningBundleError(
      "absence_candidates_truncated",
      `Absence check for ${edgeType} exceeded ${ABSENCE_CANDIDATE_LIMIT} candidates`,
    );
  }

  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  for (const row of rows) {
    if (!isRecord(row.candidate)) continue;
    const from = parseReasoningNode(row.candidate.from, false);
    const relationship = parseReasoningEdge(row.candidate.relationship, false);
    const to = parseReasoningNode(row.candidate.to, false);
    if (!from || !relationship || !to) continue;
    nodes.set(from.id, from);
    nodes.set(to.id, to);
    edges.set(`${relationship.type}|${relationship.from}|${relationship.to}`, {
      type: relationship.type,
      from: relationship.from,
      to: relationship.to,
      fromLabel: from.label,
      toLabel: to.label,
      properties: relationship.properties,
    });
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

function stringProperty(
  properties: Readonly<Record<string, unknown>> | undefined,
  key: string,
): string | undefined {
  if (!properties) return undefined;
  const value = properties[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function stableHash(parts: readonly string[]): string {
  return createHash("sha256").update(parts.join("\u0000"), "utf8").digest("hex");
}
