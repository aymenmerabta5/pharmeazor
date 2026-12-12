/**
 * Embedding-space bookkeeping shared by every worker that writes vectors.
 *
 * `retrieval_chunks` holds one row per chunk, keyed by the legacy positional
 * id, so two embedding spaces cannot coexist for the same chunk. A model or
 * revision change must therefore never be applied in place silently: the
 * workers fail closed, and `retrieval:ingest --rebuild` is the explicit,
 * destructive way to discard the stored space first. Before that delete,
 * ingest exports the mismatched rows to a timestamped JSON backup under
 * `<corpus-root>/backups/` — a minimal safety net, NOT a blue/green table
 * swap (no second table, no alias cut-over, no dual-write; see the restore
 * note on `exportMismatchedEmbeddingSpaces`).
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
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

/** Timestamped backup file name for a destructive rebuild export. Pure, for tests. */
export function rebuildBackupFileName(now: Date = new Date()): string {
  return `rebuild-backup-${now.toISOString().replace(/[:.]/g, "-")}.json`;
}

/**
 * Export every row the incoming space would discard, before any delete.
 *
 * The backup is one JSON object: the incoming space plus one entry per
 * mismatched chunk (all columns via `to_jsonb`, with `embedding` carried as
 * its text form so `halfvec` survives JSON). Callers must run this before
 * `discardMismatchedEmbeddingSpaces` and log the returned path.
 *
 * Restore is deliberately operator-run and NOT automated here: either
 * restore a full database dump taken before the rebuild, or re-ingest the
 * corpus rows and then update each chunk's `embedding` from the backup text
 * (`embedding = '<text>'::halfvec`) by `chunk_id` with a reviewed script.
 * There is no tested one-command restore and no blue/green swap yet.
 */
export async function exportMismatchedEmbeddingSpaces(
  incoming: { readonly model: string; readonly revision: string | null },
  backupDir: string,
): Promise<string> {
  const result = await db.execute<{
    row_json: Record<string, unknown>;
    embedding_text: string;
  }>(sql`
    SELECT to_jsonb(c) - 'embedding' AS row_json, c.embedding::text AS embedding_text
    FROM retrieval_chunks c
    WHERE c.embedding_model <> ${incoming.model}
       OR c.embedding_revision IS DISTINCT FROM ${incoming.revision}
    ORDER BY c.chunk_id
  `);
  const now = new Date();
  const directory = resolve(backupDir);
  await mkdir(directory, { recursive: true });
  const path = join(directory, rebuildBackupFileName(now));
  const payload = {
    createdAt: now.toISOString(),
    incoming: { model: incoming.model, revision: incoming.revision },
    rows: result.rows.map((row) => ({ ...row.row_json, embedding: row.embedding_text })),
  };
  await writeFile(path, `${JSON.stringify(payload)}\n`, "utf8");
  return path;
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
