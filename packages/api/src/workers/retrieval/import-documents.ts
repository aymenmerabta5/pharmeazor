/**
 * Offline document-metadata importer.
 *
 * The graph builder reads `retrieval_documents`, so live document-edge checks
 * need those rows even when the embedding index is not being rebuilt. This
 * worker imports the cleaning lab's clean Markdown documents and provenance
 * without chunking, embedding or touching `retrieval_chunks`.
 *
 *   bun run retrieval:import:documents --dry-run
 *   bun run retrieval:import:documents
 *   bun run retrieval:import:documents --medicine MED013
 *
 * It is intentionally not a replacement for `retrieval:ingest`: run ingest
 * when the hybrid index must be updated. This worker only makes the graph
 * input reproducible.
 */
import { readFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { desc, eq } from "drizzle-orm";

import { stripFrontMatter } from "@repo/modules/retrieval";
import { db, pool } from "@repo/database";
import { retrievalDocuments, retrievalDocumentVersions } from "@repo/database/retrieval";
import { sha256 } from "@repo/modules/retrieval/hash";
import { cliCursor } from "./cli";
import { stringValue, stringArray } from "./json";

export interface ManifestRow extends Record<string, unknown> {
  readonly artifact_id?: unknown;
  readonly artifact_type?: unknown;
  readonly status?: unknown;
  readonly output_path?: unknown;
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
}

export interface ImportDocumentsOptions {
  readonly root: string;
  readonly manifest: string;
  readonly limit: number | null;
  readonly medicineIds: readonly string[];
  readonly artifactId: string | null;
  readonly dryRun: boolean;
}

export interface DocumentRecord {
  readonly artifactId: string;
  readonly documentId: string;
  readonly partId: string | null;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly authorityLevel: number;
  readonly authorityTier: string | null;
  readonly jurisdiction: string | null;
  readonly documentType: string;
  readonly language: string;
  readonly medicineIds: string[];
  readonly medicineNames: string[];
  readonly inn: string | null;
  readonly brandName: string | null;
  readonly strengthForm: string | null;
  readonly title: string;
  readonly sourceUrls: string[];
  readonly publicationDate: Date | null;
  readonly collectedAt: Date | null;
  readonly revisionDate: Date | null;
  readonly contentSha256: string;
  readonly contentMarkdown: string;
  readonly metadata: Record<string, unknown>;
  readonly updatedAt: Date;
}

export interface DocumentVersionRecord {
  readonly versionId: string;
  readonly artifactId: string;
  readonly documentId: string;
  readonly contentSha256: string;
  readonly supersededBySha256: string;
  readonly publicationDate: Date | null;
  readonly collectedAt: Date | null;
  readonly revisionDate: Date | null;
  readonly snapshot: Record<string, unknown>;
  readonly supersededAt: Date;
}

/** The live-row fields a version snapshot needs; a full drizzle row satisfies it. */
export interface StoredDocument {
  readonly artifactId: string;
  readonly documentId: string;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly authorityLevel: number;
  readonly title: string;
  readonly sourceUrls: readonly string[];
  readonly publicationDate: Date | null;
  readonly collectedAt: Date | null;
  readonly revisionDate: Date | null;
  readonly contentSha256: string;
  readonly contentMarkdown: string;
  readonly metadata: unknown;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * The archived snapshot of a live document row that a new version replaces.
 *
 * A re-import with the same content hash is not a version: it returns null.
 * The snapshot keeps identity, content and provenance as plain JSON, with the
 * dates stringified so the archive is stable whatever the driver does with
 * Date values.
 */
export function documentVersionRecord(
  previous: StoredDocument,
  next: DocumentRecord,
): DocumentVersionRecord | null {
  if (previous.contentSha256 === next.contentSha256) return null;
  return {
    versionId: `${previous.artifactId}:${previous.contentSha256}`,
    artifactId: previous.artifactId,
    documentId: previous.documentId,
    contentSha256: previous.contentSha256,
    supersededBySha256: next.contentSha256,
    publicationDate: previous.publicationDate,
    collectedAt: previous.collectedAt,
    revisionDate: previous.revisionDate,
    snapshot: {
      artifactId: previous.artifactId,
      documentId: previous.documentId,
      sourceId: previous.sourceId,
      sourceName: previous.sourceName,
      authorityLevel: previous.authorityLevel,
      title: previous.title,
      sourceUrls: [...previous.sourceUrls],
      publicationDate: previous.publicationDate?.toISOString() ?? null,
      collectedAt: previous.collectedAt?.toISOString() ?? null,
      revisionDate: previous.revisionDate?.toISOString() ?? null,
      contentSha256: previous.contentSha256,
      contentMarkdown: previous.contentMarkdown,
      metadata: previous.metadata,
      createdAt: previous.createdAt.toISOString(),
      updatedAt: previous.updatedAt.toISOString(),
    },
    supersededAt: next.updatedAt,
  };
}

/** Every superseded snapshot of one artifact, newest first. */
export async function readDocumentHistory(
  artifactId: string,
): Promise<(typeof retrievalDocumentVersions.$inferSelect)[]> {
  return db
    .select()
    .from(retrievalDocumentVersions)
    .where(eq(retrievalDocumentVersions.artifactId, artifactId))
    .orderBy(desc(retrievalDocumentVersions.supersededAt));
}

const HELP = `Import clean document metadata for the registry graph

Usage:
  bun run retrieval:import:documents [options]

Options:
  --root <path>       corpus root (default tooling/cleaning-lab/output)
  --manifest <path>   manifest path (default <root>/manifest.jsonl)
  --limit <n>         import at most n documents
  --medicine <id>     import one or more MEDxxx documents
  --artifact <id>     import one artifact
  --dry-run           read and validate without writing
  --help              Show this text`;

export function parseImportDocumentsArgs(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
): ImportDocumentsOptions | { readonly help: true } {
  let root = env.RETRIEVAL_CORPUS_ROOT?.trim() || "tooling/cleaning-lab/output";
  let manifest: string | null = null;
  let limit: number | null = null;
  let artifactId: string | null = null;
  let dryRun = false;
  const medicineIds: string[] = [];

  const cursor = cliCursor(argv);
  while (!cursor.done) {
    const argument = cursor.flag;
    if (argument === "--help") return { help: true };
    if (argument === "--dry-run") {
      dryRun = true;
      cursor.advance();
      continue;
    }
    if (!argument.startsWith("--")) throw new Error(`Unexpected argument: ${argument}`);
    const value = cursor.value();
    switch (argument) {
      case "--root":
        root = required(value, argument);
        break;
      case "--manifest":
        manifest = required(value, argument);
        break;
      case "--limit":
        limit = positiveInteger(value, argument);
        break;
      case "--medicine": {
        for (const entry of value.split(",")) {
          const id = entry.trim();
          if (!/^MED\d{3}$/u.test(id)) throw new Error(`Invalid medicine id: ${id}`);
          medicineIds.push(id);
        }
        break;
      }
      case "--artifact":
        artifactId = required(value, argument);
        break;
      default:
        throw new Error(`Unknown option: ${argument}`);
    }
    cursor.advance();
  }

  const resolvedRoot = resolve(root);
  return {
    root: resolvedRoot,
    manifest: resolve(manifest ?? join(resolvedRoot, "manifest.jsonl")),
    limit,
    medicineIds: [...new Set(medicineIds)],
    artifactId,
    dryRun,
  };
}

export function selectDocumentRows(
  rows: readonly ManifestRow[],
  options: Pick<ImportDocumentsOptions, "limit" | "medicineIds" | "artifactId">,
): ManifestRow[] {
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

export function documentRecordFromManifest(
  row: ManifestRow,
  markdown: string,
  now: Date = new Date(),
): DocumentRecord {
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
  const contentMarkdown = stripFrontMatter(markdown);
  return {
    artifactId,
    documentId: stringValue(row.document_id) ?? artifactId,
    partId: stringValue(row.part_id),
    sourceId,
    sourceName: stringValue(row.source_name) ?? sourceId,
    authorityLevel,
    authorityTier: stringValue(row.authority_tier),
    jurisdiction: stringValue(row.jurisdiction),
    documentType: stringValue(row.document_type) ?? "document",
    language: stringValue(row.language) ?? "unknown",
    medicineIds: stringArray(row.medicine_ids),
    medicineNames: stringArray(row.medicine_names),
    inn: stringValue(row.inn),
    brandName: stringValue(row.brand_name),
    strengthForm: stringValue(row.strength_form),
    title,
    sourceUrls: stringArray(row.source_urls),
    publicationDate: dateValue(row.publication_date),
    collectedAt: dateValue(row.collected_at),
    revisionDate: dateValue(row.revision_date),
    contentSha256: stringValue(row.content_sha256) ?? sha256(contentMarkdown),
    contentMarkdown,
    metadata: { ...row },
    updatedAt: now,
  };
}

export async function importDocuments(
  options: ImportDocumentsOptions,
  dependencies: {
    readonly readFile?: (path: string) => Promise<string>;
    readonly write?: (records: readonly DocumentRecord[]) => Promise<void>;
  } = {},
): Promise<{ readonly selected: number; readonly written: number }> {
  const read = dependencies.readFile ?? ((path: string) => readFile(path, "utf8"));
  const write = dependencies.write ?? writeDocuments;
  const rows = await readManifest(options.manifest, read);
  const selected = selectDocumentRows(rows, options);
  const records: DocumentRecord[] = [];
  for (const row of selected) {
    const outputPath = stringValue(row.output_path)!;
    const filePath = resolveCorpusPath(options.root, outputPath);
    records.push(documentRecordFromManifest(row, await read(filePath)));
  }
  if (!options.dryRun) await write(records);
  return { selected: records.length, written: options.dryRun ? 0 : records.length };
}

async function main(): Promise<void> {
  const parsed = parseImportDocumentsArgs(process.argv.slice(2));
  if ("help" in parsed) {
    process.stdout.write(`${HELP}\n`);
    return;
  }
  const result = await importDocuments(parsed);
  process.stdout.write(
    `${JSON.stringify({ ...result, dryRun: parsed.dryRun, manifest: parsed.manifest }, null, 2)}\n`,
  );
}

async function readManifest(
  path: string,
  read: (path: string) => Promise<string>,
): Promise<ManifestRow[]> {
  const text = await read(path);
  const rows: ManifestRow[] = [];
  for (const [index, line] of text.split(/\r?\n/u).entries()) {
    if (!line.trim()) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (cause) {
      throw new Error(`Manifest line ${index + 1} is not valid JSON`, { cause });
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`Manifest line ${index + 1} is not an object`);
    }
    rows.push(parsed as ManifestRow);
  }
  return rows;
}

async function writeDocuments(records: readonly DocumentRecord[]): Promise<void> {
  for (const record of records) {
    // The archive and the live-row upsert commit together: a crash can never
    // leave the previous version archived but the live row unchanged, or the
    // reverse.
    await db.transaction(async (tx) => {
      const [previous] = await tx
        .select()
        .from(retrievalDocuments)
        .where(eq(retrievalDocuments.artifactId, record.artifactId))
        .limit(1);
      if (previous) {
        const version = documentVersionRecord(previous, record);
        if (version) {
          // The unique (artifact, hash) index dedupes the archive; a later
          // re-import updates who superseded it, so a reverted content hash
          // cannot keep a stale successor.
          await tx
            .insert(retrievalDocumentVersions)
            .values(version)
            .onConflictDoUpdate({
              target: [
                retrievalDocumentVersions.artifactId,
                retrievalDocumentVersions.contentSha256,
              ],
              set: {
                supersededBySha256: version.supersededBySha256,
                supersededAt: version.supersededAt,
              },
            });
        }
      }
      await tx
        .insert(retrievalDocuments)
        .values(record)
        .onConflictDoUpdate({
          target: retrievalDocuments.artifactId,
          set: {
            documentId: record.documentId,
            partId: record.partId,
            sourceId: record.sourceId,
            sourceName: record.sourceName,
            authorityLevel: record.authorityLevel,
            authorityTier: record.authorityTier,
            jurisdiction: record.jurisdiction,
            documentType: record.documentType,
            language: record.language,
            medicineIds: [...record.medicineIds],
            medicineNames: [...record.medicineNames],
            inn: record.inn,
            brandName: record.brandName,
            strengthForm: record.strengthForm,
            title: record.title,
            sourceUrls: [...record.sourceUrls],
            publicationDate: record.publicationDate,
            collectedAt: record.collectedAt,
            revisionDate: record.revisionDate,
            contentSha256: record.contentSha256,
            contentMarkdown: record.contentMarkdown,
            metadata: record.metadata,
            updatedAt: record.updatedAt,
          },
        });
    });
  }
}

function resolveCorpusPath(root: string, outputPath: string): string {
  const target = resolve(root, outputPath.replaceAll("\\", "/"));
  const relation = relative(root, target);
  if (relation.startsWith("..") || isAbsolute(relation)) {
    throw new Error(`Manifest path escapes the corpus root: ${outputPath}`);
  }
  return target;
}

function dateValue(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function required(value: string, flag: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new Error(`${flag} must not be empty`);
  return trimmed;
}

function positiveInteger(value: string, flag: string): number {
  if (!/^\d+$/u.test(value)) throw new Error(`${flag} must be a non-negative integer`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`${flag} must be greater than zero`);
  }
  return parsed;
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
