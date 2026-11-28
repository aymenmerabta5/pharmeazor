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
      LIMIT ${query.limit}
    `);
    return result.rows.map((row) => ({
      chunkId: row.chunk_id,
      artifactId: row.artifact_id,
      content: row.content,
    }));
  },

  async loadChunksByMedicineIds(query: GraphAnchorQuery): Promise<readonly GraphAnchorChunkRow[]> {
    if (query.medicineIds.length === 0 || query.limit < 1) return [];
    const conditions = [
      sql`c.medicine_ids && ${textArray(query.medicineIds)}`,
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
      SELECT c.chunk_id, c.artifact_id, c.content, c.medicine_ids,
             COALESCE(m.matches, 0) AS term_matches
      FROM retrieval_chunks c
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS matches
        FROM retrieval_chunk_terms t
        WHERE t.chunk_id = c.chunk_id AND t.term = ANY(${textArray(query.terms)})
      ) AS m ON true
      WHERE ${whereClause(conditions)}
      ORDER BY term_matches DESC, c.authority_level ASC, c.ordinal ASC
      LIMIT ${query.limit}
    `);
    return result.rows.map((row) => ({
      chunkId: row.chunk_id,
      artifactId: row.artifact_id,
      content: row.content,
      medicineIds: row.medicine_ids,
    }));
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
