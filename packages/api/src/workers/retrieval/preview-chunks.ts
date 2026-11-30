/**
 * Offline chunk preview.
 *
 * Chunks the clean corpus with the production chunker and writes the rows to a
 * JSONL file plus a stats report. It never touches PostgreSQL or an embedding
 * server, so a chunker change can be reviewed and measured before anything is
 * re-indexed.
 *
 *   bun run retrieval:chunks:preview --out E:/Temp/opencode/chunks-v2
 *   bun run retrieval:chunks:preview --medicine MED031 --out E:/Temp/opencode/med031
 *
 * The token counts are estimates from `estimateTokens`. Run the embedding lab's
 * tokenizer check on the output before treating a ceiling as measured.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import {
  chunkMarkdownDocument,
  type ChunkDraft,
  type ChunkSourceDocument,
} from "@repo/modules/retrieval";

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
  readonly content_sha256?: unknown;
}

interface PreviewOptions {
  readonly root: string;
  readonly manifest: string;
  readonly out: string;
  readonly limit: number | null;
  readonly medicineIds: readonly string[];
  readonly artifactId: string | null;
  readonly targetTokens: number;
  readonly maxTokens: number;
  readonly overlapTokens: number;
  readonly notes: string | null;
  readonly dryRun: boolean;
}

interface PreviewRow {
  readonly chunk_id: string;
  readonly chunk_uid: string;
  readonly document_uid: string;
  readonly identity_version: string;
  readonly artifact_id: string;
  readonly section_code: string;
  readonly section_heading: string;
  readonly section_path: string;
  readonly section_source: string;
  readonly section_confidence: number;
  readonly section_mixed: boolean;
  readonly ordinal: number;
  readonly language: string;
  readonly token_estimate: number;
  readonly content_hash: string;
  readonly context_key: string;
  readonly injection_risk: boolean;
  readonly content: string;
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  const notes = await readNotes(options.notes);
  const rows = await readManifest(options.manifest);
  const selected = selectRows(rows, options);
  const chunks: PreviewRow[] = [];
  const documentIds: string[] = [];

  for (const row of selected) {
    const source = sourceFor(row);
    const outputPath = stringValue(row.output_path);
    if (!outputPath) throw new Error(`Manifest row ${source.artifactId} has no output_path`);
    const markdown = await readFile(safePath(options.root, outputPath), "utf8");
    documentIds.push(source.artifactId);
    for (const chunk of chunkMarkdownDocument(source, markdown, {
      targetTokens: options.targetTokens,
      maxTokens: options.maxTokens,
      overlapTokens: options.overlapTokens,
      contextNotes: notes,
    })) {
      chunks.push(previewRow(chunk, source.language));
    }
  }

  const stats = summarize(chunks, documentIds, options, notes.size > 0);
  if (options.dryRun) {
    console.log(JSON.stringify({ ok: true, dryRun: true, ...stats, out: options.out }, null, 2));
    return;
  }

  await mkdir(options.out, { recursive: true });
  const chunksPath = join(options.out, "chunks.jsonl");
  await writeFile(
    chunksPath,
    `${chunks.map((chunk) => JSON.stringify(chunk)).join("\n")}\n`,
    "utf8",
  );
  const statsPath = join(options.out, "stats.json");
  await writeFile(
    statsPath,
    `${JSON.stringify({ ok: true, ...stats, files: { chunks: chunksPath, stats: statsPath } }, null, 2)}\n`,
    "utf8",
  );
  const samplePath = join(options.out, "sample.md");
  await writeFile(samplePath, renderSample(chunks, stats), "utf8");
  console.log(
    JSON.stringify(
      {
        ok: true,
        dryRun: false,
        documents: stats.documents,
        chunks: stats.chunks,
        files: { chunks: chunksPath, stats: statsPath, sample: samplePath },
        tokens: stats.tokens,
        sections: stats.sections,
      },
      null,
      2,
    ),
  );
}

function parseOptions(argv: readonly string[]): PreviewOptions {
  let root = process.env.RETRIEVAL_CORPUS_ROOT?.trim() || "tooling/cleaning-lab/output";
  let manifest: string | null = null;
  let out: string | null = null;
  let limit: number | null = null;
  let artifactId: string | null = null;
  let targetTokens = 800;
  let maxTokens = 1_024;
  let overlapTokens = 100;
  let notes: string | null = null;
  let dryRun = false;
  const medicineIds: string[] = [];

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    const next = () => {
      const value = argv[index + 1];
      if (!value) throw new Error(`${argument} requires a value`);
      index += 1;
      return value;
    };
    switch (argument) {
      case "--root":
        root = next();
        break;
      case "--manifest":
        manifest = next();
        break;
      case "--out":
        out = next();
        break;
      case "--limit":
        limit = number(next(), "--limit", 1);
        break;
      case "--medicine":
        for (const value of next().split(",")) {
          const id = value.trim();
          if (!/^MED\d{3}$/.test(id)) throw new Error(`Invalid medicine id: ${id}`);
          medicineIds.push(id);
        }
        break;
      case "--artifact":
        artifactId = next().trim();
        break;
      case "--target-tokens":
        targetTokens = number(next(), "--target-tokens", 100);
        break;
      case "--max-tokens":
        maxTokens = number(next(), "--max-tokens", 100);
        break;
      case "--overlap-tokens":
        overlapTokens = number(next(), "--overlap-tokens", 0);
        break;
      case "--notes":
        notes = next();
        break;
      case "--dry-run":
        dryRun = true;
        break;
      case "--help":
        console.log(
          [
            "bun run retrieval:chunks:preview --out <dir> [options]",
            "  --root <path>        corpus root (default tooling/cleaning-lab/output)",
            "  --manifest <path>    manifest path (default <root>/manifest.jsonl)",
            "  --out <dir>          output directory for chunks.jsonl and stats.json",
            "  --limit <n>          preview at most n documents",
            "  --medicine <id>      preview one or more MEDxxx documents",
            "  --artifact <id>      preview one artifact",
            "  --target-tokens <n>  soft target (default 800)",
            "  --max-tokens <n>     hard ceiling (default 1024)",
            "  --overlap-tokens <n> overlap between parts (default 100)",
            "  --notes <path>       optional context notes keyed by contextKey",
            "  --dry-run            chunk and print stats without writing files",
          ].join("\n"),
        );
        process.exit(0);
        break;
      default:
        throw new Error(`Unknown option: ${argument}`);
    }
  }

  if (!out && !dryRun) throw new Error("--out is required unless --dry-run is set");
  const resolvedRoot = resolve(root);
  return {
    root: resolvedRoot,
    manifest: resolve(manifest ?? join(resolvedRoot, "manifest.jsonl")),
    out: resolve(out ?? "tooling/cleaning-lab/output/context/chunks-preview"),
    limit,
    medicineIds: [...new Set(medicineIds)],
    artifactId,
    targetTokens,
    maxTokens,
    overlapTokens,
    notes: notes ? resolve(notes) : null,
    dryRun,
  };
}

async function readManifest(path: string): Promise<ManifestRow[]> {
  const text = await readFile(path, "utf8");
  const rows: ManifestRow[] = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line) as ManifestRow);
    } catch (cause) {
      throw new Error(`Manifest line ${index + 1} is not valid JSON`, { cause });
    }
  }
  return rows;
}

function selectRows(rows: readonly ManifestRow[], options: PreviewOptions): ManifestRow[] {
  const seen = new Set<string>();
  const selected: ManifestRow[] = [];
  for (const row of rows) {
    if (row.artifact_type !== "document" || row.status !== "clean") continue;
    const artifactId = stringValue(row.artifact_id);
    if (!artifactId || !stringValue(row.output_path) || seen.has(artifactId)) continue;
    if (options.artifactId && artifactId !== options.artifactId) continue;
    if (
      options.medicineIds.length > 0 &&
      !stringArray(row.medicine_ids).some((id) => options.medicineIds.includes(id))
    ) {
      continue;
    }
    seen.add(artifactId);
    selected.push(row);
    if (options.limit !== null && selected.length >= options.limit) break;
  }
  if (selected.length === 0) throw new Error("No clean document matched the preview filters");
  return selected;
}

function sourceFor(row: ManifestRow): ChunkSourceDocument {
  const artifactId = stringValue(row.artifact_id);
  const title = stringValue(row.title);
  const sourceId = stringValue(row.source_id);
  const authorityLevel = Number(row.authority_level);
  if (!artifactId || !title || !sourceId) {
    throw new Error(`Manifest row ${artifactId ?? "(unknown)"} lacks identity fields`);
  }
  if (!Number.isInteger(authorityLevel)) {
    throw new Error(`Manifest row ${artifactId} has an invalid authority level`);
  }
  return {
    artifactId,
    documentId: stringValue(row.document_id) ?? artifactId,
    partId: stringValue(row.part_id) ?? undefined,
    contentSha256: stringValue(row.content_sha256) ?? undefined,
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
}

function previewRow(chunk: ChunkDraft, language: string): PreviewRow {
  return {
    chunk_id: chunk.chunkId,
    chunk_uid: chunk.chunkUid,
    document_uid: chunk.documentUid,
    identity_version: chunk.identityVersion,
    artifact_id: chunk.artifactId,
    section_code: chunk.sectionCode,
    section_heading: chunk.sectionHeading,
    section_path: chunk.sectionPath,
    section_source: chunk.sectionSource,
    section_confidence: chunk.sectionConfidence,
    section_mixed: chunk.sectionMixed,
    ordinal: chunk.ordinal,
    language,
    token_estimate: chunk.tokenEstimate,
    content_hash: chunk.contentHash,
    context_key: chunk.contextKey,
    injection_risk: chunk.injectionRisk,
    content: chunk.content,
  };
}

function summarize(
  chunks: readonly PreviewRow[],
  documentIds: readonly string[],
  options: PreviewOptions,
  usedNotes: boolean,
) {
  const tokens = chunks.map((chunk) => chunk.token_estimate).sort((a, b) => a - b);
  const sections: Record<string, number> = {};
  const languages: Record<string, number> = {};
  let numberedHeadingChunks = 0;
  let multiTopLevelChunks = 0;
  let overCeiling = 0;
  let overTarget = 0;
  let belowMinimum = 0;
  for (const chunk of chunks) {
    sections[chunk.section_code] = (sections[chunk.section_code] ?? 0) + 1;
    languages[chunk.language] = (languages[chunk.language] ?? 0) + 1;
    const headings = new Set(
      chunk.content
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => /^#{1,6}\s+\d+(?:\.\d+)*\.?\s+/.test(line)),
    );
    if (headings.size > 0) numberedHeadingChunks += 1;
    if (topLevelNumbers(chunk.content).size > 1) multiTopLevelChunks += 1;
    if (chunk.token_estimate > options.maxTokens) overCeiling += 1;
    if (chunk.token_estimate > options.targetTokens) overTarget += 1;
    if (chunk.token_estimate < 40) belowMinimum += 1;
  }
  return {
    documents: documentIds.length,
    chunks: chunks.length,
    settings: {
      target_tokens: options.targetTokens,
      max_tokens: options.maxTokens,
      overlap_tokens: options.overlapTokens,
      notes: usedNotes ? options.notes : null,
    },
    tokens: {
      total: tokens.reduce((total, value) => total + value, 0),
      mean:
        tokens.length > 0
          ? round(tokens.reduce((total, value) => total + value, 0) / tokens.length)
          : 0,
      median: quantile(tokens, 0.5),
      p90: quantile(tokens, 0.9),
      p99: quantile(tokens, 0.99),
      max: tokens.at(-1) ?? 0,
      over_ceiling: overCeiling,
      over_target: overTarget,
      under_40: belowMinimum,
    },
    sections,
    languages,
    section_mixed: chunks.filter((chunk) => chunk.section_mixed).length,
    numbered_heading_chunks: numberedHeadingChunks,
    multi_top_level_section_chunks: multiTopLevelChunks,
    injection_chunks: chunks.filter((chunk) => chunk.injection_risk).length,
  };
}

function renderSample(chunks: readonly PreviewRow[], stats: ReturnType<typeof summarize>): string {
  const picked = new Map<string, PreviewRow>();
  for (const chunk of chunks) {
    if (chunk.section_code !== "other" && !picked.has(chunk.section_code)) {
      picked.set(chunk.section_code, chunk);
    }
  }
  const reporting = chunks.find(
    (chunk) =>
      chunk.section_code === "adverse_effects" &&
      /declaration|declaración|reporting|notifier/i.test(chunk.section_heading),
  );
  if (reporting) picked.set("__reporting", reporting);
  const largest = [...chunks].sort((a, b) => b.token_estimate - a.token_estimate)[0];
  if (largest) picked.set("__largest", largest);
  const split = chunks.find((chunk) => chunk.ordinal > 0);
  if (split) picked.set("__split", split);

  const lines = [
    "# Chunk preview (chunk-identity-v2)",
    "",
    `${stats.documents} documents, ${stats.chunks} chunks, target ${stats.settings.target_tokens} tokens, ceiling ${stats.settings.max_tokens}.`,
    "",
    `Token estimate: median ${stats.tokens.median}, p90 ${stats.tokens.p90}, max ${stats.tokens.max}; over ceiling ${stats.tokens.over_ceiling}; spanning two top-level sections ${stats.multi_top_level_section_chunks}.`,
    "",
    "Token values are estimates. Re-count with the BGE-M3 tokenizer before treating the ceiling as measured.",
    "",
  ];
  for (const [label, chunk] of picked) {
    lines.push(
      `## ${label}: ${chunk.chunk_id}`,
      "",
      `- section: \`${chunk.section_code}\` — ${chunk.section_heading}`,
      `- path: ${chunk.section_path}`,
      `- tokens (estimate): ${chunk.token_estimate}`,
      "",
      "```markdown",
      chunk.content,
      "```",
      "",
    );
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

async function readNotes(path: string | null): Promise<Map<string, string>> {
  const notes = new Map<string, string>();
  if (!path) return notes;
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return notes;
    throw error;
  }
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = JSON.parse(line) as { context_key?: unknown; note?: unknown };
    if (typeof row.context_key === "string" && typeof row.note === "string") {
      notes.set(row.context_key, row.note);
    }
  }
  return notes;
}

function safePath(root: string, outputPath: string): string {
  const target = resolve(root, outputPath.replaceAll("\\", "/"));
  const relation = relative(root, target);
  if (relation.startsWith("..") || isAbsolute(relation)) {
    throw new Error(`Manifest path escapes the corpus root: ${outputPath}`);
  }
  return target;
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
    : [];
}

function number(value: string, name: string, minimum: number): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < minimum) {
    throw new Error(`${name} must be an integer of at least ${minimum}`);
  }
  return parsed;
}

function quantile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * fraction));
  return sorted[index]!;
}

/** Distinct first-level section numbers; dosing ranges like `10.1 to 12.5` are not sections. */
function topLevelNumbers(content: string): Set<string> {
  const numbers = new Set<string>();
  for (const line of content.split("\n")) {
    const text = line.trim();
    if (/\d\s*(?:to|or|and|[-–])\s*\d/i.test(text)) continue;
    const match = /^#{1,6}\s+(\d+)(?:\.\d+)*\.?\s+/.exec(text);
    if (match) numbers.add(match[1]!);
  }
  return numbers;
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
