/**
 * Import the collection metadata that ties a clean document to its original file.
 *
 * The cleaning manifest keeps the clean Markdown and the source document id;
 * the raw file path, the true regulator URL and the content hash stay in the
 * collection lab's `documents.csv`. This worker copies that mapping into
 * `retrieval_source_files` so the source viewer can resolve a cited chunk to the
 * document the reader can actually open.
 *
 *   bun run retrieval:import:source-files --dry-run
 *   bun run retrieval:import:source-files
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { db, pool } from "@repo/database";
import { retrievalSourceFiles } from "@repo/database/retrieval";

export interface SourceFileRecord {
  readonly documentId: string;
  readonly medicineId: string | null;
  readonly sourceId: string;
  readonly sourceUrl: string | null;
  readonly finalUrl: string | null;
  readonly filePath: string;
  readonly contentType: string | null;
  readonly fileSize: number | null;
  readonly sha256: string | null;
  readonly collectedAt: Date | null;
  readonly updatedAt: Date;
}

/**
 * Parse RFC 4180 CSV: quoted fields, doubled quotes, CRLF or LF rows.
 *
 * The collection metadata is machine-written, so the parser stays strict
 * rather than clever: an unterminated quote is an error, not a guess.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (quoted) throw new Error("Unterminated quoted field in CSV");
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function asText(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function asInt(value: string | undefined): number | null {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : null;
}

function asDate(value: string | undefined): Date | null {
  const text = asText(value);
  if (!text) return null;
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** Map the header-keyed rows of documents.csv to importable records. */
export function sourceFileRecords(
  rows: readonly string[][],
  now: Date = new Date(),
): SourceFileRecord[] {
  const [header, ...body] = rows;
  if (!header) return [];
  const column = new Map(header.map((name, index) => [name.trim(), index]));
  const required = ["document_id", "source_id", "file_path"];
  for (const name of required) {
    if (!column.has(name)) throw new Error(`documents.csv is missing the ${name} column`);
  }
  const cell = (row: readonly string[], name: string): string | undefined => {
    const index = column.get(name);
    return index === undefined ? undefined : row[index];
  };

  const records: SourceFileRecord[] = [];
  const seen = new Set<string>();
  for (const row of body) {
    const documentId = asText(cell(row, "document_id"));
    const sourceId = asText(cell(row, "source_id"));
    const filePath = asText(cell(row, "file_path"));
    if (!documentId || !sourceId || !filePath || seen.has(documentId)) continue;
    seen.add(documentId);
    records.push({
      documentId,
      medicineId: asText(cell(row, "medicine_id")),
      sourceId,
      sourceUrl: asText(cell(row, "source_url")),
      finalUrl: asText(cell(row, "final_url")),
      filePath,
      contentType: asText(cell(row, "content_type")),
      fileSize: asInt(cell(row, "file_size")),
      sha256: asText(cell(row, "sha256")),
      collectedAt: asDate(cell(row, "collected_at")),
      updatedAt: now,
    });
  }
  return records;
}

export interface ImportSourceFilesOptions {
  readonly file: string;
  readonly limit: number | null;
  readonly dryRun: boolean;
}

export function parseImportSourceFilesArgs(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
): ImportSourceFilesOptions {
  let file =
    env.SOURCE_DOCUMENTS_CSV?.trim() || "tooling/collection-lab/data/metadata/documents.csv";
  let limit: number | null = null;
  let dryRun = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--file") file = argv[++index] ?? file;
    else if (argument === "--limit") {
      const value = Number(argv[++index]);
      if (!Number.isInteger(value) || value <= 0)
        throw new Error("--limit needs a positive integer");
      limit = value;
    } else if (argument === "--dry-run") dryRun = true;
  }
  return { file: resolve(file), limit, dryRun };
}

async function writeSourceFiles(records: readonly SourceFileRecord[]): Promise<void> {
  for (const record of records) {
    await db
      .insert(retrievalSourceFiles)
      .values(record)
      .onConflictDoUpdate({
        target: retrievalSourceFiles.documentId,
        set: {
          medicineId: record.medicineId,
          sourceId: record.sourceId,
          sourceUrl: record.sourceUrl,
          finalUrl: record.finalUrl,
          filePath: record.filePath,
          contentType: record.contentType,
          fileSize: record.fileSize,
          sha256: record.sha256,
          collectedAt: record.collectedAt,
          updatedAt: record.updatedAt,
        },
      });
  }
}

async function main(): Promise<void> {
  const options = parseImportSourceFilesArgs(process.argv.slice(2));
  const rows = parseCsv(await readFile(options.file, "utf8"));
  const all = sourceFileRecords(rows);
  const selected = options.limit === null ? all : all.slice(0, options.limit);
  if (!options.dryRun) await writeSourceFiles(selected);
  process.stdout.write(
    `${JSON.stringify(
      {
        file: options.file,
        parsed: all.length,
        selected: selected.length,
        written: options.dryRun ? 0 : selected.length,
        dryRun: options.dryRun,
      },
      null,
      2,
    )}\n`,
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
