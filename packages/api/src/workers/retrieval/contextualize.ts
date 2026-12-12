/**
 * Contextualization workbench for the retrieval corpus.
 *
 * The ingest step prepends a short note that situates each chunk inside its
 * source document before the text is embedded and indexed (Anthropic's
 * Contextual Retrieval). That note has to be written by a language model: a
 * template cannot say what a specific chunk is about, and a generic document
 * summary adds almost nothing.
 *
 * This worker does not call a model. It prepares the exact work a model needs
 * (the document plus the chunks that still lack a note), and it validates and
 * merges the notes the model returns. That keeps the model outside the build
 * and makes the pass resumable: notes are keyed by the chunk text, so a rerun
 * only asks for the chunks that changed.
 *
 *   bun run retrieval:contextualize -- status
 *   bun run retrieval:contextualize -- queue --source BDPM_FR
 *   bun run retrieval:contextualize -- digest --artifact MED001__SRC_BDPM_FR__DOC001__notice
 *   bun run retrieval:contextualize -- prepare --medicine MED001
 *   bun run retrieval:contextualize -- apply notes/MED001.jsonl
 *   bun run retrieval:contextualize -- export --require-context
 *
 * Note rows are JSONL. New rows carry provenance end-to-end
 * (`model`, `prompt_version`, `prompt_sha256`); the shipped legacy corpus
 * has none and is tolerated (and counted) at ingest instead:
 *   {"context_key":"…","chunk_id":"…","note":"…","model":"…",
 *    "prompt_version":"context-summary-v1","prompt_sha256":"…"}
 *
 * `export` writes the exact strings the embedding model will receive, so the
 * corpus can be embedded by any BGE-M3 server without re-deriving them.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  chunkMarkdownDocument,
  stripFrontMatter,
  type ChunkDraft,
  type ChunkSourceDocument,
} from "@repo/modules/retrieval";
import { sha256 } from "@repo/modules/retrieval/hash";
import { cliCursor } from "./cli";
import { stringValue, stringArray, positiveInteger, nonNegativeInteger } from "./json";

const DEFAULT_ROOT = "tooling/cleaning-lab/output";
const DEFAULT_NOTES = "tooling/cleaning-lab/output/context/notes.jsonl";
const DEFAULT_PACKETS = "tooling/cleaning-lab/output/context/packets";
const DEFAULT_EMBED_INPUT = "tooling/cleaning-lab/output/context/embed-input.jsonl";
/**
 * Note profiles, named honestly. `context-summary-v1` is the shipped
 * summary profile measured better than the short-note profile: longer
 * summary-style paragraphs (observed up to ~3,000 characters in the shipped
 * corpus), so the strict Anthropic-style 50–100-token / 360-character
 * budget of `context-note-v2.1` does NOT apply to it. The v2 profile is
 * still accepted (legacy rows in notes-v2) and keeps its strict limits.
 */
export const CONTEXT_SUMMARY_V1_PROFILE = "context-summary-v1" as const;
export const CONTEXT_NOTE_V2_PROFILE = "context-note-v2.1" as const;
/** Profile new packets are written under. */
const NOTE_PROMPT_VERSION = CONTEXT_SUMMARY_V1_PROFILE;
const MIN_NOTE_CHARS = 100;
const WARN_NOTE_CHARS = 160;
/** Hard ceiling for the v2 short-note profile only. */
const MAX_NOTE_CHARS = 360;
/** v1 summaries: floor only, plus a sanity ceiling far above observed lengths. */
const V1_MIN_NOTE_CHARS = 80;
const V1_MAX_NOTE_CHARS = 4096;

/**
 * A note is indexed next to the chunk, so it must read as plain prose. These
 * phrases make the note depend on context the retriever does not have, and the
 * numbers rule stops the model from smuggling a dose or a section number that
 * the document never states.
 */
const BANNED_NOTE_PHRASES = [
  "this chunk",
  "the chunk",
  "this passage",
  "the passage",
  "this text",
  "the text",
  "this document",
  "the document",
  "ce fragment",
  "ce passage",
  "ce texte",
  "ce document",
  "cet extrait",
  "هذا المقطع",
  "هذه القطعة",
  "هذا النص",
  "هذه الوثيقة",
  "هذا المستند",
] as const;
const NOTE_MARKDOWN = /[\n\r#*|]|(?:^|\s)[-•]\s/;
const NUMBER_TOKEN = /\d+(?:[.,]\d+)*/g;
const ARABIC_SCRIPT = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const LATIN_SCRIPT = /[A-Za-zÀ-ÖØ-öø-ÿ]/;

/**
 * The exact prompt a model receives. It is stored with every note packet so a
 * note can be reproduced without guessing which instructions produced it.
 */
const NOTE_PROMPT = `You are the contextualization model for a clinical retrieval corpus. Write one short factual note per chunk that situates the chunk inside its whole source document. The note is prepended to the chunk before embedding and before the BM25 index, so it must improve retrieval without adding facts.

Read the whole document first. Then read the chunk. For each chunk, write a note in the document language (fr, en, or ar). The note must:
1. Name the medicine or product, the document type (RCP/SmPC, notice, label), and the section number and title the chunk belongs to.
2. Say in one sentence what this chunk covers, using only facts visible in the whole document.
3. Be a standalone phrase a reader can understand without the chunk.
4. Write a summary-style note (the ${NOTE_PROMPT_VERSION} profile): one short paragraph situating the chunk. Longer than Anthropic's 50-100-token note is expected for this profile; never exceed ${V1_MAX_NOTE_CHARS} characters and do not pad.
5. Use plain text: one or two sentences, no line breaks, no Markdown, no headings, no bullet points, no surrounding quotation marks.

Do not add a number, dose, strength, indication, warning, contraindication, drug name, or company that is not in the whole document. Do not copy the chunk's first sentence or list its table rows. Do not write "this chunk", "the document", "the passage", or "the text". Do not translate the note. Do not use any previous note as a source. If a chunk is only a heading, a source line, or a table fragment, name the section and what the fragment is part of; do not invent content.

Return one JSON object per chunk with exactly these keys: {"context_key":"...","chunk_id":"...","note":"..."}.`;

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
  readonly key_sections_present?: unknown;
  readonly key_sections_missing?: unknown;
  readonly section_count?: unknown;
  readonly sections?: unknown;
}

type Command = "status" | "queue" | "digest" | "prepare" | "apply" | "export" | "help";

interface Options {
  readonly command: Command;
  readonly root: string;
  readonly manifest: string;
  readonly notes: string;
  readonly packets: string;
  readonly embedInput: string;
  readonly medicineIds: readonly string[];
  readonly sourceIds: readonly string[];
  readonly artifacts: readonly string[];
  readonly limit: number | null;
  readonly targetTokens: number;
  readonly maxTokens: number;
  readonly overlapTokens: number;
  readonly notesFile: string | null;
  readonly bodyChars: number;
  readonly pendingOnly: boolean;
  readonly allowUnknown: boolean;
  readonly requireContext: boolean;
}

interface LoadedDocument {
  readonly row: ManifestRow;
  readonly source: ChunkSourceDocument;
  readonly markdown: string;
  readonly chunks: ChunkDraft[];
}

interface NoteRow {
  readonly context_key: string;
  readonly note: string;
  readonly chunk_id?: string;
  readonly artifact_id?: string;
  readonly model?: string;
  readonly prompt_version?: string;
  readonly prompt_sha256?: string;
  readonly language?: string;
  readonly created_at?: string;
}

export interface ContextNoteValidationInput {
  readonly note: string;
  readonly documentMarkdown: string;
  readonly chunkContent?: string | null;
  readonly language?: string | null;
  readonly rowLanguage?: string | null;
  readonly model?: string | null;
  readonly promptVersion?: string | null;
  readonly promptSha256?: string | null;
}

export interface ContextNoteValidation {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

/**
 * Validate one model-written note before it can enter the note store.
 *
 * The note is embedded and indexed, so a note that invents a number, names a
 * different medicine, or repeats a previous note is a retrieval defect that no
 * later stage can detect. Provenance is part of validity on this path: a
 * note without a model and a prompt version cannot be audited or
 * reproduced. (Legacy shipped notes with no provenance at all never reach
 * this validator — ingest tolerates and counts them; see ingest.ts.)
 * Length limits are per profile: v1 summaries are long by design, the
 * legacy v2.1 short notes keep the 360-character ceiling.
 */
export function validateContextNote(input: ContextNoteValidationInput): ContextNoteValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const note = collapse(input.note);

  const isV1Summary = input.promptVersion === CONTEXT_SUMMARY_V1_PROFILE;
  if (!input.model?.trim()) errors.push("note has no model provenance");
  if (!input.promptVersion) errors.push("note has no prompt_version");
  else if (!isV1Summary && input.promptVersion !== CONTEXT_NOTE_V2_PROFILE) {
    errors.push(
      `note prompt_version ${input.promptVersion} is not ${CONTEXT_SUMMARY_V1_PROFILE} or ${CONTEXT_NOTE_V2_PROFILE}`,
    );
  }
  if (!input.promptSha256 || !/^[a-f0-9]{64}$/.test(input.promptSha256)) {
    errors.push("note has no valid prompt_sha256");
  }
  if (input.language && input.rowLanguage && input.language !== input.rowLanguage) {
    errors.push(`note language ${input.rowLanguage} is not ${input.language}`);
  }

  if (isV1Summary) {
    if (note.length < V1_MIN_NOTE_CHARS) {
      errors.push(`note is ${note.length} characters, minimum ${V1_MIN_NOTE_CHARS}`);
    } else if (note.length < WARN_NOTE_CHARS) {
      warnings.push(`note is short (${note.length} characters)`);
    }
    if (note.length > V1_MAX_NOTE_CHARS) {
      errors.push(`note is ${note.length} characters, maximum ${V1_MAX_NOTE_CHARS}`);
    }
  } else {
    if (note.length < MIN_NOTE_CHARS) {
      errors.push(`note is ${note.length} characters, minimum ${MIN_NOTE_CHARS}`);
    } else if (note.length < WARN_NOTE_CHARS) {
      warnings.push(`note is short (${note.length} characters)`);
    }
    if (note.length > MAX_NOTE_CHARS) {
      errors.push(`note is ${note.length} characters, maximum ${MAX_NOTE_CHARS}`);
    }
  }
  if (NOTE_MARKDOWN.test(input.note)) {
    errors.push("note contains a newline or Markdown");
  }

  const lowered = note.toLowerCase();
  for (const phrase of BANNED_NOTE_PHRASES) {
    if (lowered.includes(phrase)) errors.push(`note contains banned phrase "${phrase}"`);
  }

  const normalizedNote = collapse(note.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " "));
  const opening = collapse(
    (input.chunkContent ?? "").toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " "),
  )
    .split(" ")
    .slice(0, 12)
    .join(" ");
  if (opening.length >= 20 && normalizedNote.includes(opening)) {
    errors.push("note copies the chunk opening");
  }

  const expectedScript = input.language === "ar" ? "ar" : "latin";
  if (input.language && scriptOf(note) !== expectedScript) {
    errors.push(`note script ${scriptOf(note)} is not ${expectedScript}`);
  }

  const documentNumbers = new Set(
    (input.documentMarkdown.match(NUMBER_TOKEN) ?? []).map(normalizeNumber),
  );
  for (const number of note.match(NUMBER_TOKEN) ?? []) {
    if (!documentNumbers.has(normalizeNumber(number))) {
      errors.push(`number "${number}" is absent from the document`);
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

function scriptOf(value: string): "ar" | "latin" | "other" {
  const arabic = value.match(ARABIC_SCRIPT)?.length ?? 0;
  const latin = value.match(LATIN_SCRIPT)?.length ?? 0;
  if (arabic > 0 && arabic >= latin) return "ar";
  if (latin > 0) return "latin";
  return "other";
}

function normalizeNumber(value: string): string {
  return value.replace(",", ".");
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  if (options.command === "help") {
    console.log(helpText());
    return;
  }
  const notes = await readNotes(options.notes);
  const documents = await loadDocuments(options, notes);
  const allChunks = documents.flatMap((document) => document.chunks);
  const pending = allChunks.filter((chunk) => !notes.has(chunk.contextKey));
  const chunkIndex = new Map<string, { chunk: ChunkDraft; document: LoadedDocument }>();
  for (const document of documents) {
    for (const chunk of document.chunks) {
      chunkIndex.set(chunk.contextKey, { chunk, document });
    }
  }

  if (options.command === "status") {
    console.log(
      JSON.stringify(
        {
          ok: true,
          documents: documents.length,
          chunks: allChunks.length,
          contextualized: allChunks.length - pending.length,
          pending: pending.length,
          notesPath: options.notes,
          bySource: summarizeBySource(documents, notes),
          byMedicine: summarizeByMedicine(documents, notes),
          nextArtifacts: [...new Set(pending.map((chunk) => chunk.artifactId))].slice(0, 20),
        },
        null,
        2,
      ),
    );
    return;
  }

  if (options.command === "queue") {
    const queue = documents
      .map((document) => ({
        artifactId: document.source.artifactId,
        source: document.source.sourceId,
        medicineIds: document.source.medicineIds,
        title: document.source.title,
        chunks: document.chunks.length,
        pending: document.chunks.filter((chunk) => !notes.has(chunk.contextKey)).length,
      }))
      .filter((entry) => entry.pending > 0)
      .sort(
        (left, right) =>
          left.pending - right.pending || left.artifactId.localeCompare(right.artifactId),
      );
    const selected = options.limit === null ? queue : queue.slice(0, options.limit);
    console.log(
      JSON.stringify(
        {
          ok: true,
          documentsWithPending: queue.length,
          pendingChunks: queue.reduce((total, entry) => total + entry.pending, 0),
          documents: selected,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (options.command === "digest") {
    if (documents.length === 0) throw new Error("digest requires --artifact or --source");
    printDigest(documents, notes, options);
    return;
  }

  if (options.command === "export") {
    if (options.requireContext && pending.length > 0) {
      throw new Error(
        `${pending.length} chunk(s) have no model-written context note; finish contextualize before exporting`,
      );
    }
    const languageByArtifact = new Map(
      documents.map((document) => [document.source.artifactId, document.source.language]),
    );
    const rows = allChunks.map((chunk) => ({
      chunk_id: chunk.chunkId,
      artifact_id: chunk.artifactId,
      context_key: chunk.contextKey,
      section_code: chunk.sectionCode,
      language: languageByArtifact.get(chunk.artifactId) ?? "unknown",
      text: chunk.contextualizedContent,
      text_sha256: sha256(chunk.contextualizedContent),
    }));
    await mkdir(dirname(options.embedInput), { recursive: true });
    await writeFile(
      options.embedInput,
      `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`,
      "utf8",
    );
    console.log(
      JSON.stringify(
        {
          ok: true,
          documents: documents.length,
          chunks: rows.length,
          contextualized: rows.length - pending.length,
          missingContext: pending.length,
          characters: rows.reduce((total, row) => total + row.text.length, 0),
          out: options.embedInput,
          note: "Each line's text is exactly what the embedding model receives: note, blank line, chunk.",
        },
        null,
        2,
      ),
    );
    return;
  }

  if (options.command === "apply") {
    const file = options.notesFile;
    if (!file) throw new Error("apply requires a notes JSONL path");
    const rows = await readNoteRows(file);
    const accepted: NoteRow[] = [];
    const unknown: NoteRow[] = [];
    const rejected: Array<{ chunkId: string; errors: readonly string[] }> = [];
    for (const row of rows) {
      const entry = chunkIndex.get(row.context_key);
      if (!entry) {
        unknown.push(row);
        continue;
      }
      const validation = validateContextNote({
        note: row.note,
        documentMarkdown: entry.document.markdown,
        chunkContent: entry.chunk.content,
        language: entry.document.source.language,
        rowLanguage: row.language ?? null,
        model: row.model ?? null,
        promptVersion: row.prompt_version ?? null,
        promptSha256: row.prompt_sha256 ?? null,
      });
      if (!validation.ok) {
        rejected.push({ chunkId: row.chunk_id ?? entry.chunk.chunkId, errors: validation.errors });
        continue;
      }
      accepted.push(row);
    }
    if (unknown.length > 0 && !options.allowUnknown) {
      throw new Error(
        `${unknown.length} note(s) reference a chunk that no longer exists; rerun prepare or pass --allow-unknown`,
      );
    }
    if (rejected.length > 0) {
      const detail = rejected
        .slice(0, 10)
        .map((entry) => `${entry.chunkId}: ${entry.errors.join("; ")}`)
        .join("\n");
      throw new Error(`${rejected.length} note(s) failed validation:\n${detail}`);
    }
    await appendNotes(options.notes, accepted);
    console.log(
      JSON.stringify(
        {
          ok: true,
          applied: accepted.length,
          skippedUnknown: unknown.length,
          rejected: rejected.length,
          acceptedPromptVersions: [CONTEXT_SUMMARY_V1_PROFILE, CONTEXT_NOTE_V2_PROFILE],
          notesPath: options.notes,
        },
        null,
        2,
      ),
    );
    return;
  }

  const pendingByArtifact = new Map<string, ChunkDraft[]>();
  for (const chunk of pending) {
    const list = pendingByArtifact.get(chunk.artifactId) ?? [];
    list.push(chunk);
    pendingByArtifact.set(chunk.artifactId, list);
  }

  await mkdir(options.packets, { recursive: true });
  const index: Array<{ artifactId: string; chunks: number; pending: number; packet: string }> = [];
  for (const document of documents) {
    const missing = pendingByArtifact.get(document.source.artifactId);
    if (!missing || missing.length === 0) continue;
    const name = `${document.source.artifactId}.json`;
    const packetPath = join(options.packets, name);
    await writeFile(
      packetPath,
      `${JSON.stringify(buildPacket(document, missing), null, 2)}\n`,
      "utf8",
    );
    index.push({
      artifactId: document.source.artifactId,
      chunks: document.chunks.length,
      pending: missing.length,
      packet: packetPath,
    });
  }
  await writeFile(
    join(options.packets, "index.json"),
    `${JSON.stringify({ documents: index.length, pending: pending.length, packets: index }, null, 2)}\n`,
    "utf8",
  );
  console.log(
    JSON.stringify(
      {
        ok: true,
        packets: index.length,
        pending: pending.length,
        packetDir: options.packets,
        noteTemplate: {
          context_key: "<from packet>",
          chunk_id: "<from packet>",
          note: "<context-summary-v1 situating summary; include model, prompt_version, prompt_sha256>",
        },
      },
      null,
      2,
    ),
  );
}

function buildPacket(document: LoadedDocument, missing: readonly ChunkDraft[]) {
  const row = document.row;
  return {
    artifact_id: document.source.artifactId,
    title: document.source.title,
    source_id: document.source.sourceId,
    source_name: document.source.sourceName,
    authority_level: document.source.authorityLevel,
    jurisdiction: document.source.jurisdiction,
    document_type: document.source.documentType,
    language: document.source.language,
    medicine_ids: document.source.medicineIds,
    medicine_names: document.source.medicineNames,
    inn: document.source.inn,
    brand_name: document.source.brandName,
    strength_form: document.source.strengthForm,
    publication_date: row.publication_date ?? null,
    collected_at: row.collected_at ?? null,
    revision_date: row.revision_date ?? null,
    key_sections_present: row.key_sections_present ?? [],
    key_sections_missing: row.key_sections_missing ?? [],
    section_count: row.section_count ?? null,
    document_outline: row.sections ?? [],
    prompt_version: NOTE_PROMPT_VERSION,
    prompt: NOTE_PROMPT,
    // v1 summary profile: no 50–100-token / 360-character budget (that is
    // the legacy v2.1 profile only). See the constants above.
    note_constraints: {
      profile: NOTE_PROMPT_VERSION,
      min_chars: V1_MIN_NOTE_CHARS,
      max_chars: V1_MAX_NOTE_CHARS,
    },
    document_markdown: stripFrontMatter(document.markdown),
    total_chunks: document.chunks.length,
    pending_chunks: missing.length,
    chunks: missing.map((chunk) => ({
      chunk_id: chunk.chunkId,
      context_key: chunk.contextKey,
      section_code: chunk.sectionCode,
      section_codes: chunk.sectionCodes,
      section_path: chunk.sectionPath,
      token_estimate: chunk.tokenEstimate,
      content: chunk.content,
    })),
  };
}

function printDigest(
  documents: readonly LoadedDocument[],
  notes: ReadonlyMap<string, string>,
  options: Options,
): void {
  for (const document of documents) {
    const chunks = options.pendingOnly
      ? document.chunks.filter((chunk) => !notes.has(chunk.contextKey))
      : document.chunks;
    if (chunks.length === 0) continue;
    const source = document.source;
    const date = stringValue(document.row.publication_date) ?? "-";
    console.log(
      `### ${source.artifactId} | ${source.title} | ${source.documentType} | ${date} | n=${chunks.length}`,
    );
    for (const chunk of chunks) {
      const heads = chunk.sectionPath
        .split(" | ")
        .filter((part) => part.trim().length > 0)
        .join(" > ");
      const body = collapse(chunk.content).slice(0, options.bodyChars);
      console.log(
        `${chunk.contextKey} ${chunk.chunkId} [${chunk.sectionCode}] ${heads} :: ${body}`,
      );
    }
  }
}

function collapse(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function summarizeBySource(
  documents: readonly LoadedDocument[],
  notes: ReadonlyMap<string, string>,
) {
  const result: Record<string, { documents: number; chunks: number; pending: number }> = {};
  for (const document of documents) {
    const entry = result[document.source.sourceId] ?? { documents: 0, chunks: 0, pending: 0 };
    entry.documents += 1;
    entry.chunks += document.chunks.length;
    entry.pending += document.chunks.filter((chunk) => !notes.has(chunk.contextKey)).length;
    result[document.source.sourceId] = entry;
  }
  return result;
}

function summarizeByMedicine(
  documents: readonly LoadedDocument[],
  notes: ReadonlyMap<string, string>,
) {
  const result: Record<string, { documents: number; chunks: number; pending: number }> = {};
  for (const document of documents) {
    for (const medicineId of document.source.medicineIds) {
      const entry = result[medicineId] ?? { documents: 0, chunks: 0, pending: 0 };
      entry.documents += 1;
      entry.chunks += document.chunks.length;
      entry.pending += document.chunks.filter((chunk) => !notes.has(chunk.contextKey)).length;
      result[medicineId] = entry;
    }
  }
  return result;
}

async function loadDocuments(
  options: Options,
  notes: ReadonlyMap<string, string>,
): Promise<LoadedDocument[]> {
  const rows = await readManifest(options.manifest);
  const selected = selectRows(rows, options);
  const documents: LoadedDocument[] = [];
  for (const row of selected) {
    const artifactId = stringValue(row.artifact_id);
    const outputPath = stringValue(row.output_path);
    const title = stringValue(row.title);
    const sourceId = stringValue(row.source_id);
    if (!artifactId || !outputPath || !title || !sourceId) continue;
    const authorityLevel = Number(row.authority_level);
    if (!Number.isInteger(authorityLevel) || authorityLevel < 1 || authorityLevel > 4) continue;
    const markdown = await readFile(resolve(options.root, outputPath), "utf8");
    const source: ChunkSourceDocument = {
      artifactId,
      documentId: stringValue(row.document_id) ?? artifactId,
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
    documents.push({
      row,
      source,
      markdown,
      chunks: chunkMarkdownDocument(source, markdown, {
        targetTokens: options.targetTokens,
        maxTokens: options.maxTokens,
        overlapTokens: options.overlapTokens,
        contextNotes: notes,
      }),
    });
  }
  return documents;
}

function selectRows(rows: readonly ManifestRow[], options: Options): ManifestRow[] {
  const seen = new Set<string>();
  const selected: ManifestRow[] = [];
  for (const row of rows) {
    if (row.artifact_type !== "document" || row.status !== "clean") continue;
    if (typeof row.output_path !== "string" || !row.output_path) continue;
    const artifactId = stringValue(row.artifact_id);
    if (!artifactId || seen.has(artifactId)) continue;
    if (options.artifacts.length > 0 && !options.artifacts.includes(artifactId)) continue;
    if (options.sourceIds.length > 0) {
      const sourceId = stringValue(row.source_id);
      if (!sourceId || !options.sourceIds.includes(sourceId)) continue;
    }
    if (options.medicineIds.length > 0) {
      const medicineIds = stringArray(row.medicine_ids);
      if (!options.medicineIds.some((id) => medicineIds.includes(id))) continue;
    }
    seen.add(artifactId);
    selected.push(row);
    if (options.command !== "queue" && options.limit !== null && selected.length >= options.limit)
      break;
  }
  return selected;
}

async function readManifest(path: string): Promise<ManifestRow[]> {
  const text = await readFile(path, "utf8");
  const rows: ManifestRow[] = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (cause) {
      throw new Error(`Manifest line ${index + 1} is not valid JSON`, { cause });
    }
    if (parsed && typeof parsed === "object") rows.push(parsed as ManifestRow);
  }
  return rows;
}

async function readNotes(path: string): Promise<Map<string, string>> {
  const notes = new Map<string, string>();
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
    const row = parsed as Partial<NoteRow>;
    if (typeof row.context_key !== "string" || typeof row.note !== "string") continue;
    const note = row.note.trim();
    if (note) notes.set(row.context_key, note);
  }
  return notes;
}

async function readNoteRows(path: string): Promise<NoteRow[]> {
  const text = await readFile(path, "utf8");
  const rows: NoteRow[] = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch (cause) {
      throw new Error(`${path} line ${index + 1} is not valid JSON`, { cause });
    }
    const row = parsed as Partial<NoteRow>;
    if (typeof row.context_key !== "string" || !/^[a-f0-9]{64}$/.test(row.context_key)) {
      throw new Error(`${path} line ${index + 1} has an invalid context_key`);
    }
    if (typeof row.note !== "string") {
      throw new Error(`${path} line ${index + 1} has no note`);
    }
    const note = row.note.trim();
    if (!note) {
      throw new Error(`${path} line ${index + 1} has an empty note`);
    }
    rows.push({ ...row, context_key: row.context_key, note } as NoteRow);
  }
  return rows;
}

async function appendNotes(path: string, rows: readonly NoteRow[]): Promise<void> {
  if (rows.length === 0) return;
  await mkdir(dirname(path), { recursive: true });
  const payload = rows.map((row) => JSON.stringify(row)).join("\n");
  await writeFile(path, `${payload}\n`, { encoding: "utf8", flag: "a" });
}

function parseOptions(argv: readonly string[]): Options {
  const command = (argv[0] ?? "status") as Options["command"];
  if (!["status", "queue", "digest", "prepare", "apply", "export", "help"].includes(command)) {
    throw new Error(`Unknown command: ${command}`);
  }
  let root = process.env.RETRIEVAL_CORPUS_ROOT?.trim() || DEFAULT_ROOT;
  let manifest: string | null = null;
  let notes = process.env.RETRIEVAL_CONTEXT_NOTES?.trim() || DEFAULT_NOTES;
  let packets = process.env.RETRIEVAL_CONTEXT_PACKETS?.trim() || DEFAULT_PACKETS;
  let embedInput = process.env.RETRIEVAL_EMBED_INPUT?.trim() || DEFAULT_EMBED_INPUT;
  let targetTokens = 800;
  let maxTokens = 1_024;
  let overlapTokens = 100;
  let limit: number | null = null;
  let notesFile: string | null = null;
  let bodyChars = 90;
  let pendingOnly = false;
  let allowUnknown = false;
  let requireContext = false;
  const medicineIds: string[] = [];
  const sourceIds: string[] = [];
  const artifacts: string[] = [];

  const cursor = cliCursor(argv.slice(1));
  while (!cursor.done) {
    const argument = cursor.flag;
    switch (argument) {
      case "--root":
        root = cursor.value();
        break;
      case "--manifest":
        manifest = cursor.value();
        break;
      case "--notes":
        notes = cursor.value();
        break;
      case "--packets":
        packets = cursor.value();
        break;
      case "--out":
        embedInput = cursor.value();
        break;
      case "--medicine":
        for (const value of cursor.value().split(",")) {
          const id = value.trim();
          if (!/^MED\d{3}$/.test(id)) throw new Error(`Invalid medicine id: ${id}`);
          medicineIds.push(id);
        }
        break;
      case "--artifact":
        artifacts.push(cursor.value().trim());
        break;
      case "--source":
        sourceIds.push(cursor.value().trim());
        break;
      case "--body":
        bodyChars = positiveInteger(cursor.value(), "--body");
        break;
      case "--pending-only":
        pendingOnly = true;
        break;
      case "--limit":
        limit = positiveInteger(cursor.value(), "--limit");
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
      case "--allow-unknown":
        allowUnknown = true;
        break;
      case "--require-context":
        requireContext = true;
        break;
      default:
        if (command === "apply" && !argument.startsWith("--")) {
          notesFile = argument;
          break;
        }
        throw new Error(`Unknown option: ${argument}`);
    }
    cursor.advance();
  }

  const resolvedRoot = resolve(root);
  return {
    command,
    root: resolvedRoot,
    manifest: resolve(manifest ?? join(resolvedRoot, "manifest.jsonl")),
    notes: resolve(notes),
    packets: resolve(packets),
    embedInput: resolve(embedInput),
    medicineIds: [...new Set(medicineIds)],
    sourceIds: [...new Set(sourceIds)],
    artifacts: [...new Set(artifacts)],
    limit,
    targetTokens,
    maxTokens,
    overlapTokens,
    notesFile: notesFile ? resolve(notesFile) : null,
    bodyChars,
    pendingOnly,
    allowUnknown,
    requireContext,
  };
}

function helpText(): string {
  return [
    "bun run retrieval:contextualize -- <command> [options]",
    "",
    "  status                 coverage of model-written context notes",
    "  queue                  documents with pending chunks, fewest pending first",
    "  digest                 one compact line per chunk, for writing notes",
    "  prepare                write one work packet per document with pending chunks",
    "  apply <notes.jsonl>    validate (length, grounding, provenance) and merge notes",
    "  export                 write the exact embedding input for every chunk",
    "",
    "  --root <path>          corpus root (default tooling/cleaning-lab/output)",
    "  --manifest <path>      manifest path (default <root>/manifest.jsonl)",
    "  --notes <path>         note store (default tooling/cleaning-lab/output/context/notes.jsonl)",
    "  --packets <path>       packet directory (default <root>/context/packets)",
    "  --out <path>           export path (default <root>/context/embed-input.jsonl)",
    "  --medicine <id>        restrict to one or more MEDxxx documents",
    "  --source <id>          restrict to one source, e.g. BDPM_FR",
    "  --artifact <id>        restrict to one artifact (repeatable)",
    "  --limit <n>            at most n documents",
    "  --target-tokens <n>    soft chunk target (default 800)",
    "  --max-tokens <n>       chunk ceiling (default 1024)",
    "  --overlap-tokens <n>   overlap between parts (default 100)",
    "  --body <n>             digest body preview length (default 90)",
    "  --pending-only         digest only chunks that still need a note",
    "  --allow-unknown        apply notes whose chunk no longer exists",
    "  --require-context      export fails if any selected chunk has no note",
  ].join("\n");
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
