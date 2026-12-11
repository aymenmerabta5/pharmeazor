/**
 * Offline retrieval indexer.
 *
 * Reads the cleaning lab's manifest and Markdown corpus, chunks it, embeds
 * changed chunks with BGE-M3, and writes the dense + BM25 index. It runs
 * outside the request path; the agent only ever reads the index.
 *
 *   bun run retrieval:ingest --dry-run
 *   bun run retrieval:ingest --medicine MED031
 *   bun run retrieval:ingest
 *
 * Required environment:
 *   RETRIEVAL_EMBEDDING_URL      BGE-M3 HTTP endpoint (TEI /embed by default)
 *   RETRIEVAL_EMBEDDING_MODEL    defaults to BAAI/bge-m3
 *   RETRIEVAL_EMBEDDING_REVISION optional operator assertion of the served
 *                               snapshot's revision; unset means "(no revision)"
 *   RETRIEVAL_RERANKER_URL       optional BGE reranker endpoint (TEI /rerank)
 */
import { readFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { eq, notInArray, sql } from "drizzle-orm";
import { db, pool } from "@repo/database";
import {
  retrievalChunkIdMap,
  retrievalChunkIdentityHistory,
  retrievalChunkTerms,
  retrievalChunks,
  retrievalDocuments,
  retrievalIndexMeta,
} from "@repo/database/retrieval";
import {
  chunkMarkdownDocument,
  stripFrontMatter,
  type ChunkDraft,
  type ChunkSourceDocument,
} from "@repo/modules/retrieval";
import {
  LEXICAL_TOKENIZER_VERSION,
  lexicalDocumentLength,
  termFrequencies,
  tokenizeForLexical,
} from "@repo/services/retrieval/tokenize";
import { readRetrievalRuntimeConfig } from "../../adapters/retrieval/config";
import { createHttpEmbeddingAdapter } from "../../adapters/retrieval/embedding";
import {
  openPrecomputedVectors,
  type PrecomputedVectorSource,
} from "../../adapters/retrieval/precomputed";
import { artifactDocumentsFromSnapshot, type LoadedDocument } from "./artifact-documents";
import { textArray } from "../../adapters/retrieval/sql";
import {
  DEFAULT_EXTRACTIONS_PATH,
  applyProvenance,
  provenanceForArtifact,
  readExtractionsIfPresent,
  type ExtractionProvenance,
} from "./provenance";
import { cliCursor } from "./cli";
import {
  archiveAndUpsertDocument,
  documentDeletionRecord,
  documentWriteStore,
  lockArtifact,
  saveDocumentVersion,
  verifiedContentSha256,
} from "./document-versions";
import {
  describeEmbeddingSpace,
  discardMismatchedEmbeddingSpaces,
  planEmbeddingSpaceWrite,
  readEmbeddingSpaces,
  writeIndexMeta,
} from "./embedding-space";
import { positiveInteger, nonNegativeInteger, stringValue, stringArray } from "./json";

interface ManifestRow {
  readonly artifact_id?: unknown;
  readonly artifact_type?: unknown;
  readonly output_path?: unknown;
  readonly status?: unknown;
  readonly document_id?: unknown;
  readonly part_id?: unknown;
  readonly source_id?: unknown;
  readonly source_name?: unknown;
  readonly authority_level?: unknown;
  readonly authority_tier?: unknown;
  readonly jurisdiction?: unknown;
  readonly document_type?: unknown;
  readonly language?: unknown;
  readonly medicine_ids?: unknown;
  readonly medicine_names?: unknown;
  readonly inn?: unknown;
  readonly brand_name?: unknown;
  readonly strength_form?: unknown;
  readonly title?: unknown;
  readonly source_urls?: unknown;
  readonly publication_date?: unknown;
  readonly collected_at?: unknown;
  readonly revision_date?: unknown;
  readonly content_sha256?: unknown;
  readonly [key: string]: unknown;
}

interface IngestOptions {
  readonly root: string;
  readonly manifest: string;
  readonly limit: number | null;
  readonly medicineIds: readonly string[];
  readonly artifactId: string | null;
  readonly dryRun: boolean;
  readonly force: boolean;
  readonly prune: boolean;
  /** Explicitly discard stored vectors from another embedding space and rebuild. */
  readonly rebuild: boolean;
  readonly targetTokens: number;
  readonly maxTokens: number;
  readonly overlapTokens: number;
  readonly notes: string | null;
  readonly requireContext: boolean;
  readonly vectors: string | null;
  /** Treat the precomputed artifact as the corpus snapshot instead of re-chunking. */
  readonly vectorsAsSource: boolean;
  /** Extraction report path, or null to index without extraction provenance. */
  readonly extractions: string | null;
}

interface IngestSummary {
  readonly documents: number;
  readonly chunks: number;
  readonly contextualizedChunks: number;
  readonly fallbackChunks: number;
  readonly embeddedChunks: number;
  readonly retokenizedChunks: number;
  readonly reusedChunks: number;
  readonly injectionChunks: number;
  readonly deletedDocuments: number;
  readonly elapsedMs: number;
  readonly embeddingModel: string;
  readonly embeddingRevision: string | null;
  readonly vectorSource: "http" | "precomputed";
  readonly notesPath: string | null;
  readonly partialProvenanceDocuments: number;
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  const startedAt = performance.now();
  const notes = await readContextNotes(options.notes);
  const rows = await readManifest(options);
  const vectorSource = options.vectors ? await openPrecomputedVectors(options.vectors) : null;
  let documents: LoadedDocument[];
  if (options.vectorsAsSource) {
    if (!vectorSource) throw new Error("--vectors-as-source requires --vectors");
    documents = artifactDocumentsFromSnapshot(vectorSource.artifactChunks(), rows);
  } else {
    const selected = selectRows(rows, options);
    documents = await Promise.all(selected.map((row) => loadDocument(row, options, notes)));
  }
  const extractions = options.extractions
    ? await readExtractionsIfPresent(options.extractions)
    : null;
  const vectorCoverage = vectorSource
    ? validatePrecomputedCoverage(documents, vectorSource, options)
    : null;

  if (options.dryRun) {
    const summary = summarizeDryRun(documents, startedAt, options, notes);
    const provenance = summarizeProvenance(documents, extractions);
    console.log(
      JSON.stringify(
        {
          ok: true,
          dryRun: true,
          ...summary,
          ...provenance,
          vectorSource: vectorSource?.describe() ?? null,
          vectors: vectorCoverage,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (options.requireContext && !options.vectorsAsSource) {
    const missing = documents.flatMap((document) =>
      document.chunks.filter((chunk) => !notes.has(chunk.contextKey)),
    );
    if (missing.length > 0) {
      throw new Error(
        `${missing.length} chunk(s) have no model-written context note; run retrieval:contextualize first or drop --require-context`,
      );
    }
  }

  const httpEmbeddingConfig = vectorSource ? null : readRetrievalRuntimeConfig().embedding;
  const httpEmbedding = httpEmbeddingConfig
    ? createHttpEmbeddingAdapter(httpEmbeddingConfig)
    : null;
  const embeddingModel = vectorSource?.model ?? httpEmbedding!.model;
  // The HTTP embedding response carries no revision, so the operator's
  // explicit RETRIEVAL_EMBEDDING_REVISION assertion is the only revision the
  // served snapshot can record. Unasserted stays null and the embedding-space
  // guard keeps failing closed against a pinned index.
  const embeddingRevision = vectorSource?.revision ?? httpEmbeddingConfig?.revision ?? null;
  const existingSpaces = await readEmbeddingSpaces();
  const discardedSpaces = planEmbeddingSpaceWrite(
    existingSpaces,
    { model: embeddingModel, revision: embeddingRevision },
    { rebuild: options.rebuild, full: isFullRun(options) },
  );
  if (discardedSpaces.length > 0) {
    console.warn(
      `[retrieval] --rebuild discards ${discardedSpaces.map(describeEmbeddingSpace).join(", ")}`,
    );
    await discardMismatchedEmbeddingSpaces({
      model: embeddingModel,
      revision: embeddingRevision,
    });
  }
  const meta = await db
    .select({ tokenizerVersion: retrievalIndexMeta.tokenizerVersion })
    .from(retrievalIndexMeta)
    .where(eq(retrievalIndexMeta.embeddingModel, embeddingModel))
    .limit(1);
  const tokenizerChanged =
    Boolean(meta[0]?.tokenizerVersion) && meta[0]!.tokenizerVersion !== LEXICAL_TOKENIZER_VERSION;

  let embeddedChunks = 0;
  let retokenizedChunks = 0;
  let reusedChunks = 0;
  let chunkCount = 0;
  let injectionChunks = 0;

  for (const document of documents) {
    if (document.chunks.length === 0) {
      console.warn(`[retrieval] no chunks for ${document.source.artifactId}; skipping`);
      continue;
    }
    chunkCount += document.chunks.length;
    injectionChunks += document.chunks.filter((chunk) => chunk.injectionRisk).length;

    const existing = await db
      .select({
        chunkId: retrievalChunks.chunkId,
        chunkUid: retrievalChunks.chunkUid,
        contentHash: retrievalChunks.contentHash,
        embeddingModel: retrievalChunks.embeddingModel,
        embeddingRevision: retrievalChunks.embeddingRevision,
      })
      .from(retrievalChunks)
      .where(eq(retrievalChunks.artifactId, document.source.artifactId));
    const existingById = new Map(existing.map((chunk) => [chunk.chunkId, chunk]));

    // A legacy id that now points at a different chunk identity is recorded
    // before the overwrite. The row is still replaced, because `chunk_id` is
    // the storage key; the history is what makes that replacement auditable.
    const identityChanges = document.chunks.flatMap((chunk) => {
      const current = existingById.get(chunk.chunkId);
      if (!current?.chunkUid || current.chunkUid === chunk.chunkUid) return [];
      return [
        {
          chunkId: chunk.chunkId,
          previousChunkUid: current.chunkUid,
          nextChunkUid: chunk.chunkUid,
          artifactId: chunk.artifactId,
        },
      ];
    });

    const changed = document.chunks.filter((chunk) => {
      const current = existingById.get(chunk.chunkId);
      return (
        options.force ||
        !current ||
        current.contentHash !== chunk.contentHash ||
        current.embeddingModel !== embeddingModel ||
        current.embeddingRevision !== embeddingRevision
      );
    });
    const needsRetokenizing = options.force || tokenizerChanged ? document.chunks : changed;
    const vectors = new Map<string, number[]>();
    if (changed.length > 0) {
      if (vectorSource) {
        for (const chunk of changed) {
          vectors.set(chunk.chunkId, vectorSource.vectorFor(chunk));
        }
        embeddedChunks += changed.length;
      } else {
        const embedded = await httpEmbedding!.embedDocuments(
          changed.map((chunk) => chunk.contextualizedContent),
        );
        if (embedded.length !== changed.length) {
          throw new Error(
            `Embedding server returned ${embedded.length} vectors for ${changed.length} chunks of ${document.source.artifactId}`,
          );
        }
        changed.forEach((chunk, index) => vectors.set(chunk.chunkId, embedded[index]!));
        embeddedChunks += changed.length;
      }
    }
    reusedChunks += document.chunks.length - changed.length;

    await db.transaction(async (transaction) => {
      const documentRow = {
        artifactId: document.source.artifactId,
        documentId: document.source.documentId,
        partId: document.partId,
        sourceId: document.source.sourceId,
        sourceName: document.source.sourceName,
        authorityLevel: document.source.authorityLevel,
        authorityTier: document.authorityTier,
        jurisdiction: document.source.jurisdiction,
        documentType: document.source.documentType,
        language: document.source.language,
        medicineIds: [...document.source.medicineIds],
        medicineNames: [...document.source.medicineNames],
        inn: document.source.inn,
        brandName: document.source.brandName,
        strengthForm: document.source.strengthForm,
        title: document.source.title,
        sourceUrls: [...document.source.sourceUrls],
        publicationDate: document.publicationDate,
        collectedAt: document.collectedAt,
        revisionDate: document.revisionDate,
        contentSha256: document.contentSha256,
        contentMarkdown: document.markdown,
        metadata: extractions
          ? applyProvenance(
              { ...document.row } as Record<string, unknown>,
              provenanceForArtifact(extractions, document.source.artifactId),
            )
          : document.row,
        updatedAt: new Date(),
      };
      // A changed notice is archived before its live row is replaced, exactly
      // as the metadata importer does; the versions history must not depend on
      // which writer ran last.
      await archiveAndUpsertDocument(
        documentWriteStore(transaction, async () => {
          await transaction.insert(retrievalDocuments).values(documentRow).onConflictDoUpdate({
            target: retrievalDocuments.artifactId,
            set: documentRow,
          });
        }),
        documentRow,
      );

      const keepIds = document.chunks.map((chunk) => chunk.chunkId);
      await transaction.execute(sql`
        DELETE FROM retrieval_chunks
        WHERE artifact_id = ${document.source.artifactId}
          AND NOT (chunk_id = ANY(${textArray(keepIds)}))
      `);

      if (identityChanges.length > 0) {
        await transaction.insert(retrievalChunkIdentityHistory).values(identityChanges);
      }

      for (const batch of batchOf(changed, 40)) {
        await transaction
          .insert(retrievalChunks)
          .values(
            batch.map((chunk) => ({
              ...chunkRow(chunk, document.source, embeddingModel, embeddingRevision),
              embedding: vectors.get(chunk.chunkId)!,
            })),
          )
          .onConflictDoUpdate({
            target: retrievalChunks.chunkId,
            set: buildChunkUpdateSet(),
          });
      }

      await transaction
        .insert(retrievalChunkIdMap)
        .values(
          document.chunks.map((chunk) => ({
            legacyChunkId: chunk.chunkId,
            chunkUid: chunk.chunkUid,
            documentUid: chunk.documentUid,
            artifactId: chunk.artifactId,
            status: "current",
            mappedAt: new Date(),
          })),
        )
        .onConflictDoUpdate({
          target: retrievalChunkIdMap.legacyChunkId,
          set: {
            chunkUid: sql`excluded.chunk_uid`,
            documentUid: sql`excluded.document_uid`,
            artifactId: sql`excluded.artifact_id`,
            status: sql`excluded.status`,
            mappedAt: sql`excluded.mapped_at`,
          },
        });

      const retokenizedIds = needsRetokenizing.map((chunk) => chunk.chunkId);
      if (retokenizedIds.length > 0) {
        await transaction.execute(sql`
          DELETE FROM retrieval_chunk_terms
          WHERE chunk_id = ANY(${textArray(retokenizedIds)})
        `);
        const postings = needsRetokenizing.flatMap((chunk) =>
          [...termFrequencies(tokenizeForLexical(chunk.contextualizedContent))].map(
            ([term, tf]) => ({
              chunkId: chunk.chunkId,
              term,
              tf,
            }),
          ),
        );
        for (const batch of batchOf(postings, 1_000)) {
          await transaction.insert(retrievalChunkTerms).values(batch).onConflictDoNothing();
        }
        retokenizedChunks += needsRetokenizing.length;
      }
    });

    console.log(
      JSON.stringify({
        artifactId: document.source.artifactId,
        chunks: document.chunks.length,
        embedded: changed.length,
        retokenized: needsRetokenizing.length,
      }),
    );
  }

  let deletedDocuments = 0;
  if (options.prune) {
    deletedDocuments = await pruneDocuments(rows);
  }

  // Record this run's model and revision explicitly; `max(revision)` would
  // report a mixed index as one revision.
  await writeIndexMeta(embeddingModel, embeddingRevision);
  await db.execute(sql`ANALYZE retrieval_chunks`);
  await db.execute(sql`ANALYZE retrieval_chunk_terms`);

  const allChunks = documents.flatMap((document) => document.chunks);
  const contextualizedChunks = options.vectorsAsSource
    ? allChunks.length
    : allChunks.filter((chunk) => notes.has(chunk.contextKey)).length;
  const summary: IngestSummary = {
    documents: documents.length,
    chunks: chunkCount,
    contextualizedChunks,
    fallbackChunks: allChunks.length - contextualizedChunks,
    embeddedChunks,
    retokenizedChunks,
    reusedChunks,
    injectionChunks,
    deletedDocuments,
    elapsedMs: Math.round(performance.now() - startedAt),
    embeddingModel,
    embeddingRevision,
    vectorSource: vectorSource ? "precomputed" : "http",
    notesPath: options.vectorsAsSource ? null : options.notes,
    partialProvenanceDocuments: options.vectorsAsSource
      ? documents.filter((document) => document.row.partial_provenance === true).length
      : 0,
  };
  console.log(
    JSON.stringify(
      {
        ok: true,
        ...summary,
        ...summarizeProvenance(documents, extractions),
        extractionsPath: options.extractions,
      },
      null,
      2,
    ),
  );
}

export function parseOptions(argv: readonly string[]): IngestOptions {
  let root = process.env.RETRIEVAL_CORPUS_ROOT?.trim() || "tooling/cleaning-lab/output";
  let manifest: string | null = null;
  let limit: number | null = null;
  let artifactId: string | null = null;
  let dryRun = false;
  let force = false;
  let prune = false;
  let rebuild = false;
  let targetTokens = 800;
  let maxTokens = 1_024;
  let overlapTokens = 100;
  let notes: string | null = resolve("tooling/cleaning-lab/output/context/notes.jsonl");
  let requireContext = false;
  let vectors: string | null = null;
  let vectorsAsSource = false;
  let extractions: string | null = DEFAULT_EXTRACTIONS_PATH;
  const medicineIds: string[] = [];

  const cursor = cliCursor(argv);
  while (!cursor.done) {
    const argument = cursor.flag;
    switch (argument) {
      case "--root":
        root = cursor.value();
        break;
      case "--manifest":
        manifest = cursor.value();
        break;
      case "--limit":
        limit = positiveInteger(cursor.value(), "--limit");
        break;
      case "--artifact":
        artifactId = cursor.value().trim();
        break;
      case "--medicine":
        for (const value of cursor.value().split(",")) {
          const id = value.trim();
          if (!/^MED\d{3}$/.test(id)) throw new Error(`Invalid medicine id: ${id}`);
          medicineIds.push(id);
        }
        break;
      case "--target-tokens":
        targetTokens = positiveInteger(cursor.value(), "--target-tokens");
        break;
      case "--max-tokens":
        maxTokens = positiveInteger(cursor.value(), "--max-tokens");
        break;
      case "--overlap-tokens":
        overlapTokens = nonNegativeInteger(cursor.value(), "--overlap-tokens");
        break;
      case "--max-chars":
        throw new Error(
          "--max-chars was replaced by --target-tokens and --max-tokens (chunk-identity-v2)",
        );
      case "--notes":
        notes = cursor.value();
        break;
      case "--no-notes":
        notes = null;
        break;
      case "--require-context":
        requireContext = true;
        break;
      case "--vectors":
        vectors = resolve(cursor.value());
        break;
      case "--vectors-as-source":
        vectorsAsSource = true;
        break;
      case "--extractions":
        extractions = resolve(cursor.value());
        break;
      case "--no-provenance":
        extractions = null;
        break;
      case "--dry-run":
        dryRun = true;
        break;
      case "--force":
        force = true;
        break;
      case "--prune":
        prune = true;
        break;
      case "--rebuild":
        rebuild = true;
        break;
      case "--help":
        console.log(
          [
            "bun run retrieval:ingest [options]",
            "  --root <path>       corpus root (default tooling/cleaning-lab/output)",
            "  --manifest <path>   manifest path (default <root>/manifest.jsonl)",
            "  --limit <n>         index at most n documents",
            "  --medicine <id>     index one or more MEDxxx documents",
            "  --artifact <id>     index one artifact",
            "  --target-tokens <n> soft chunk target in tokens (default 800)",
            "  --max-tokens <n>    hard chunk ceiling in tokens (default 1024)",
            "  --overlap-tokens <n> overlap between parts of one section (default 100)",
            "  --max-chars <n>     removed; use --target-tokens/--max-tokens",
            "  --notes <path>      model context notes (default tooling/cleaning-lab/output/context/notes.jsonl)",
            "  --no-notes          ignore model context notes and use the fallback note",
            "  --require-context   fail when any selected chunk has no model-written note",
            "  --vectors <dir>     load vectors.npy + chunks.jsonl instead of an embedding server",
            "  --vectors-as-source treat the artifact chunks as the corpus snapshot (no re-chunk)",
            "  --extractions <csv> extraction report carrying status, review flag and timestamp",
            "                      (default tooling/collection-lab/data/metadata/extractions.csv)",
            "  --no-provenance     index without extraction status or review flags",
            "  --dry-run           chunk and report without a database or embedding server",
            "  --force             re-embed every selected chunk",
            "  --prune             delete documents absent from the manifest (full run only)",
            "  --rebuild           discard vectors from another model/revision and rebuild (full run only)",
          ].join("\n"),
        );
        process.exit(0);
        break;
      default:
        throw new Error(`Unknown option: ${argument}`);
    }
    cursor.advance();
  }

  if (prune && (limit !== null || medicineIds.length > 0 || artifactId)) {
    throw new Error("--prune is only allowed on a full, unfiltered ingest");
  }
  if (rebuild && (limit !== null || medicineIds.length > 0 || artifactId)) {
    throw new Error("--rebuild is only allowed on a full, unfiltered ingest");
  }
  if (vectorsAsSource && !vectors) {
    throw new Error("--vectors-as-source requires --vectors");
  }

  const resolvedRoot = resolve(root);
  return {
    root: resolvedRoot,
    manifest: resolve(manifest ?? join(resolvedRoot, "manifest.jsonl")),
    limit,
    medicineIds: [...new Set(medicineIds)],
    artifactId,
    dryRun,
    force,
    prune,
    rebuild,
    targetTokens,
    maxTokens,
    overlapTokens,
    notes: notes ? resolve(notes) : null,
    requireContext,
    vectors,
    vectorsAsSource,
    extractions: extractions ? resolve(extractions) : null,
  };
}

async function readManifest(options: IngestOptions): Promise<ManifestRow[]> {
  const text = await readFile(options.manifest, "utf8");
  const rows: ManifestRow[] = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (cause) {
      throw new Error(`Manifest line ${index + 1} is not valid JSON`, { cause });
    }
    if (!parsed || typeof parsed !== "object") {
      throw new Error(`Manifest line ${index + 1} is not an object`);
    }
    rows.push(parsed as ManifestRow);
  }
  return rows;
}

function selectRows(rows: readonly ManifestRow[], options: IngestOptions): ManifestRow[] {
  const seen = new Set<string>();
  const selected: ManifestRow[] = [];
  for (const row of rows) {
    if (row.artifact_type !== "document" || row.status !== "clean") continue;
    if (typeof row.output_path !== "string" || !row.output_path) continue;
    const artifactId = stringValue(row.artifact_id);
    if (!artifactId || seen.has(artifactId)) continue;
    if (options.artifactId && artifactId !== options.artifactId) continue;
    if (options.medicineIds.length > 0) {
      const medicineIds = stringArray(row.medicine_ids);
      if (!options.medicineIds.some((id) => medicineIds.includes(id))) continue;
    }
    seen.add(artifactId);
    selected.push(row);
    if (options.limit !== null && selected.length >= options.limit) break;
  }
  return selected;
}

async function loadDocument(
  row: ManifestRow,
  options: IngestOptions,
  notes: ReadonlyMap<string, string>,
): Promise<LoadedDocument> {
  const artifactId = stringValue(row.artifact_id);
  const outputPath = stringValue(row.output_path);
  const title = stringValue(row.title);
  const sourceId = stringValue(row.source_id);
  if (!artifactId || !outputPath || !title || !sourceId) {
    throw new Error(
      `Manifest row ${artifactId ?? "(unknown)"} is missing required identity fields`,
    );
  }
  const authorityLevel = Number(row.authority_level);
  if (!Number.isInteger(authorityLevel) || authorityLevel < 1 || authorityLevel > 4) {
    throw new Error(`Manifest row ${artifactId} has an invalid authority level`);
  }
  const filePath = resolveCorpusPath(options.root, outputPath);
  const markdown = await readFile(filePath, "utf8");
  const partId = stringValue(row.part_id);
  const contentMarkdown = stripFrontMatter(markdown);
  const contentSha256 = verifiedContentSha256(
    artifactId,
    stringValue(row.content_sha256),
    contentMarkdown,
  );
  const source: ChunkSourceDocument = {
    artifactId,
    documentId: stringValue(row.document_id) ?? artifactId,
    partId: partId ?? undefined,
    contentSha256,
    title,
    sourceId,
    sourceName: stringValue(row.source_name) ?? sourceId,
    authorityLevel,
    jurisdiction: stringValue(row.jurisdiction),
    documentType: stringValue(row.document_type) ?? "document",
    language: stringValue(row.language) ?? "unknown",
    medicineIds: stringArray(row.medicine_ids),
    medicineNames: stringArray(row.medicine_names),
    inn: stringValue(row.inn),
    brandName: stringValue(row.brand_name),
    strengthForm: stringValue(row.strength_form),
    sourceUrls: stringArray(row.source_urls),
  };
  return {
    row,
    source,
    partId,
    authorityTier: stringValue(row.authority_tier),
    publicationDate: dateValue(row.publication_date),
    collectedAt: dateValue(row.collected_at),
    revisionDate: dateValue(row.revision_date),
    contentSha256,
    markdown: contentMarkdown,
    chunks: chunkMarkdownDocument(source, markdown, {
      targetTokens: options.targetTokens,
      maxTokens: options.maxTokens,
      overlapTokens: options.overlapTokens,
      contextNotes: notes,
    }),
  };
}

function resolveCorpusPath(root: string, outputPath: string): string {
  const target = resolve(root, outputPath.replaceAll("\\", "/"));
  const relation = relative(root, target);
  if (relation.startsWith("..") || isAbsolute(relation)) {
    throw new Error(`Manifest path escapes the corpus root: ${outputPath}`);
  }
  return target;
}

function chunkRow(
  chunk: ChunkDraft,
  source: ChunkSourceDocument,
  embeddingModel: string,
  embeddingRevision: string | null,
) {
  return {
    chunkId: chunk.chunkId,
    chunkUid: chunk.chunkUid,
    documentUid: chunk.documentUid,
    legacyChunkId: chunk.legacyChunkId,
    identityVersion: chunk.identityVersion,
    artifactId: chunk.artifactId,
    sectionCode: chunk.sectionCode,
    sectionCodes: [...chunk.sectionCodes],
    sectionHeading: chunk.sectionHeading,
    sectionPath: chunk.sectionPath,
    sectionSource: chunk.sectionSource,
    sectionConfidence: chunk.sectionConfidence,
    sectionMixed: chunk.sectionMixed,
    contextKey: chunk.contextKey,
    ordinal: chunk.ordinal,
    content: chunk.content,
    contextualizedContent: chunk.contextualizedContent,
    contentHash: chunk.contentHash,
    termCount: lexicalDocumentLength(tokenizeForLexical(chunk.contextualizedContent)),
    tokenEstimate: chunk.tokenEstimate,
    language: source.language,
    medicineIds: [...source.medicineIds],
    medicineNames: [...source.medicineNames],
    sourceId: source.sourceId,
    sourceName: source.sourceName,
    authorityLevel: source.authorityLevel,
    documentType: source.documentType,
    sourceUrls: [...source.sourceUrls],
    embeddingModel,
    embeddingRevision,
    injectionRisk: chunk.injectionRisk,
    updatedAt: new Date(),
  };
}

function buildChunkUpdateSet() {
  return {
    chunkUid: sql`excluded.chunk_uid`,
    documentUid: sql`excluded.document_uid`,
    legacyChunkId: sql`excluded.legacy_chunk_id`,
    identityVersion: sql`excluded.identity_version`,
    sectionCode: sql`excluded.section_code`,
    sectionCodes: sql`excluded.section_codes`,
    sectionHeading: sql`excluded.section_heading`,
    sectionPath: sql`excluded.section_path`,
    sectionSource: sql`excluded.section_source`,
    sectionConfidence: sql`excluded.section_confidence`,
    sectionMixed: sql`excluded.section_mixed`,
    contextKey: sql`excluded.context_key`,
    ordinal: sql`excluded.ordinal`,
    content: sql`excluded.content`,
    contextualizedContent: sql`excluded.contextualized_content`,
    contentHash: sql`excluded.content_hash`,
    termCount: sql`excluded.term_count`,
    tokenEstimate: sql`excluded.token_estimate`,
    language: sql`excluded.language`,
    medicineIds: sql`excluded.medicine_ids`,
    medicineNames: sql`excluded.medicine_names`,
    sourceId: sql`excluded.source_id`,
    sourceName: sql`excluded.source_name`,
    authorityLevel: sql`excluded.authority_level`,
    documentType: sql`excluded.document_type`,
    sourceUrls: sql`excluded.source_urls`,
    embeddingModel: sql`excluded.embedding_model`,
    embeddingRevision: sql`excluded.embedding_revision`,
    embedding: sql`excluded.embedding`,
    injectionRisk: sql`excluded.injection_risk`,
    updatedAt: sql`excluded.updated_at`,
  };
}

function validatePrecomputedCoverage(
  documents: readonly LoadedDocument[],
  source: PrecomputedVectorSource,
  options: IngestOptions,
): { readonly chunks: number; readonly artifactChunks: number; readonly extra: number } {
  const seen = new Set<string>();
  for (const document of documents) {
    for (const chunk of document.chunks) {
      source.validateChunk(chunk);
      seen.add(chunk.chunkId);
    }
  }
  const extra = source.chunkIds().filter((chunkId) => !seen.has(chunkId));
  const complete =
    options.limit === null && options.medicineIds.length === 0 && options.artifactId === null;
  if (complete && extra.length > 0) {
    throw new Error(
      `${extra.length} precomputed chunk(s) are not produced by the corpus chunker (first: ${extra
        .slice(0, 3)
        .join(", ")}); re-run the embedding lab after changing the chunker`,
    );
  }
  return { chunks: seen.size, artifactChunks: source.rows, extra: extra.length };
}

function isFullRun(options: IngestOptions): boolean {
  return options.limit === null && options.medicineIds.length === 0 && options.artifactId === null;
}

async function pruneDocuments(rows: readonly ManifestRow[]): Promise<number> {
  const keep = [
    ...new Set(
      rows
        .filter((row) => row.artifact_type === "document" && row.status === "clean")
        .map((row) => stringValue(row.artifact_id))
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  if (keep.length === 0) {
    console.warn("[retrieval] refusing to prune against an empty manifest");
    return 0;
  }
  return db.transaction(async (transaction) => {
    // A pruned document is still a version: archive the live snapshot before
    // the DELETE cascades into its chunks, or its content is unrecoverable.
    const doomed = await transaction
      .select()
      .from(retrievalDocuments)
      .where(notInArray(retrievalDocuments.artifactId, keep))
      .orderBy(retrievalDocuments.artifactId);
    const deletedAt = new Date();
    for (const previous of doomed) {
      // Same per-artifact lock as the writers: a row committed between the
      // SELECT and the DELETE cannot slip in without a tombstone. The rows are
      // ordered, so concurrent prunes cannot deadlock each other.
      await lockArtifact(transaction, previous.artifactId);
      await saveDocumentVersion(transaction, documentDeletionRecord(previous, deletedAt));
    }
    const result = await transaction.execute<{ artifact_id: string }>(sql`
      DELETE FROM retrieval_documents
      WHERE NOT (artifact_id = ANY(${textArray(keep)}))
      RETURNING artifact_id
    `);
    for (const row of result.rows) {
      console.warn(`[retrieval] pruned ${row.artifact_id}`);
    }
    return result.rows.length;
  });
}

function summarizeDryRun(
  documents: readonly LoadedDocument[],
  startedAt: number,
  options: IngestOptions,
  notes: ReadonlyMap<string, string>,
) {
  const chunks = documents.flatMap((document) => document.chunks);
  const contextualizedChunks = options.vectorsAsSource
    ? chunks.length
    : chunks.filter((chunk) => notes.has(chunk.contextKey)).length;
  return {
    documents: documents.length,
    chunks: chunks.length,
    contextualizedChunks,
    fallbackChunks: chunks.length - contextualizedChunks,
    notesPath: options.vectorsAsSource ? null : options.notes,
    partialProvenanceDocuments: options.vectorsAsSource
      ? documents.filter((document) => document.row.partial_provenance === true).length
      : 0,
    injectionChunks: chunks.filter((chunk) => chunk.injectionRisk).length,
    terms: chunks.reduce(
      (total, chunk) =>
        total + lexicalDocumentLength(tokenizeForLexical(chunk.contextualizedContent)),
      0,
    ),
    maximumChunkCharacters: chunks.reduce(
      (maximum, chunk) => Math.max(maximum, chunk.content.length),
      0,
    ),
    sections: [...new Set(chunks.flatMap((chunk) => chunk.sectionCodes))].sort(),
    elapsedMs: Math.round(performance.now() - startedAt),
  };
}

/**
 * Report how many selected documents carry extraction provenance.
 *
 * The corpus data is not committed, so a checkout without the extraction
 * report is normal. The count makes the gap visible in the dry run instead of
 * silently indexing every document as if it extracted cleanly.
 */
function summarizeProvenance(
  documents: readonly LoadedDocument[],
  extractions: ReadonlyMap<string, ExtractionProvenance> | null,
) {
  let withStatus = 0;
  let partial = 0;
  let review = 0;
  for (const document of documents) {
    const provenance = extractions
      ? provenanceForArtifact(extractions, document.source.artifactId)
      : null;
    if (provenance?.extractionStatus) withStatus += 1;
    if (provenance?.extractionStatus === "PARTIAL") partial += 1;
    if (provenance?.reviewRequired === true) review += 1;
  }
  return {
    documentsWithExtractionStatus: withStatus,
    partialExtractions: partial,
    reviewRequired: review,
  };
}

/**
 * Read the model-written context notes. The file is append-only JSONL and the
 * last row for a key wins, so a re-contextualized chunk can be corrected
 * without rewriting the file.
 */
async function readContextNotes(path: string | null): Promise<Map<string, string>> {
  const notes = new Map<string, string>();
  if (!path) return notes;
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return notes;
    throw error;
  }
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (cause) {
      throw new Error(`Context note line ${index + 1} is not valid JSON`, { cause });
    }
    if (!parsed || typeof parsed !== "object") continue;
    const row = parsed as { context_key?: unknown; note?: unknown };
    if (typeof row.context_key !== "string" || typeof row.note !== "string") continue;
    const note = row.note.trim();
    if (note) notes.set(row.context_key, note);
  }
  return notes;
}

function dateValue(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function batchOf<T>(items: readonly T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    batches.push(items.slice(index, index + size));
  }
  return batches;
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
