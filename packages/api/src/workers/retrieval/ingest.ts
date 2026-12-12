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
 *   RETRIEVAL_EMBEDDING_REVISION required for HTTP embedding ingest: the
 *                               operator assertion of the served snapshot's
 *                               revision. Missing fails closed here (the
 *                               query path is unaffected; a precomputed
 *                               artifact carries its own revision instead).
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
  exportMismatchedEmbeddingSpaces,
  planEmbeddingSpaceWrite,
  readEmbeddingSpaces,
  writeIndexMeta,
} from "./embedding-space";
import { CONTEXT_NOTE_V2_PROFILE, CONTEXT_SUMMARY_V1_PROFILE } from "./contextualize";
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
  /** Notes in the notes file with no provenance fields at all (legacy corpus). */
  readonly legacyUnprovenancedNotes: number;
  /** Whether this run prunes documents absent from the manifest. */
  readonly prune: boolean;
}

/**
 * One model-written note plus the provenance it arrived with, if any.
 * `promptVersion` normalizes both `prompt_version` and `prompt_profile`.
 */
export interface ContextNoteRecord {
  readonly note: string;
  readonly model?: string;
  readonly promptVersion?: string;
  readonly promptSha256?: string;
}

export interface ContextNotesFile {
  readonly textByKey: ReadonlyMap<string, string>;
  readonly recordsByKey: ReadonlyMap<string, ContextNoteRecord>;
  /** Final (last-wins) note records carrying none of the provenance fields. */
  readonly legacyUnprovenancedNotes: number;
}

export function isLegacyUnprovenancedNote(record: ContextNoteRecord): boolean {
  return !record.model?.trim() && !record.promptVersion?.trim() && !record.promptSha256?.trim();
}

export function hasValidNoteProvenance(record: ContextNoteRecord): boolean {
  return Boolean(
    record.model?.trim() &&
    (record.promptVersion === CONTEXT_SUMMARY_V1_PROFILE ||
      record.promptVersion === CONTEXT_NOTE_V2_PROFILE) &&
    record.promptSha256 &&
    /^[a-f0-9]{64}$/.test(record.promptSha256),
  );
}

const NOTE_NUMBER_TOKEN = /\d+(?:[.,]\d+)*/g;
const NOTE_ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g;
const NOTE_LATIN_SCRIPT = /[A-Za-zÀ-ÖØ-öø-ÿ]/g;

function noteScriptOf(value: string): "ar" | "latin" | "other" {
  const arabic = value.match(NOTE_ARABIC_SCRIPT)?.length ?? 0;
  const latin = value.match(NOTE_LATIN_SCRIPT)?.length ?? 0;
  if (arabic > 0 && arabic >= latin) return "ar";
  if (latin > 0) return "latin";
  return "other";
}

/**
 * Validate a note that claims provenance (any provenance field present):
 * well-formed model/profile/hash, script matching the document language,
 * and every number in the note supported by the document. Legacy notes
 * (no fields at all) return no errors here — ingest tolerates and counts
 * them, and only `--require-context` rejects them. Length limits are
 * deliberately NOT enforced here: v1 summaries are long by design, and
 * the strict per-profile limits live in contextualize.ts `apply`.
 */
export function validateProvenancedNoteRecord(
  record: ContextNoteRecord,
  documentMarkdown: string,
  language?: string | null,
): readonly string[] {
  if (isLegacyUnprovenancedNote(record)) return [];
  const errors: string[] = [];
  if (!record.model?.trim()) errors.push("note has no model provenance");
  if (!record.promptVersion?.trim()) {
    errors.push("note has no prompt_version/prompt_profile provenance");
  } else if (
    record.promptVersion !== CONTEXT_SUMMARY_V1_PROFILE &&
    record.promptVersion !== CONTEXT_NOTE_V2_PROFILE
  ) {
    errors.push(
      `note prompt_version ${record.promptVersion} is not ${CONTEXT_SUMMARY_V1_PROFILE} or ${CONTEXT_NOTE_V2_PROFILE}`,
    );
  }
  if (!record.promptSha256 || !/^[a-f0-9]{64}$/.test(record.promptSha256)) {
    errors.push("note has no valid prompt_sha256 provenance");
  }
  const expectedScript = language === "ar" ? "ar" : "latin";
  if (language && noteScriptOf(record.note) !== expectedScript) {
    errors.push(`note script ${noteScriptOf(record.note)} is not ${expectedScript}`);
  }
  const documentNumbers = new Set(
    (documentMarkdown.match(NOTE_NUMBER_TOKEN) ?? []).map((value) => value.replace(",", ".")),
  );
  for (const number of record.note.match(NOTE_NUMBER_TOKEN) ?? []) {
    if (!documentNumbers.has(number.replace(",", "."))) {
      errors.push(`number "${number}" is absent from the document`);
    }
  }
  return errors;
}

/**
 * HTTP embedding ingest must name the served snapshot's revision. The
 * query path keeps tolerating an unasserted revision; only this writer
 * fails closed, because it stamps the revision onto stored vectors.
 */
export function requireHttpEmbeddingRevision(revision: string | null): string {
  const trimmed = revision?.trim();
  if (!trimmed) {
    throw new Error(
      "HTTP embedding ingest requires RETRIEVAL_EMBEDDING_REVISION: set it to the served BGE-M3 snapshot revision (the query path is unaffected; use a precomputed --vectors artifact to ingest without one)",
    );
  }
  return trimmed;
}

/**
 * Resolve the revision stamped on ingested vectors. A precomputed artifact
 * keeps its own revision, including null: the nullish coalescing form
 * (`vectorSource?.revision ?? ...`) would fall through on a null artifact
 * revision and wrongly demand the HTTP assertion. Only the HTTP path
 * (no vector source) requires `RETRIEVAL_EMBEDDING_REVISION`.
 */
export function resolveIngestEmbeddingRevision(input: {
  readonly vectorSource: { readonly revision: string | null } | null;
  readonly httpRevision: string | null;
}): string | null {
  return input.vectorSource
    ? input.vectorSource.revision
    : requireHttpEmbeddingRevision(input.httpRevision);
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  const startedAt = performance.now();
  const notesFile = await readContextNotesFile(options.notes);
  const notes = notesFile.textByKey;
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

  // Notes that claim provenance are validated against their document
  // (script + number support + well-formed provenance). Legacy notes with
  // no provenance fields are tolerated on a normal ingest — the shipped
  // corpus is exactly that — and counted in the summary instead.
  if (!options.vectorsAsSource) {
    validateAppliedProvenancedNotes(documents, notesFile.recordsByKey);
  }

  if (options.dryRun) {
    const summary = summarizeDryRun(documents, startedAt, options, notesFile);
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
    // --require-context also requires provenance: a legacy unprovenanced
    // note satisfies a plain ingest, but not an audited one.
    const unprovenanced = documents.flatMap((document) =>
      document.chunks.filter((chunk) => {
        const record = notesFile.recordsByKey.get(chunk.contextKey);
        return !record || !hasValidNoteProvenance(record);
      }),
    );
    if (unprovenanced.length > 0) {
      throw new Error(
        `${unprovenanced.length} chunk(s) use a context note without valid provenance (model, prompt_version/prompt_profile, prompt_sha256); regenerate notes with provenance or drop --require-context`,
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
  // served snapshot can record — and HTTP ingest now requires it (see
  // requireHttpEmbeddingRevision). The precomputed path keeps using the
  // artifact's own revision, including null.
  const embeddingRevision = resolveIngestEmbeddingRevision({
    vectorSource,
    httpRevision: httpEmbeddingConfig?.revision ?? null,
  });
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
    // Export before the destructive delete (see embedding-space.ts for the
    // operator-run restore instructions and the no-blue/green limitation).
    const backupPath = await exportMismatchedEmbeddingSpaces(
      { model: embeddingModel, revision: embeddingRevision },
      join(options.root, "backups"),
    );
    console.warn(
      `[retrieval] rebuild backup written to ${backupPath} before discarding mismatched rows`,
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

      // Backfill note (chunk-identity-v3): v2 rows embed the whole-document
      // hash in documentUid, so the first v3 ingest rewrites chunkUid/
      // documentUid for unchanged chunks and records legacy-id moves in the
      // identity-history table above. A full ingest rewrites the whole map;
      // after a partial v3 ingest, run `retrieval:identity:backfill` to
      // refresh map rows this run did not touch. Legacy chunk_id is
      // unchanged throughout, so citations keep resolving during transition.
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
    legacyUnprovenancedNotes: options.vectorsAsSource ? 0 : notesFile.legacyUnprovenancedNotes,
    prune: options.prune,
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
  let pruneDisabled = false;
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
        pruneDisabled = false;
        break;
      case "--no-prune":
        prune = false;
        pruneDisabled = true;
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
            "  --require-context   fail when any selected chunk has no model-written note, or its note lacks valid provenance (model, prompt_version/prompt_profile, prompt_sha256)",
            "  --vectors <dir>     load vectors.npy + chunks.jsonl instead of an embedding server",
            "  --vectors-as-source treat the artifact chunks as the corpus snapshot (no re-chunk)",
            "  --extractions <csv> extraction report carrying status, review flag and timestamp",
            "                      (default tooling/collection-lab/data/metadata/extractions.csv)",
            "  --no-provenance     index without extraction status or review flags",
            "  --dry-run           chunk and report without a database or embedding server",
            "  --force             re-embed every selected chunk",
            "  --prune             delete documents absent from the manifest (default on full, unfiltered runs; not with --vectors-as-source)",
            "  --no-prune          keep documents absent from the manifest",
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

  // Prune-by-default: a full, unfiltered run deletes documents absent from
  // the manifest unless --no-prune was given. Filtered runs never prune
  // (their manifest view is partial, so absence proves nothing), and
  // --vectors-as-source runs do not prune by default either: their corpus
  // is the artifact snapshot, not the manifest, so the manifest keep-list
  // could delete artifact-only documents just inserted. Explicit --prune
  // remains available for those runs.
  const fullRun = limit === null && medicineIds.length === 0 && !artifactId;
  if (!pruneDisabled && fullRun && !vectorsAsSource) prune = true;
  if (prune && !fullRun) {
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

/**
 * Validate every applied note that claims provenance against its document.
 * Legacy unprovenanced notes are skipped here (tolerated + counted above).
 */
function validateAppliedProvenancedNotes(
  documents: readonly LoadedDocument[],
  recordsByKey: ReadonlyMap<string, ContextNoteRecord>,
): void {
  const failures: string[] = [];
  for (const document of documents) {
    for (const chunk of document.chunks) {
      const record = recordsByKey.get(chunk.contextKey);
      if (!record) continue;
      const errors = validateProvenancedNoteRecord(
        record,
        document.markdown,
        document.source.language,
      );
      if (errors.length > 0) failures.push(`${chunk.chunkId}: ${errors.join("; ")}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(
      `${failures.length} provenanced context note(s) failed validation:\n${failures.slice(0, 5).join("\n")}`,
    );
  }
}

function summarizeDryRun(
  documents: readonly LoadedDocument[],
  startedAt: number,
  options: IngestOptions,
  notesFile: ContextNotesFile,
) {
  const chunks = documents.flatMap((document) => document.chunks);
  const contextualizedChunks = options.vectorsAsSource
    ? chunks.length
    : chunks.filter((chunk) => notesFile.textByKey.has(chunk.contextKey)).length;
  return {
    documents: documents.length,
    chunks: chunks.length,
    contextualizedChunks,
    fallbackChunks: chunks.length - contextualizedChunks,
    legacyUnprovenancedNotes: options.vectorsAsSource ? 0 : notesFile.legacyUnprovenancedNotes,
    prune: options.prune,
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
 * Read the model-written context notes with their provenance. The file is
 * append-only JSONL and the last row for a key wins, so a re-contextualized
 * chunk can be corrected without rewriting the file. Rows may carry
 * `model`, `prompt_version` (or `prompt_profile`) and `prompt_sha256`;
 * rows with none of those are the legacy shipped corpus — kept verbatim,
 * counted as `legacyUnprovenancedNotes`, and tolerated on a normal ingest.
 */
export async function readContextNotesFile(path: string | null): Promise<ContextNotesFile> {
  const textByKey = new Map<string, string>();
  const recordsByKey = new Map<string, ContextNoteRecord>();
  const empty: ContextNotesFile = { textByKey, recordsByKey, legacyUnprovenancedNotes: 0 };
  if (!path) return empty;
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return empty;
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
    const row = parsed as {
      context_key?: unknown;
      note?: unknown;
      model?: unknown;
      prompt_version?: unknown;
      prompt_profile?: unknown;
      prompt_sha256?: unknown;
    };
    if (typeof row.context_key !== "string" || typeof row.note !== "string") continue;
    const note = row.note.trim();
    if (!note) continue;
    textByKey.set(row.context_key, note);
    recordsByKey.set(row.context_key, {
      note,
      ...(typeof row.model === "string" && row.model.trim() ? { model: row.model.trim() } : {}),
      ...(typeof row.prompt_version === "string" && row.prompt_version.trim()
        ? { promptVersion: row.prompt_version.trim() }
        : typeof row.prompt_profile === "string" && row.prompt_profile.trim()
          ? { promptVersion: row.prompt_profile.trim() }
          : {}),
      ...(typeof row.prompt_sha256 === "string" && row.prompt_sha256.trim()
        ? { promptSha256: row.prompt_sha256.trim() }
        : {}),
    });
  }
  const legacyUnprovenancedNotes = [...recordsByKey.values()].filter(
    isLegacyUnprovenancedNote,
  ).length;
  return { textByKey, recordsByKey, legacyUnprovenancedNotes };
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
