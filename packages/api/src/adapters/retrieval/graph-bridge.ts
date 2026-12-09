import { sql, type SQL } from "drizzle-orm";
import { db } from "@repo/database";
import type { RankedCandidate, RetrievalFilter } from "@repo/services/retrieval";
import type { GraphAnchor, GraphEvidence } from "./graph-evidence";
import { textArray } from "./sql";

/**
 * Bridge graph evidence to hybrid chunks.
 *
 * The only join key is `artifactId` plus the exact evidence `quote` contained
 * in the raw `retrieval_chunks.content`. The graph profile's `legacyChunkId`
 * is diagnostic only: the same id can describe different text in the two
 * profiles, so using it as a lookup key would attach graph evidence to the
 * wrong passage. Exact substring matching over the raw content is slower than
 * an id join, but it is the only mapping that cannot silently drift.
 *
 * All retrieval filters, the active embedding model, and the injection flag
 * are applied inside the SQL query before ranking. The bridge never widens
 * what the hybrid arms could read.
 */

export interface GraphChunkRow {
  readonly chunkId: string;
  readonly artifactId: string;
  readonly content: string;
}

export interface GraphChunkQuery {
  readonly artifactIds: readonly string[];
  readonly quotes: readonly string[];
  readonly filter: RetrievalFilter;
  readonly model: string;
  readonly limit: number;
}

export interface GraphChunkSource {
  loadChunks(query: GraphChunkQuery): Promise<readonly GraphChunkRow[]>;
  /**
   * Structural fallback: load chunks that belong to the dossiers a published
   * graph entity resolved to. Optional so a test double that only exercises
   * the quote bridge keeps working.
   */
  loadChunksByMedicineIds?(query: GraphAnchorQuery): Promise<readonly GraphAnchorChunkRow[]>;
}

export interface GraphAnchorQuery {
  readonly medicineIds: readonly string[];
  /** Folded query terms; used to order passages inside a resolved dossier. */
  readonly terms: readonly string[];
  readonly filter: RetrievalFilter;
  readonly model: string;
  readonly limit: number;
}

export interface GraphAnchorChunkRow extends GraphChunkRow {
  readonly medicineIds: readonly string[];
}

function filterConditions(filter: RetrievalFilter): SQL[] {
  const conditions: SQL[] = [];
  if (filter.medicineIds.length > 0) {
    conditions.push(sql`c.medicine_ids && ${textArray(filter.medicineIds)}`);
  }
  if (filter.sectionCodes.length > 0) {
    conditions.push(sql`c.section_codes && ${textArray(filter.sectionCodes)}`);
  }
  if (filter.languages.length > 0) {
    conditions.push(sql`c.language = ANY(${textArray(filter.languages)})`);
  }
  if (filter.sourceIds.length > 0) {
    conditions.push(sql`c.source_id = ANY(${textArray(filter.sourceIds)})`);
  }
  return conditions;
}

function whereClause(conditions: readonly SQL[]): SQL {
  return sql.join([...conditions], sql` AND `);
}

function integerArray(values: readonly number[]): SQL {
  if (values.length === 0) return sql`ARRAY[]::int[]`;
  return sql`ARRAY[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  )}]::int[]`;
}

/**
 * Split one global row budget evenly across anchors.
 *
 * The anchor bridge reads every resolved dossier in one query. One shared
 * `LIMIT` lets a single huge dossier consume the whole budget and starve the
 * others, so each anchor gets an equal share instead. The first
 * `limit % anchorCount` anchors take one extra row, which makes the shares add
 * up to the budget exactly and never exceed it.
 */
export function allocateAnchorLimits(anchorCount: number, limit: number): number[] {
  if (anchorCount < 1 || limit < 1) return [];
  const base = Math.floor(limit / anchorCount);
  const remainder = limit % anchorCount;
  return Array.from({ length: anchorCount }, (_, index) => base + (index < remainder ? 1 : 0));
}

export const postgresGraphChunkSource: GraphChunkSource = {
  async loadChunks(query: GraphChunkQuery): Promise<readonly GraphChunkRow[]> {
    if (query.artifactIds.length === 0 || query.quotes.length === 0 || query.limit < 1) return [];
    const conditions = [
      sql`c.artifact_id = ANY(${textArray(query.artifactIds)})`,
      sql`c.embedding_model = ${query.model}`,
      sql`c.injection_risk = false`,
      sql`EXISTS (
        SELECT 1
        FROM unnest(${textArray(query.quotes)}) AS q(quote_text)
        WHERE strpos(c.content, q.quote_text) > 0
      )`,
      ...filterConditions(query.filter),
    ];
    const result = await db.execute<{
      chunk_id: string;
      artifact_id: string;
      content: string;
    }>(sql`
      SELECT c.chunk_id, c.artifact_id, c.content
      FROM retrieval_chunks c
      WHERE ${whereClause(conditions)}
      ORDER BY c.chunk_id ASC
      LIMIT ${query.limit}
    `);
    return result.rows.map((row) => ({
      chunkId: row.chunk_id,
      artifactId: row.artifact_id,
      content: row.content,
    }));
  },

  async loadChunksByMedicineIds(query: GraphAnchorQuery): Promise<readonly GraphAnchorChunkRow[]> {
    const anchorIds = [...new Set(query.medicineIds)];
    if (anchorIds.length === 0 || query.limit < 1) return [];
    // One shared LIMIT lets the largest dossier fill the cap before the other
    // anchors are read. Give every anchor its own share of the budget instead;
    // `anchor_rank` is computed per medicine id, so an anchor can never spend
    // another anchor's rows.
    const anchorQuotas = allocateAnchorLimits(anchorIds.length, query.limit);
    const conditions = [
      sql`c.medicine_ids && ${textArray(anchorIds)}`,
      sql`c.embedding_model = ${query.model}`,
      sql`c.injection_risk = false`,
      ...filterConditions(query.filter),
    ];
    // The anchor resolves the dossier; the query terms order the passages
    // inside it. Without this, the arm would return the dossier's first
    // chunks by document order, which is how an "excipients" section used to
    // outrank the dosage section of the very medicine the query named. The
    // lateral count reuses the BM25 postings, so a chunk that matches no term
    // still appears (an unknown brand must still reach its dossier), just
    // after the matching ones.
    const result = await db.execute<{
      chunk_id: string;
      artifact_id: string;
      content: string;
      medicine_ids: string[];
    }>(sql`
      SELECT chunk_id, artifact_id, content, medicine_ids
      FROM (
        SELECT c.chunk_id, c.artifact_id, c.content, c.medicine_ids,
               c.authority_level, c.ordinal,
               COALESCE(m.matches, 0) AS term_matches,
               row_number() OVER (
                 PARTITION BY anchor.medicine_id
                 ORDER BY COALESCE(m.matches, 0) DESC,
                          c.authority_level ASC,
                          c.ordinal ASC,
                          c.chunk_id ASC
               ) AS anchor_rank,
               anchor.quota AS anchor_quota
        FROM retrieval_chunks c
        CROSS JOIN LATERAL unnest(
          ${textArray(anchorIds)},
          ${integerArray(anchorQuotas)}
        ) AS anchor(medicine_id, quota)
        LEFT JOIN LATERAL (
          SELECT count(*)::int AS matches
          FROM retrieval_chunk_terms t
          WHERE t.chunk_id = c.chunk_id AND t.term = ANY(${textArray(query.terms)})
        ) AS m ON true
        WHERE ${whereClause(conditions)}
          AND anchor.medicine_id = ANY(c.medicine_ids)
      ) AS ranked
      WHERE anchor_rank <= anchor_quota
      ORDER BY term_matches DESC, authority_level ASC, ordinal ASC, chunk_id ASC
      LIMIT ${query.limit}
    `);
    // A chunk can belong to several anchored dossiers and therefore match more
    // than one partition. The outer order puts the best passage of each chunk
    // first, so keeping the first row per chunk deduplicates without losing it.
    const seen = new Set<string>();
    const rows: GraphAnchorChunkRow[] = [];
    for (const row of result.rows) {
      if (seen.has(row.chunk_id)) continue;
      seen.add(row.chunk_id);
      rows.push({
        chunkId: row.chunk_id,
        artifactId: row.artifact_id,
        content: row.content,
        medicineIds: row.medicine_ids,
      });
    }
    return rows;
  },
};

/**
 * Map exact-quote evidence to ranked chunk ids.
 *
 * A chunk that contains several distinct graph quotes accumulates their
 * scores; a quote that lands in several chunks contributes to each, which is
 * correct because the chunk is the citation unit. The returned list is
 * deduplicated and re-ranked by score before the service fuses it.
 */
export function bridgeGraphEvidence(
  evidence: readonly GraphEvidence[],
  chunks: readonly GraphChunkRow[],
  limit: number,
): RankedCandidate[] {
  if (evidence.length === 0 || chunks.length === 0 || limit < 1) return [];

  const byArtifact = new Map<string, GraphChunkRow[]>();
  for (const chunk of chunks) {
    const bucket = byArtifact.get(chunk.artifactId) ?? [];
    bucket.push(chunk);
    byArtifact.set(chunk.artifactId, bucket);
  }

  const scores = new Map<string, number>();
  for (const entry of evidence) {
    const candidates = byArtifact.get(entry.artifactId);
    if (!candidates) continue;
    for (const chunk of candidates) {
      if (!chunk.content.includes(entry.quote)) continue;
      scores.set(chunk.chunkId, (scores.get(chunk.chunkId) ?? 0) + entry.score);
    }
  }

  return [...scores.entries()]
    .map(([chunkId, score]) => ({ chunkId, score }))
    .sort((left, right) => right.score - left.score || left.chunkId.localeCompare(right.chunkId))
    .slice(0, limit)
    .map((candidate, index) => ({ ...candidate, rank: index + 1 }));
}

/**
 * Map dossier anchors to ranked chunk ids.
 *
 * The graph says "this query names a product or substance that belongs to
 * MED031"; the bridge returns the chunks of that dossier. A chunk reachable
 * from several anchors takes the strongest score. The SQL orders by authority
 * and document order, and the stable sort preserves that order inside a score
 * band, so the cap keeps the most authoritative passages of the dossier.
 */
export function bridgeGraphAnchors(
  anchors: readonly GraphAnchor[],
  chunks: readonly GraphAnchorChunkRow[],
  limit: number,
): RankedCandidate[] {
  if (anchors.length === 0 || chunks.length === 0 || limit < 1) return [];
  const byMedicine = new Map<string, number>();
  for (const anchor of anchors) {
    for (const medicineId of anchor.medicineIds) {
      byMedicine.set(medicineId, Math.max(byMedicine.get(medicineId) ?? 0, anchor.score));
    }
  }
  const order = new Map(chunks.map((chunk, index) => [chunk.chunkId, index]));
  const scores = new Map<string, number>();
  for (const chunk of chunks) {
    let score = 0;
    for (const medicineId of chunk.medicineIds) {
      score = Math.max(score, byMedicine.get(medicineId) ?? 0);
    }
    if (score > 0) scores.set(chunk.chunkId, score);
  }
  return [...scores.entries()]
    .map(([chunkId, score]) => ({ chunkId, score }))
    .sort(
      (left, right) =>
        right.score - left.score ||
        (order.get(left.chunkId) ?? Number.MAX_SAFE_INTEGER) -
          (order.get(right.chunkId) ?? Number.MAX_SAFE_INTEGER),
    )
    .slice(0, limit)
    .map((candidate, index) => ({ ...candidate, rank: index + 1 }));
}

/** Merge graph bridges by chunk id, keeping the strongest score. */
export function mergeGraphCandidates(
  lists: readonly (readonly RankedCandidate[])[],
  limit: number,
): RankedCandidate[] {
  const scores = new Map<string, number>();
  for (const list of lists) {
    for (const candidate of list) {
      scores.set(candidate.chunkId, Math.max(scores.get(candidate.chunkId) ?? 0, candidate.score));
    }
  }
  return [...scores.entries()]
    .map(([chunkId, score]) => ({ chunkId, score }))
    .sort((left, right) => right.score - left.score || left.chunkId.localeCompare(right.chunkId))
    .slice(0, Math.max(0, limit))
    .map((candidate, index) => ({ ...candidate, rank: index + 1 }));
}
