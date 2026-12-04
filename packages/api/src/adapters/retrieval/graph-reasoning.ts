/**
 * Read-only entity resolution for graph reasoning (T1).
 *
 * Resolution is exact after normalisation: a canonical id, an exact folded
 * label, or an exact folded alias. Substring matching is deliberately excluded:
 * a query for `DOLIPRANE` must never resolve `CODOLIPRANE` as a side effect.
 *
 * The resolver returns every exact candidate with its match basis so the caller
 * can surface ambiguity instead of silently choosing by label rank. It performs
 * no path traversal; the bounded multi-hop reader is a separate step.
 */
import {
  GRAPH_NODE_LABELS,
  GRAPH_PUBLISHED_RECORD,
  foldKgText,
  isGraphNodeLabel,
  isPublishedGraphRecord,
  type GraphNodeLabel,
} from "@repo/modules/retrieval";
import type { Neo4jClient } from "./neo4j-http";

export const DEFAULT_ENTITY_CANDIDATE_LIMIT = 20;
export const MAX_ENTITY_CANDIDATE_LIMIT = 50;

export type GraphEntityMatchBasis = "exact_id" | "exact_label" | "exact_alias";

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
  readonly properties: Readonly<Record<string, unknown>>;
}

export interface GraphEntityResolutionResult {
  readonly candidates: readonly GraphEntityCandidate[];
  /** True when another exact match may exist beyond the requested limit. */
  readonly truncated: boolean;
}

export interface GraphEntityResolver {
  resolve(request: GraphEntityResolutionRequest): Promise<GraphEntityResolutionResult>;
}

/**
 * Neo4j has no Unicode normalisation function, so this static chain mirrors
 * `foldKgText` for the corpus languages. The expression is always applied to a
 * fixed property path; user input remains a parameter.
 */
const FOLDS: ReadonlyArray<readonly [string, string]> = [
  ["à", "a"],
  ["á", "a"],
  ["â", "a"],
  ["ã", "a"],
  ["ä", "a"],
  ["å", "a"],
  ["ç", "c"],
  ["è", "e"],
  ["é", "e"],
  ["ê", "e"],
  ["ë", "e"],
  ["ì", "i"],
  ["í", "i"],
  ["î", "i"],
  ["ï", "i"],
  ["ñ", "n"],
  ["ò", "o"],
  ["ó", "o"],
  ["ô", "o"],
  ["õ", "o"],
  ["ö", "o"],
  ["ù", "u"],
  ["ú", "u"],
  ["û", "u"],
  ["ü", "u"],
  ["ý", "y"],
  ["ÿ", "y"],
  ["œ", "oe"],
  ["æ", "ae"],
  ["أ", "ا"],
  ["إ", "ا"],
  ["آ", "ا"],
  ["ٱ", "ا"],
  ["ى", "ي"],
  ["ة", "ه"],
  ["\u064b", ""],
  ["\u064c", ""],
  ["\u064d", ""],
  ["\u064e", ""],
  ["\u064f", ""],
  ["\u0650", ""],
  ["\u0651", ""],
  ["\u0652", ""],
  ["\u0653", ""],
  ["\u0654", ""],
  ["\u0655", ""],
  ["\u0656", ""],
  ["\u0657", ""],
  ["\u0658", ""],
  ["\u0670", ""],
  ["\u0640", ""],
  ["’", "'"],
  ["‘", "'"],
  ["`", "'"],
];

function cypherString(value: string): string {
  return `'${value.replace(/\\/gu, "\\\\").replace(/'/gu, "\\'")}'`;
}

/** Static, injection-safe mirror of `foldKgText` for a fixed property path. */
function foldedExpression(expression: string): string {
  return FOLDS.reduce(
    (current, [from, to]) => `replace(${current}, ${cypherString(from)}, ${cypherString(to)})`,
    `trim(toLower(${expression}))`,
  );
}

const ENTITY_RESOLUTION_QUERY = `MATCH (entity:GraphEntity)
WITH entity,
     coalesce(entity.id, entity.candidateClusterId) AS entityId,
     [name IN coalesce(entity.aliases, []) + [coalesce(entity.label, '')]
       WHERE ${foldedExpression("name")} = $term] AS exactNames
WHERE entityId IS NOT NULL
  AND entity.publicationState = $published
  AND entity.reviewState = $approved
  AND entity.observationState = $promoted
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

const KNOWN_LABEL_SET: ReadonlySet<string> = new Set(GRAPH_NODE_LABELS);

export function createNeo4jGraphEntityResolver(client: Neo4jClient): GraphEntityResolver {
  return {
    async resolve(input) {
      const selector = normalizeSelector(input);
      const labels = normalizeLabels(input.labels);
      const limit = normalizeLimit(input.limit);
      const term = selector.term === undefined ? null : foldKgText(selector.term);
      const id = selector.id ?? null;

      const rows = await client.query(ENTITY_RESOLUTION_QUERY, {
        id,
        term,
        labels,
        limit: limit + 1,
        ...GRAPH_PUBLISHED_RECORD,
      });

      const candidates = new Map<string, GraphEntityCandidate>();
      for (const row of rows) {
        const candidate = parseCandidate(row.candidate, id, term, labels);
        if (candidate && !candidates.has(candidate.id)) candidates.set(candidate.id, candidate);
      }

      const ordered = [...candidates.values()].sort((left, right) =>
        compareText(left.id, right.id),
      );
      return {
        candidates: ordered.slice(0, limit),
        // Conservatively true when the bounded read may have omitted a match,
        // even if some returned rows were invalid and were skipped.
        truncated: rows.length > limit || ordered.length > limit,
      };
    },
  };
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
