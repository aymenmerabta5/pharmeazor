/**
 * Rebuild the stored context prefix of an existing index without re-chunking.
 *
 *   POSTGRES_DB=pharmeazor_v1_det bun run retrieval:recontextualize -- --mode deterministic
 *
 * Diagnostic arms only, never a production path:
 *
 *   --mode deterministic  the same metadata-only note the ingest falls back to
 *   --mode raw            no note at all (`contextualized_content = content`)
 *
 * Chunk ids, boundaries, and stored `content` never change, so a gold file
 * written for the original index stays valid and a note-arm comparison isolates
 * contextualization. `content_hash` is rewritten to hash the new stored text, so
 * the clone can no longer be incrementally ingested from the cleaning-lab
 * manifest; rebuild it from a dump instead.
 *
 * It refuses to rewrite an index whose stored embedding space differs from the
 * served model: the HTTP server reports no revision, so the vectors it returns
 * cannot be labelled with a stored revision they may not match.
 */
import { readFile } from "node:fs/promises";
import { sql } from "drizzle-orm";
import { db, pool } from "@repo/database";
import { retrievalChunks, retrievalChunkTerms } from "@repo/database/retrieval";
import { buildDefaultContextNote, type ChunkSourceDocument } from "@repo/modules/retrieval";
import { sha256 } from "@repo/modules/retrieval/hash";
import {
  lexicalDocumentLength,
  termFrequencies,
  tokenizeForLexical,
} from "@repo/services/retrieval/tokenize";
import { readRetrievalRuntimeConfig } from "../../adapters/retrieval/config";
import { createHttpEmbeddingAdapter } from "../../adapters/retrieval/embedding";
import { cliCursor } from "./cli";
import {
  planEmbeddingSpaceWrite,
  readEmbeddingSpaces,
  writeIndexMeta,
  type EmbeddingSpace,
} from "./embedding-space";
import { positiveInteger, stringArray, stringValue } from "./json";

const BATCH = 32;
const DEFAULT_MANIFEST = "tooling/cleaning-lab/output/manifest.jsonl";

interface ChunkRow {
  readonly chunk_id: string;
  readonly artifact_id: string;
  readonly content: string;
  readonly section_path: string;
  readonly contextualized_content: string;
}

/**
 * The labels a rewrite may record for the served embedding model.
 *
 * The HTTP embedding server reports no revision, so this refuses when the
 * stored index carries one (or another model): writing the served vectors
 * under the stored label would mix two embedding spaces. A stored unknown
 * revision stays unknown; null-vs-null is undetectable on this path.
 */
export function planRecontextualizeLabels(
  stored: readonly EmbeddingSpace[],
  served: { readonly model: string; readonly revision: string | null },
): { readonly embeddingModel: string; readonly embeddingRevision: string | null } {
  planEmbeddingSpaceWrite(stored, served, { rebuild: false, full: true });
  return { embeddingModel: served.model, embeddingRevision: served.revision };
}

function batchOf<T>(items: readonly T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    batches.push(items.slice(index, index + size));
  }
  return batches;
}

async function loadSources(manifestPath: string): Promise<Map<string, ChunkSourceDocument>> {
  const text = await readFile(manifestPath, "utf8");
  const sources = new Map<string, ChunkSourceDocument>();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = JSON.parse(line) as Record<string, unknown>;
    if (row.artifact_type !== "document") continue;
    const artifactId = stringValue(row.artifact_id);
    const title = stringValue(row.title);
    const sourceId = stringValue(row.source_id);
    if (!artifactId || !title || !sourceId) continue;
    const authorityLevel = Number(row.authority_level);
    sources.set(artifactId, {
      artifactId,
      documentId: stringValue(row.document_id) ?? artifactId,
      partId: stringValue(row.part_id) ?? undefined,
      contentSha256: stringValue(row.content_sha256) ?? undefined,
      title,
      sourceId,
      sourceName: stringValue(row.source_name) ?? sourceId,
      authorityLevel: Number.isInteger(authorityLevel) ? authorityLevel : 1,
      jurisdiction: stringValue(row.jurisdiction),
      documentType: stringValue(row.document_type) ?? "document",
      language: stringValue(row.language) ?? "unknown",
      medicineIds: stringArray(row.medicine_ids),
      medicineNames: stringArray(row.medicine_names),
      inn: stringValue(row.inn),
      brandName: stringValue(row.brand_name),
      strengthForm: stringValue(row.strength_form),
      sourceUrls: stringArray(row.source_urls),
    });
  }
  return sources;
}

async function main(): Promise<void> {
  let mode: "raw" | "deterministic" | null = null;
  let manifest = DEFAULT_MANIFEST;
  let artifactId: string | null = null;
  let limit: number | null = null;
  let dryRun = false;
  let force = false;

  const cursor = cliCursor(process.argv.slice(2));
  while (!cursor.done) {
    switch (cursor.flag) {
      case "--mode": {
        const value = cursor.value();
        if (value !== "raw" && value !== "deterministic") {
          throw new Error("--mode must be raw or deterministic");
        }
        mode = value;
        break;
      }
      case "--manifest":
        manifest = cursor.value();
        break;
      case "--artifact":
        artifactId = cursor.value().trim();
        break;
      case "--limit":
        limit = positiveInteger(cursor.value(), "--limit");
        break;
      case "--dry-run":
        dryRun = true;
        break;
      case "--force":
        force = true;
        break;
      case "--help":
        console.log(
          [
            "Usage: retrieval:recontextualize --mode <raw|deterministic> [options]",
            "",
            "  --manifest <path>  corpus manifest (default " + DEFAULT_MANIFEST + ")",
            "  --artifact <id>    restrict the rewrite to one artifact",
            "  --limit <n>        cap the number of chunks rewritten",
            "  --force            rewrite every selected chunk, even unchanged text",
            "  --dry-run          report the selection without writing",
          ].join("\n"),
        );
        return;
      default:
        throw new Error(`unknown argument ${cursor.flag}`);
    }
    cursor.advance();
  }
  if (!mode) throw new Error("--mode is required");

  const sources = mode === "deterministic" ? await loadSources(manifest) : new Map();

  const filter = artifactId ? sql`WHERE artifact_id = ${artifactId}` : sql``;
  const limitClause = limit ? sql` LIMIT ${limit}` : sql``;
  const result = await db.execute(sql`
    SELECT chunk_id, artifact_id, content, section_path, contextualized_content
    FROM retrieval_chunks
    ${filter}
    ORDER BY artifact_id, chunk_id
    ${limitClause}
  `);
  const rows = result.rows as unknown as ChunkRow[];
  if (rows.length === 0) throw new Error("no chunks selected");

  const planned = rows.map((row) => {
    let next: string;
    if (mode === "raw") {
      next = row.content;
    } else {
      const source = sources.get(row.artifact_id);
      if (!source) throw new Error(`no manifest document for ${row.artifact_id}`);
      const note = buildDefaultContextNote(source, row.section_path, row.content);
      next = `${note}\n\n${row.content}`;
    }
    return { row, next, changed: force || next !== row.contextualized_content };
  });
  const changed = planned.filter((entry) => entry.changed);
  const unchanged = planned.length - changed.length;

  if (dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          mode,
          selected: rows.length,
          changed: changed.length,
          unchanged,
          first: changed[0]?.row.chunk_id ?? null,
          sample: changed[0]?.next.slice(0, 400) ?? null,
        },
        null,
        2,
      ),
    );
    return;
  }
  if (changed.length === 0) {
    console.log(JSON.stringify({ ok: true, mode, changed: 0 }));
    return;
  }

  const embedding = createHttpEmbeddingAdapter(readRetrievalRuntimeConfig().embedding);
  if (!embedding) throw new Error("embedding adapter is not configured");
  const labels = planRecontextualizeLabels(await readEmbeddingSpaces(), {
    model: embedding.model,
    revision: null,
  });

  let embedded = 0;
  for (const batch of batchOf(changed, BATCH)) {
    const vectors = await embedding.embedDocuments(batch.map((entry) => entry.next));
    if (vectors.length !== batch.length) {
      throw new Error(
        `embedding server returned ${vectors.length} vectors for ${batch.length} texts`,
      );
    }
    await db.transaction(async (transaction) => {
      for (const [index, entry] of batch.entries()) {
        const text = entry.next;
        const terms = [...termFrequencies(tokenizeForLexical(text))];
        await transaction
          .update(retrievalChunks)
          .set({
            contextualizedContent: text,
            contentHash: sha256(text),
            termCount: lexicalDocumentLength(tokenizeForLexical(text)),
            embeddingModel: labels.embeddingModel,
            embeddingRevision: labels.embeddingRevision,
            embedding: vectors[index]!,
            updatedAt: new Date(),
          })
          .where(sql`chunk_id = ${entry.row.chunk_id}`);
        await transaction.execute(sql`
          DELETE FROM retrieval_chunk_terms WHERE chunk_id = ${entry.row.chunk_id}
        `);
        if (terms.length > 0) {
          await transaction
            .insert(retrievalChunkTerms)
            .values(terms.map(([term, tf]) => ({ chunkId: entry.row.chunk_id, term, tf })));
        }
      }
    });
    embedded += batch.length;
    if (embedded % 320 === 0 || embedded === changed.length) {
      console.log(JSON.stringify({ embedded, total: changed.length }));
    }
  }

  await writeIndexMeta(labels.embeddingModel, labels.embeddingRevision);
  await db.execute(sql`ANALYZE retrieval_chunks`);
  await db.execute(sql`ANALYZE retrieval_chunk_terms`);

  console.log(
    JSON.stringify({
      ok: true,
      mode,
      chunks: rows.length,
      changed: changed.length,
      embedded,
    }),
  );
}

if (import.meta.main) {
  main()
    .then(async () => {
      await pool.end();
    })
    .catch(async (error: unknown) => {
      console.error(error instanceof Error ? error.message : String(error));
      await pool.end().catch(() => undefined);
      process.exitCode = 1;
    });
}
