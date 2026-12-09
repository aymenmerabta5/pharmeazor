import { eq, sql, type SQL } from "drizzle-orm";
import { db } from "@repo/database";
import { retrievalIndexMeta } from "@repo/database/retrieval";
import { detectRetrievalInjection } from "@repo/modules/retrieval";
import {
  RetrievalError,
  RETRIEVAL_LIMITS,
  hnswEfSearch,
  type AliasMatch,
  type AliasPort,
  type DenseSearchInput,
  type LexicalSearchInput,
  type RankedCandidate,
  type RetrievalCandidate,
  type RetrievalFilter,
  type RetrievalIndexPort,
} from "@repo/services/retrieval";
import { LEXICAL_TOKENIZER_VERSION } from "@repo/services/retrieval/tokenize";
import { textArray } from "./sql";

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

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Keep only the calendar date of a timestamp.
 *
 * Citations name a day, not an instant. Truncating in SQL and again here means
 * a database that returns a full timestamp (or a driver that formats it
 * differently) still produces the same `YYYY-MM-DD` string, and a value that is
 * not a date becomes `null` rather than a plausible-looking wrong date.
 */
function isoDate(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const prefix = value.slice(0, 10);
  return ISO_DATE.test(prefix) ? prefix : null;
}

/**
 * PostgreSQL hybrid retrieval adapter.
 *
 * Both arms apply their filters inside the query, before ranking: a chunk the
 * caller may not read must never reach the candidate set. Dense uses pgvector
 * `halfvec` cosine distance; lexical is a real BM25 score computed over the
 * `retrieval_chunk_terms` postings, using global corpus statistics.
 */
export const postgresRetrievalIndex: RetrievalIndexPort & AliasPort = {
  async denseSearch(input: DenseSearchInput): Promise<RankedCandidate[]> {
    const vector = JSON.stringify(input.embedding);
    const conditions = [
      sql`c.embedding_model = ${input.model}`,
      sql`c.injection_risk = false`,
      ...filterConditions(input.filter),
    ];
    const result = await db.transaction(async (tx) => {
      // `SET LOCAL` takes no bind parameters, so `set_config(..., true)` is the
      // transaction-scoped equivalent. Both settings are per transaction and
      // therefore cannot leak onto another pooled connection.
      await tx.execute(sql`
        SELECT
          set_config('hnsw.ef_search', ${String(hnswEfSearch(input.limit))}, true),
          set_config('hnsw.iterative_scan', 'strict_order', true)
      `);
      return tx.execute<{ chunk_id: string; score: number }>(sql`
        SELECT c.chunk_id, (1 - (c.embedding <=> ${vector}::halfvec))::float8 AS score
        FROM retrieval_chunks c
        WHERE ${whereClause(conditions)}
        ORDER BY c.embedding <=> ${vector}::halfvec, c.chunk_id
        LIMIT ${input.limit}
      `);
    });
    return result.rows.map((row, index) => ({
      chunkId: row.chunk_id,
      score: Number(row.score),
      rank: index + 1,
    }));
  },

  async lexicalSearch(input: LexicalSearchInput): Promise<RankedCandidate[]> {
    if (input.terms.length === 0) return [];

    const meta = await db
      .select({
        chunkCount: retrievalIndexMeta.chunkCount,
        averageDocumentLength: retrievalIndexMeta.averageDocumentLength,
        tokenizerVersion: retrievalIndexMeta.tokenizerVersion,
      })
      .from(retrievalIndexMeta)
      .where(eq(retrievalIndexMeta.embeddingModel, input.model))
      .limit(1);
    const stats = meta[0];
    if (!stats || stats.chunkCount < 1 || stats.averageDocumentLength <= 0) return [];
    if (stats.tokenizerVersion !== LEXICAL_TOKENIZER_VERSION) {
      throw new RetrievalError(
        "RETRIEVAL_INDEX_FAILED",
        "The lexical index was built with a different tokenizer; re-run bun run retrieval:ingest",
      );
    }

    const conditions = [
      sql`c.embedding_model = ${input.model}`,
      sql`c.injection_risk = false`,
      ...filterConditions(input.filter),
    ];
    const { bm25K1: k1, bm25B: b } = RETRIEVAL_LIMITS;
    const result = await db.execute<{ chunk_id: string; score: number }>(sql`
      WITH df AS (
        -- Scope document frequency to the active embedding model: the
        -- postings table is shared by every model, while N below is the
        -- per-model chunk count. Counting another model's postings lets
        -- df exceed N, which makes IDF negative and the logarithm invalid.
        SELECT t.term, count(*)::float8 AS df
        FROM retrieval_chunk_terms t
        JOIN retrieval_chunks c ON c.chunk_id = t.chunk_id
        WHERE t.term = ANY(${textArray(input.terms)})
          AND c.embedding_model = ${input.model}
        GROUP BY t.term
      ),
      scored AS (
        SELECT
          t.chunk_id,
          sum(
            ln(1 + ((${stats.chunkCount}::float8 - df.df + 0.5) / (df.df + 0.5))) *
            (t.tf::float8 * (${k1}::float8 + 1)) /
            (
              t.tf::float8 +
              ${k1}::float8 * (
                1 - ${b}::float8 +
                ${b}::float8 * (c.term_count::float8 / ${stats.averageDocumentLength}::float8)
              )
            )
          )::float8 AS score
        FROM retrieval_chunk_terms t
        JOIN df ON df.term = t.term
        JOIN retrieval_chunks c ON c.chunk_id = t.chunk_id
        WHERE ${whereClause(conditions)}
        GROUP BY t.chunk_id
        ORDER BY score DESC, t.chunk_id
        LIMIT ${input.limit}
      )
      SELECT chunk_id, score FROM scored
      ORDER BY score DESC, chunk_id
    `);
    return result.rows.map((row, index) => ({
      chunkId: row.chunk_id,
      score: Number(row.score),
      rank: index + 1,
    }));
  },

  async loadCandidates(chunkIds: readonly string[]): Promise<RetrievalCandidate[]> {
    if (chunkIds.length === 0) return [];
    const result = await db.execute<{
      chunk_id: string;
      chunk_uid: string;
      document_uid: string;
      content_hash: string;
      artifact_id: string;
      document_id: string;
      title: string;
      section_code: string;
      section_codes: string[];
      section_heading: string;
      section_path: string;
      section_source: string;
      section_confidence: number;
      section_mixed: boolean;
      content: string;
      contextualized_content: string;
      source_id: string;
      source_name: string;
      authority_level: number;
      authority_tier: string | null;
      document_type: string;
      language: string;
      medicine_ids: string[];
      medicine_names: string[];
      source_urls: string[];
      injection_risk: boolean;
      publication_date: string | null;
      collected_at: string | null;
      extracted_at: string | null;
      indexed_at: string | null;
      extraction_status: string | null;
      review_required: boolean;
    }>(sql`
      SELECT
        c.chunk_id,
        c.chunk_uid,
        c.document_uid,
        c.content_hash,
        c.artifact_id,
        d.document_id,
        d.title,
        c.section_code,
        c.section_codes,
        c.section_heading,
        c.section_path,
        c.section_source,
        c.section_confidence,
        c.section_mixed,
        c.content,
        c.contextualized_content,
        c.source_id,
        c.source_name,
        d.authority_level,
        d.authority_tier,
        c.document_type,
        c.language,
        c.medicine_ids,
        c.medicine_names,
        c.source_urls,
        c.injection_risk,
        to_char(d.publication_date AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS publication_date,
        to_char(d.collected_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS collected_at,
        -- The extraction instant is recorded by the provenance backfill (the
        -- extraction report when the document was sectioned, otherwise the
        -- cleaning timestamp). Only the calendar date is meaningful here.
        left(d.metadata->>'extracted_at', 10) AS extracted_at,
        to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS indexed_at,
        d.metadata->>'extraction_status' AS extraction_status,
        COALESCE((d.metadata->>'review_required') = 'yes', false) AS review_required
      FROM retrieval_chunks c
      JOIN retrieval_documents d ON d.artifact_id = c.artifact_id
      WHERE c.chunk_id = ANY(${textArray(chunkIds)})
    `);
    return result.rows.map((row) => ({
      chunkId: row.chunk_id,
      chunkUid: row.chunk_uid || row.chunk_id,
      documentUid: row.document_uid || "",
      contentHash: row.content_hash,
      artifactId: row.artifact_id,
      documentId: row.document_id,
      title: row.title,
      sectionCode: row.section_code,
      sectionCodes: row.section_codes ?? [],
      sectionHeading: row.section_heading,
      sectionPath: row.section_path,
      sectionSource: row.section_source === "fallback" ? "fallback" : "heading",
      sectionConfidence: Number(row.section_confidence ?? 1),
      sectionMixed: row.section_mixed === true,
      content: row.content,
      contextualizedContent: row.contextualized_content,
      sourceId: row.source_id,
      sourceName: row.source_name,
      authorityLevel: Number(row.authority_level),
      authorityTier: row.authority_tier ?? null,
      documentType: row.document_type,
      language: row.language,
      medicineIds: row.medicine_ids ?? [],
      medicineNames: row.medicine_names ?? [],
      sourceUrls: row.source_urls ?? [],
      // Re-scan at read time, not only at ingest: a passage indexed before a
      // classifier update must not reach the model on the strength of its
      // stored flag alone. The service drops every candidate that is flagged.
      injectionRisk: row.injection_risk === true || detectRetrievalInjection(row.content),
      publicationDate: isoDate(row.publication_date),
      collectedAt: isoDate(row.collected_at),
      extractedAt: isoDate(row.extracted_at),
      indexedAt: isoDate(row.indexed_at),
      extractionStatus: row.extraction_status ?? null,
      reviewRequired: row.review_required === true,
    }));
  },

  async resolveAliases(keys: readonly string[]): Promise<AliasMatch[]> {
    if (keys.length === 0) return [];
    const result = await db.execute<{
      alias_norm: string;
      alias_raw: string;
      dci_norms: string[] | null;
      dci_labels: string[] | null;
      ambiguous: boolean;
    }>(sql`
      SELECT alias_norm, alias_raw, dci_norms, dci_labels, ambiguous
      FROM retrieval_aliases
      WHERE alias_norm = ANY(${textArray(keys)})
    `);
    return result.rows.map((row) => ({
      aliasNorm: row.alias_norm,
      aliasRaw: row.alias_raw,
      dciNorms: row.dci_norms ?? [],
      dciLabels: row.dci_labels ?? [],
      ambiguous: row.ambiguous === true,
    }));
  },
};
