/**
 * Embedding-space bookkeeping shared by every worker that writes vectors.
 *
 * `retrieval_chunks` holds one row per chunk, keyed by the legacy positional
 * id, so two embedding spaces cannot coexist for the same chunk. A model or
 * revision change must therefore never be applied in place silently: the
 * workers fail closed, and `retrieval:ingest --rebuild` is the explicit,
 * destructive way to discard the stored space first.
 */
import { sql } from "drizzle-orm";

import { db } from "@repo/database";
import { LEXICAL_TOKENIZER_VERSION } from "@repo/services/retrieval/tokenize";

/** One embedding space stored in the index: a model/revision pair and its rows. */
export interface EmbeddingSpace {
  readonly model: string;
  readonly revision: string | null;
  readonly chunks: number;
}

export function describeEmbeddingSpace(space: EmbeddingSpace): string {
  return `${space.model}@${space.revision ?? "(no revision)"} (${space.chunks} chunk(s))`;
}

/**
 * Decide what a run may do against the embedding spaces already stored.
 *
 * Vectors from two models or revisions must never share an index row by row:
 * an interrupted re-embed would leave two embedding spaces behind, and the
 * query arms filter on the model, so the old chunks would silently vanish with
 * no swap and no rollback. A mismatch therefore fails closed; `--rebuild` is
 * the explicit, full-run-only way to discard the stored spaces first.
 *
 * Returns the spaces the rebuild must discard (matching rows are kept).
 */
export function planEmbeddingSpaceWrite(
  existing: readonly EmbeddingSpace[],
  incoming: { readonly model: string; readonly revision: string | null },
  options: { readonly rebuild: boolean; readonly full: boolean },
): readonly EmbeddingSpace[] {
  if (options.rebuild && !options.full) {
    throw new Error("--rebuild requires a full, unfiltered ingest");
  }
  const mismatched = existing.filter(
    (space) => space.model !== incoming.model || space.revision !== incoming.revision,
  );
  if (mismatched.length === 0) return [];
  const stored = existing.map(describeEmbeddingSpace).join(", ");
  const target = `${incoming.model}@${incoming.revision ?? "(no revision)"}`;
  if (!options.rebuild) {
    throw new Error(
      `The index already holds ${stored}, but this run embeds ${target}. ` +
        "Two embedding spaces must never mix in place: re-run with the matching " +
        "model/revision, or pass --rebuild to discard the stored vectors and rebuild the index.",
    );
  }
  return mismatched;
}

/** Every stored (model, revision) pair with its row count, including null revisions. */
export async function readEmbeddingSpaces(): Promise<EmbeddingSpace[]> {
  const result = await db.execute<{
    embedding_model: string;
    embedding_revision: string | null;
    chunks: number;
  }>(sql`
    SELECT embedding_model, embedding_revision, count(*)::int AS chunks
    FROM retrieval_chunks
    GROUP BY embedding_model, embedding_revision
    ORDER BY embedding_model, embedding_revision
  `);
  return result.rows.map((row) => ({
    model: row.embedding_model,
    revision: row.embedding_revision,
    chunks: Number(row.chunks),
  }));
}

/**
 * Delete the rows that do not belong to the incoming embedding space.
 *
 * Postings follow `retrieval_chunks` by cascade. This is the destructive step
 * of `--rebuild`: it runs before any new vector is embedded, so a later
 * failure has no automatic rollback (see docs/RETRIEVAL.md).
 */
export async function discardMismatchedEmbeddingSpaces(incoming: {
  readonly model: string;
  readonly revision: string | null;
}): Promise<void> {
  await db.execute(sql`
    DELETE FROM retrieval_chunks
    WHERE embedding_model <> ${incoming.model}
       OR embedding_revision IS DISTINCT FROM ${incoming.revision}
  `);
  await db.execute(sql`
    DELETE FROM retrieval_index_meta
    WHERE embedding_model <> ${incoming.model}
       OR embedding_revision IS DISTINCT FROM ${incoming.revision}
  `);
}

/**
 * Rewrite `retrieval_index_meta` from the run's actual model and revision.
 *
 * `max(embedding_revision)` would report a mixed index as one revision; the
 * callers guard against that first, so this records exactly what was written.
 * A model whose rows are all gone loses its meta row.
 */
export async function writeIndexMeta(
  embeddingModel: string,
  embeddingRevision: string | null,
): Promise<void> {
  await db.execute(sql`
    DELETE FROM retrieval_index_meta
    WHERE embedding_model <> ${embeddingModel}
  `);
  await db.execute(sql`
    INSERT INTO retrieval_index_meta (
      embedding_model, embedding_revision, chunk_count, average_document_length, tokenizer_version, updated_at
    )
    SELECT
      ${embeddingModel}, ${embeddingRevision}, count(*)::int, coalesce(avg(term_count), 0)::float8,
      ${LEXICAL_TOKENIZER_VERSION}, now()
    FROM retrieval_chunks
    WHERE embedding_model = ${embeddingModel}
    HAVING count(*) > 0
    ON CONFLICT (embedding_model) DO UPDATE SET
      embedding_revision = EXCLUDED.embedding_revision,
      chunk_count = EXCLUDED.chunk_count,
      average_document_length = EXCLUDED.average_document_length,
      tokenizer_version = EXCLUDED.tokenizer_version,
      updated_at = EXCLUDED.updated_at
  `);
}
