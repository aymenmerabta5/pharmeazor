import {
  FOLD_PAIRS,
  GRAPH_PUBLISHED_RECORD,
  GRAPH_SCHEMA_VERSION,
  foldKgText,
  isPublishedGraphRecord,
  resolveMedicineName,
  type NameEntityKind,
  type NameIndexEntry,
  type NameVerdict,
} from "@repo/modules/retrieval";
import { readEntityNameIndex } from "./graph-reasoning";
import type { Neo4jClient } from "./neo4j-http";

/**
 * Read published graph evidence from Neo4j.
 *
 * This adapter is deliberately read-only and narrow:
 *
 * - it starts from `GraphEntity` nodes that match the query terms;
 * - it expands one hop through a relationship whose endpoints and relationship
 *   are all published;
 * - it returns only `Evidence` nodes attached to those entities whose kind is
 *   `text_span` and whose `artifactId` and `quote` can bridge to a chunk.
 *
 * The Cypher predicates and `isPublishedGraphRecord` both enforce the same
 * gate. The registry build writes already-published records; the candidate
 * importer writes records without a lifecycle state until a separate
 * publication stage promotes them, so this reader ignores those. That is
 * intentional: an empty graph arm is correct, a candidate leak is not.
 */

export interface GraphEvidenceReadInput {
  /** Query terms from the retrieval service; folded again here. */
  readonly terms: readonly string[];
}

export interface GraphEvidenceLimits {
  readonly entityLimit: number;
  readonly neighborLimit: number;
  readonly evidenceLimit: number;
}

export interface GraphEvidence {
  readonly evidenceId: string;
  readonly entityId: string;
  readonly artifactId: string;
  readonly quote: string;
  readonly score: number;
}

/**
 * An entity that resolved to one or more corpus dossiers.
 *
 * This is the structural half of the graph arm: a brand, substance or class
 * node carries the `medicineIds` of the register products connected to it.
 * The bridge turns those ids into chunks, which is how a query that names a
 * brand the corpus never spells out still reaches the right documents.
 */
export interface GraphAnchor {
  readonly entityId: string;
  readonly score: number;
  readonly medicineIds: readonly string[];
}

export interface PublishedGraph {
  readonly evidence: readonly GraphEvidence[];
  readonly anchors: readonly GraphAnchor[];
  /**
   * Published build id recorded on the matched entities. Null when nothing
   * matched or when two builds are visible at once (an interrupted apply),
   * because naming one of two graphs would be a false provenance claim.
   */
  readonly buildId: string | null;
  /**
   * What the measured register-name resolver made of each query term. An
   * ambiguous term keeps every candidate; the caller reports it instead of
   * choosing one.
   */
  readonly nameResolution: GraphNameResolution;
}

export interface GraphTermNameResolution {
  readonly term: string;
  readonly verdict: NameVerdict;
  readonly candidateIds: readonly string[];
  /** Further fuzzy rivals inside the edit budget, as a risk signal. */
  readonly nearMatchIds: readonly string[];
  /** True when the resolver's candidate cap dropped a match for this term. */
  readonly truncated: boolean;
}

export interface GraphNameResolution {
  readonly terms: readonly GraphTermNameResolution[];
  /** Terms with more than one legitimate candidate. None is chosen. */
  readonly ambiguousTerms: readonly string[];
  readonly unresolvedTerms: readonly string[];
  /** True when any term hit the resolver's candidate cap. */
  readonly truncated: boolean;
  /** True when the bounded published name index hit its cap. */
  readonly indexTruncated: boolean;
}

interface ScoredEntity {
  readonly score: number;
  readonly isSeed: boolean;
  readonly medicineIds: readonly string[];
}

const DEFAULT_LIMITS: GraphEvidenceLimits = {
  entityLimit: 24,
  neighborLimit: 48,
  evidenceLimit: 160,
};

/**
 * Quote a value for a Cypher string literal.
 *
 * The fold table contains an apostrophe (`’` normalises to `'`), and an
 * unescaped `'` closes the literal and breaks the whole statement. Cypher uses
 * backslash escapes, not SQL's doubled quote.
 */
function cypherString(value: string): string {
  return `'${value.replace(/\\/gu, "\\\\").replace(/'/gu, "\\'")}'`;
}

function foldedExpression(expression: string): string {
  return FOLD_PAIRS.reduce(
    (current, [from, to]) => `replace(${current}, ${cypherString(from)}, ${cypherString(to)})`,
    `toLower(${expression})`,
  );
}

const ENTITY_QUERY = `MATCH (seed:GraphEntity)
WHERE seed.publicationState = $published
  AND seed.reviewState = $approved
  AND seed.observationState = $promoted
  AND seed.schemaVersion = $schemaVersion
WITH seed,
     [alias IN coalesce(seed.aliases, []) + [coalesce(seed.label, '')] | ${foldedExpression("alias")}] AS foldedAliases
WITH seed, foldedAliases,
     size([term IN $terms WHERE any(alias IN foldedAliases WHERE alias CONTAINS term)]) AS matchedTerms,
     size([term IN $terms WHERE any(alias IN foldedAliases WHERE alias = term)]) AS exactTerms
WHERE matchedTerms > 0 OR seed.candidateClusterId IN $resolvedIds
WITH seed, matchedTerms, exactTerms,
     CASE
       WHEN seed:MedicinalProduct THEN 0
       WHEN seed:Substance THEN 1
       WHEN seed:MedicineGroup THEN 2
       WHEN seed:TherapeuticClass THEN 3
       WHEN seed:DoseForm THEN 4
       WHEN seed:Organization THEN 5
       WHEN seed:RouteOfAdministration THEN 6
       WHEN seed:Document THEN 7
       WHEN seed:Source THEN 8
       ELSE 9
     END AS labelRank
ORDER BY matchedTerms DESC, exactTerms DESC, labelRank ASC, seed.candidateClusterId ASC
LIMIT $entityLimit
OPTIONAL MATCH (seed)-[relationship]-(neighbor:GraphEntity)
WHERE neighbor <> seed
  AND neighbor.publicationState = $published
  AND neighbor.reviewState = $approved
  AND neighbor.observationState = $promoted
  AND neighbor.schemaVersion = $schemaVersion
  AND relationship.publicationState = $published
  AND relationship.reviewState = $approved
  AND relationship.observationState = $promoted
  AND relationship.schemaVersion = $schemaVersion
WITH collect(DISTINCT seed) AS seeds,
     [candidate IN collect(DISTINCT neighbor) WHERE candidate IS NOT NULL] AS neighbors
WITH seeds, [candidate IN neighbors WHERE NOT (candidate IN seeds)] AS neighbors
UNWIND (seeds + neighbors) AS entity
RETURN entity.candidateClusterId AS entityId,
       entity.label AS label,
       labels(entity) AS labels,
       coalesce(entity.aliases, []) AS aliases,
       coalesce(entity.medicineIds, []) AS medicineIds,
       entity.schemaVersion AS schemaVersion,
       entity.buildId AS buildId,
       entity IN seeds AS isSeed,
       entity.publicationState AS publicationState,
       entity.reviewState AS reviewState,
       entity.observationState AS observationState
ORDER BY isSeed DESC, entity.candidateClusterId ASC
LIMIT $rowLimit`;

const EVIDENCE_QUERY = `MATCH (entity:GraphEntity)-[relationship:HAS_EVIDENCE]->(evidence:Evidence)
WHERE entity.candidateClusterId IN $entityIds
  AND entity.publicationState = $published
  AND entity.reviewState = $approved
  AND entity.observationState = $promoted
  AND evidence.kind = 'text_span'
  AND evidence.evidenceId IS NOT NULL
  AND evidence.artifactId IS NOT NULL
  AND evidence.quote IS NOT NULL
  AND evidence.publicationState = $published
  AND evidence.reviewState = $approved
  AND evidence.observationState = $promoted
  AND evidence.schemaVersion = $schemaVersion
  AND relationship.publicationState = $published
  AND relationship.reviewState = $approved
  AND relationship.observationState = $promoted
  AND relationship.schemaVersion = $schemaVersion
RETURN entity.candidateClusterId AS entityId,
       evidence.evidenceId AS evidenceId,
       evidence.artifactId AS artifactId,
       evidence.quote AS quote,
       evidence.kind AS kind,
       entity.publicationState AS publicationState,
       entity.reviewState AS reviewState,
       entity.observationState AS observationState,
       evidence.publicationState AS evidencePublicationState,
       evidence.reviewState AS evidenceReviewState,
       evidence.observationState AS evidenceObservationState,
       evidence.schemaVersion AS evidenceSchemaVersion,
       relationship.publicationState AS relationshipPublicationState,
       relationship.reviewState AS relationshipReviewState,
       relationship.observationState AS relationshipObservationState,
       relationship.schemaVersion AS relationshipSchemaVersion
ORDER BY entity.candidateClusterId ASC, evidence.evidenceId ASC
LIMIT $evidenceLimit`;

/**
 * Function words and generic clinical words that must not seed a graph match.
 *
 * The graph seed is a substring test, not a scored lexical search: `CONTAINS`
 * has no IDF, so a two-letter function word matches half the register by
 * accident (`de` is inside `acide`, `codéine` and `hydrochlorothiazide`; `mal`
 * is inside `MALEATE`). Those accidental seeds rank beside the real entity and
 * pull unrelated dossiers into the graph arm. The lexical arm keeps the same
 * words because BM25 already discounts them; only the graph drops them.
 *
 * Terms are folded before this test, so entries are lower-case and
 * accent-stripped.
 */
const GRAPH_STOPWORDS: ReadonlySet<string> = new Set([
  // French function words.
  "de",
  "du",
  "des",
  "le",
  "la",
  "les",
  "un",
  "une",
  "et",
  "ou",
  "pour",
  "par",
  "avec",
  "sans",
  "sur",
  "sous",
  "dans",
  "en",
  "au",
  "aux",
  "ce",
  "cet",
  "cette",
  "ces",
  "mon",
  "ma",
  "mes",
  "ton",
  "ta",
  "tes",
  "son",
  "sa",
  "ses",
  "notre",
  "nos",
  "votre",
  "vos",
  "leur",
  "leurs",
  "qui",
  "que",
  "quoi",
  "dont",
  "est",
  "sont",
  "etre",
  "avoir",
  "ont",
  "on",
  "nous",
  "vous",
  "ils",
  "elles",
  "je",
  "tu",
  "il",
  "elle",
  "se",
  "si",
  "ne",
  "pas",
  "plus",
  "moins",
  "tres",
  "bien",
  "mal",
  "quand",
  "comme",
  "mais",
  "donc",
  "car",
  "ni",
  // English function words.
  "the",
  "an",
  "of",
  "for",
  "with",
  "and",
  "or",
  "to",
  "in",
  "on",
  "at",
  "is",
  "are",
  "what",
  "which",
  "how",
  "does",
  "do",
  "this",
  "that",
  "these",
  "those",
  "from",
  "by",
  "as",
  "be",
  "been",
  "was",
  "were",
  // Arabic function words (folded: alef/ya/ta-marbuta normalised).
  "ما",
  "هي",
  "هو",
  "في",
  "من",
  "علي",
  "الي",
  "عن",
  "مع",
  "هذا",
  "هذه",
  "ذلك",
  "التي",
  "الذي",
  "هل",
  "و",
  "او",
  "ثم",
  "ان",
  "كان",
  "كانت",
  "يكون",
  // Generic clinical words that name a section or a task, never an entity.
  "traitement",
  "traitements",
  "medicament",
  "medicaments",
  "patient",
  "patients",
  "posologie",
  "posologies",
  "dose",
  "doses",
  "dosage",
  "dosages",
  "indication",
  "indications",
  "effet",
  "effets",
  "maladie",
  "maladies",
  "therapie",
  "therapeutique",
]);

/**
 * Terms the graph is allowed to match on.
 *
 * The graph matches names, not measurements. A bare strength (`1000`) appears
 * in dozens of document titles and would fill the seed set with documents that
 * are merely about that dosage. A term therefore has to carry at least one
 * letter and must not be a function word. The lexical arm keeps both; only the
 * graph drops them.
 */
export function graphMatchTerms(terms: readonly string[]): string[] {
  return uniqueTerms(terms.map((term) => foldKgText(term))).filter(
    (term) => /\p{L}/u.test(term) && !GRAPH_STOPWORDS.has(term),
  );
}

/**
 * Read and score published graph records for a query.
 *
 * Seeds are entities whose label or aliases contain a query term. They are
 * ordered in Cypher by matched-term count, then exact alias match, then entity
 * type, because `LIMIT` without an order would keep an arbitrary subset of a
 * broad match. A seed scores `matchedTerms / terms`; a one-hop neighbour scores
 * half the strongest seed (or its own text score when that is higher).
 * Evidence inherits its entity's score, and anchors keep the dossier ids the
 * entity carries.
 */
export async function readPublishedGraph(
  client: Neo4jClient,
  input: GraphEvidenceReadInput,
  limits: Partial<GraphEvidenceLimits> = {},
): Promise<PublishedGraph> {
  const effective: GraphEvidenceLimits = { ...DEFAULT_LIMITS, ...limits };
  const terms = graphMatchTerms(input.terms);
  if (terms.length === 0 || effective.entityLimit < 1 || effective.evidenceLimit < 1) {
    return {
      evidence: [],
      anchors: [],
      buildId: null,
      nameResolution: resolveGraphTerms([], [], 0, false),
    };
  }

  const entities = new Map<string, ScoredEntity>();
  const names = new Map<string, GraphEntityName>();
  const buildIds = new Set<string>();
  const readSeeds = async (resolvedIds: readonly string[]): Promise<number> => {
    const rows = await client.query(ENTITY_QUERY, {
      terms,
      resolvedIds,
      published: GRAPH_PUBLISHED_RECORD.publicationState,
      approved: GRAPH_PUBLISHED_RECORD.reviewState,
      promoted: GRAPH_PUBLISHED_RECORD.observationState,
      schemaVersion: GRAPH_SCHEMA_VERSION,
      entityLimit: effective.entityLimit,
      rowLimit: effective.entityLimit + effective.neighborLimit,
    });
    mergeEntityRows(rows, terms, entities, names, buildIds, new Set(resolvedIds));
    return rows.length;
  };

  // Exact folded CONTAINS/equality is the floor and keeps its previous
  // semantics: `resolvedIds` is empty on this read.
  const exactRows = await readSeeds([]);

  let indexTruncated = false;
  if (entities.size === 0 && exactRows === 0) {
    // No exact seed: consult the measured register-name resolver over one
    // bounded published index read, then read the graph again for its
    // candidates. Ambiguous candidates are all kept - the verdict is returned
    // to the caller, never collapsed to one winner here.
    const index = await readEntityNameIndex(client);
    indexTruncated = index.truncated;
    const entries = index.nodes.map((node) => ({
      ...node.entry,
      id: stringValue(node.candidate.properties.candidateClusterId) ?? node.entry.id,
    }));
    const resolved = resolveGraphTerms(terms, entries, effective.entityLimit, index.truncated);
    const resolvedIds = [...new Set(resolved.terms.flatMap((entry) => entry.candidateIds))];
    if (resolvedIds.length > 0) await readSeeds(resolvedIds);
  }

  const nameResolution = resolveGraphTerms(
    terms,
    [...names.values()].map((entry) => ({
      id: entry.entityId,
      kind: entry.kind,
      label: entry.label,
      aliases: entry.aliases,
    })),
    effective.entityLimit,
    indexTruncated,
  );
  if (entities.size === 0) {
    return { evidence: [], anchors: [], buildId: null, nameResolution };
  }
  const buildId = buildIds.size === 1 ? ([...buildIds][0] ?? null) : null;

  const maxSeedScore = Math.max(
    0,
    ...[...entities.values()].filter((entity) => entity.isSeed).map((entity) => entity.score),
  );
  for (const [entityId, entity] of entities) {
    if (entity.isSeed) continue;
    entities.set(entityId, {
      ...entity,
      score: Math.max(entity.score, maxSeedScore * 0.5),
      isSeed: false,
    });
  }

  const anchors: GraphAnchor[] = [...entities.entries()]
    .filter(([, entity]) => entity.medicineIds.length > 0)
    .map(([entityId, entity]) => ({
      entityId,
      score: entity.score,
      medicineIds: entity.medicineIds,
    }))
    .sort((left, right) => right.score - left.score || left.entityId.localeCompare(right.entityId));

  const evidenceRows = await client.query(EVIDENCE_QUERY, {
    entityIds: [...entities.keys()],
    published: GRAPH_PUBLISHED_RECORD.publicationState,
    approved: GRAPH_PUBLISHED_RECORD.reviewState,
    promoted: GRAPH_PUBLISHED_RECORD.observationState,
    schemaVersion: GRAPH_SCHEMA_VERSION,
    evidenceLimit: effective.evidenceLimit,
  });

  // A quote is the bridge key. The same quote can be attached to several
  // entities; count it once at the strongest entity score so a hub entity
  // cannot multiply one piece of evidence into many votes.
  const byQuote = new Map<string, GraphEvidence>();
  for (const row of evidenceRows) {
    if (!isPublishedGraphRecord(row)) continue;
    // The entity lifecycle is not the evidence lifecycle. A published entity
    // can still point at candidate evidence, so re-check the Evidence node and
    // the HAS_EVIDENCE relationship in code as well as in Cypher.
    if (
      row.evidencePublicationState !== GRAPH_PUBLISHED_RECORD.publicationState ||
      row.evidenceReviewState !== GRAPH_PUBLISHED_RECORD.reviewState ||
      row.evidenceObservationState !== GRAPH_PUBLISHED_RECORD.observationState ||
      row.evidenceSchemaVersion !== GRAPH_SCHEMA_VERSION ||
      row.relationshipPublicationState !== GRAPH_PUBLISHED_RECORD.publicationState ||
      row.relationshipReviewState !== GRAPH_PUBLISHED_RECORD.reviewState ||
      row.relationshipObservationState !== GRAPH_PUBLISHED_RECORD.observationState ||
      row.relationshipSchemaVersion !== GRAPH_SCHEMA_VERSION
    ) {
      continue;
    }
    // The Cypher `kind = 'text_span'` predicate is the first gate; this is the
    // second. Structured and metadata evidence carry no quote and must never
    // reach the bridge, even if a future query edit lets them through.
    if (row.kind !== "text_span") continue;
    const entityId = stringValue(row.entityId);
    const evidenceId = stringValue(row.evidenceId);
    const artifactId = stringValue(row.artifactId);
    const quote = stringValue(row.quote);
    if (!entityId || !evidenceId || !artifactId || !quote) continue;
    const entity = entities.get(entityId);
    if (!entity) continue;
    const key = `${artifactId}\u0000${quote}`;
    const existing = byQuote.get(key);
    if (!existing || entity.score > existing.score) {
      byQuote.set(key, {
        evidenceId,
        entityId,
        artifactId,
        quote,
        score: entity.score,
      });
    }
  }

  const evidence = [...byQuote.values()].sort(
    (left, right) =>
      right.score - left.score ||
      left.artifactId.localeCompare(right.artifactId) ||
      left.quote.localeCompare(right.quote),
  );

  return { evidence, anchors, buildId, nameResolution };
}

/** Evidence-only view kept for callers that do not need dossier anchors. */
export async function readPublishedGraphEvidence(
  client: Neo4jClient,
  input: GraphEvidenceReadInput,
  limits: Partial<GraphEvidenceLimits> = {},
): Promise<GraphEvidence[]> {
  return [...(await readPublishedGraph(client, input, limits)).evidence];
}

interface GraphEntityName {
  readonly entityId: string;
  readonly kind: NameEntityKind;
  readonly label: string;
  readonly aliases: readonly string[];
}

function mergeEntityRows(
  rows: readonly Readonly<Record<string, unknown>>[],
  terms: readonly string[],
  entities: Map<string, ScoredEntity>,
  names: Map<string, GraphEntityName>,
  buildIds: Set<string>,
  resolvedIds: ReadonlySet<string>,
): void {
  for (const row of rows) {
    if (!isPublishedGraphRecord(row)) continue;
    // The lifecycle triple does not cover the schema version, so check it
    // explicitly: an entity written under another schema may carry ids or
    // property names this reader does not understand.
    if (row.schemaVersion !== GRAPH_SCHEMA_VERSION) continue;
    const entityId = stringValue(row.entityId);
    if (!entityId) continue;
    const buildId = stringValue(row.buildId);
    if (buildId) buildIds.add(buildId);

    const label = stringValue(row.label) ?? "";
    const aliases = stringArray(row.aliases);
    const matched = matchScore(terms, label, aliases);
    const isSeed = row.isSeed === true;
    // A resolved seed may match no literal substring (a typo or a salt form),
    // so give it the score of one matched term instead of ranking it below its
    // neighbours.
    const score =
      isSeed && resolvedIds.has(entityId) ? Math.max(matched, 1 / terms.length) : matched;
    const existing = entities.get(entityId);
    entities.set(entityId, {
      score: existing ? Math.max(existing.score, score) : score,
      isSeed: existing ? existing.isSeed || isSeed : isSeed,
      medicineIds: unionStrings(existing?.medicineIds, stringArray(row.medicineIds)),
    });

    const previous = names.get(entityId);
    names.set(entityId, {
      entityId,
      kind: nameKindFromLabels(stringArray(row.labels)),
      label: label.length > 0 ? label : (previous?.label ?? entityId),
      aliases: unionStrings(previous?.aliases, [label, ...aliases]),
    });
  }
}

/**
 * Entity kind for the name resolver. The graph carries one known label per
 * entity; a row without labels (an older fake or fixture) is treated as a
 * product, which is the only kind whose stages are permissive.
 */
function nameKindFromLabels(labels: readonly string[]): NameEntityKind {
  if (labels.includes("MedicinalProduct")) return "product";
  if (labels.includes("Substance")) return "substance";
  if (labels.includes("TherapeuticClass")) return "class";
  if (labels.includes("MedicineGroup")) return "dossier";
  if (labels.includes("Organization")) return "organization";
  return "product";
}

function resolveGraphTerms(
  terms: readonly string[],
  entries: readonly NameIndexEntry[],
  limit: number,
  indexTruncated: boolean,
): GraphNameResolution {
  const results = terms.map((term) => {
    const resolution = resolveMedicineName(term, entries, { limit });
    return {
      term,
      verdict: resolution.verdict,
      candidateIds: resolution.candidates.map((candidate) => candidate.id),
      nearMatchIds: resolution.nearMatches.map((candidate) => candidate.id),
      truncated: resolution.truncated,
    };
  });
  return {
    terms: results,
    ambiguousTerms: results
      .filter((result) => result.verdict === "ambiguous")
      .map((result) => result.term),
    unresolvedTerms: results
      .filter((result) => result.verdict === "not_found")
      .map((result) => result.term),
    truncated: results.some((result) => result.truncated),
    indexTruncated,
  };
}

function matchScore(terms: readonly string[], label: string, aliases: readonly string[]): number {
  const haystack = [label, ...aliases].map((value) => foldKgText(value));
  let matched = 0;
  for (const term of terms) {
    if (haystack.some((text) => text.includes(term))) matched += 1;
  }
  return matched / terms.length;
}

function uniqueTerms(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const value of values) {
    const term = value.trim();
    if (term.length < 2) continue;
    if (seen.has(term)) continue;
    seen.add(term);
    terms.push(term);
  }
  return terms;
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0);
}

function unionStrings(
  current: readonly string[] | undefined,
  incoming: readonly string[],
): string[] {
  const values = new Set(current ?? []);
  for (const value of incoming) values.add(value);
  return [...values].sort();
}
