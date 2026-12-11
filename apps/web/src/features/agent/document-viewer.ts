import type { AgentEvidenceDocument } from "./evidence";

/**
 * The source-document rules shared by the sources list and the viewer sheet.
 *
 * Retrieval returns several passages of one document, so every document-level
 * action is grouped by the artifact prefix of the chunk id
 * (`chunkId.split("#")[0]`). The backend resolves any chunk of the document to
 * the same collected file, so one representative chunk id is enough to load or
 * download it. This module is pure: no React, no network, no DOM.
 */

/** The artifact prefix that identifies one source document across its passages. */
export function sourceArtifactId(chunkId: string): string {
  return chunkId.split("#")[0] || chunkId;
}

/** One unique source document, folded from every passage that belongs to it. */
export interface AgentSourceDocument {
  readonly artifactId: string;
  /** The first passage of the document: the id the viewer and download use. */
  readonly chunkId: string;
  readonly title: string;
  readonly sourceName: string;
  /** The true external link, only when it is an http(s) URL. */
  readonly sourceUrl: string | null;
  readonly authorityLevel: number;
  readonly authorityLabel: string;
  readonly publicationDate: string | null;
  readonly collectedAt: string | null;
  /** How many retrieved passages belong to this document. */
  readonly passageCount: number;
}

/** A source link is opened only when it is a web link; any other scheme is data. */
export function isHttpUrl(value: string | null | undefined): value is string {
  return typeof value === "string" && /^https?:\/\//i.test(value);
}

/**
 * One entry per unique document, in the order its first passage appeared.
 *
 * Later passages of the same document fill in what the first one lacked (an
 * external URL, a title) and count toward `passageCount`, but they never add a
 * second entry.
 */
export function groupSourceDocuments(
  documents: readonly AgentEvidenceDocument[],
): AgentSourceDocument[] {
  const groups = new Map<string, AgentSourceDocument>();
  for (const document of documents) {
    const artifactId = sourceArtifactId(document.chunkId);
    const existing = groups.get(artifactId);
    if (!existing) {
      groups.set(artifactId, {
        artifactId,
        chunkId: document.chunkId,
        title: document.title,
        sourceName: document.sourceName,
        sourceUrl: isHttpUrl(document.sourceUrl) ? document.sourceUrl : null,
        authorityLevel: document.authorityLevel,
        authorityLabel: document.authorityLabel,
        publicationDate: document.publicationDate,
        collectedAt: document.collectedAt,
        passageCount: 1,
      });
      continue;
    }
    groups.set(artifactId, {
      ...existing,
      title: existing.title || document.title,
      sourceName: existing.sourceName || document.sourceName,
      sourceUrl: existing.sourceUrl ?? (isHttpUrl(document.sourceUrl) ? document.sourceUrl : null),
      // The same document should report one authority; keep the strongest when
      // a projection disagrees rather than letting order decide it.
      authorityLevel: Math.min(existing.authorityLevel, document.authorityLevel),
      authorityLabel:
        document.authorityLevel < existing.authorityLevel
          ? document.authorityLabel
          : existing.authorityLabel,
      publicationDate: existing.publicationDate ?? document.publicationDate,
      collectedAt: existing.collectedAt ?? document.collectedAt,
      passageCount: existing.passageCount + 1,
    });
  }
  return [...groups.values()];
}

/**
 * The document-level actions for the sources list, keyed by the first passage
 * of each document. A row without an entry carries no actions, so one document
 * never shows the same action twice.
 */
export function sourceDocumentActions(
  documents: readonly AgentEvidenceDocument[],
): ReadonlyMap<string, AgentSourceDocument> {
  return new Map(groupSourceDocuments(documents).map((group) => [group.chunkId, group]));
}

/**
 * Every passage's document group, keyed by the passage's own chunk id.
 *
 * The grouped actions (external link, download) stay attached to the first
 * passage, but a passage-level action - open the document at this passage -
 * must be reachable from every row of the document, not only the first one.
 */
export function sourceDocumentIndex(
  documents: readonly AgentEvidenceDocument[],
): ReadonlyMap<string, AgentSourceDocument> {
  const groups = groupSourceDocuments(documents);
  const byArtifact = new Map(groups.map((group) => [group.artifactId, group]));
  const byChunk = new Map<string, AgentSourceDocument>();
  for (const document of documents) {
    const group = byArtifact.get(sourceArtifactId(document.chunkId));
    if (group) byChunk.set(document.chunkId, group);
  }
  return byChunk;
}

/** The unique document a chunk belongs to, if the evidence still holds it. */
export function sourceDocumentFor(
  documents: readonly AgentEvidenceDocument[],
  chunkId: string,
): AgentSourceDocument | null {
  const artifactId = sourceArtifactId(chunkId);
  return groupSourceDocuments(documents).find((group) => group.artifactId === artifactId) ?? null;
}

/** Which form of the document the route really served. */
export type SourceServedAs = "original" | "extracted";

/**
 * The authenticated route that serves a passage's document.
 *
 * Only the chunk id is sent: the server resolves the artifact, the document
 * and the stored object from it, so no path or URL crosses the wire. `variant`
 * asks for one form explicitly; without it the route serves the original when
 * it can read it and the extracted Markdown otherwise.
 */
export function sourceDocumentUrl(
  chunkId: string,
  download = false,
  variant?: SourceServedAs,
): string {
  const params = new URLSearchParams({ chunk: chunkId });
  if (download) params.set("download", "1");
  if (variant) params.set("variant", variant);
  return `/api/agent/documents?${params.toString()}`;
}

/** How the viewer can present a served document. */
export type SourceDocumentKind = "pdf" | "text" | "unsupported";

/** Classify the served media type: only PDF and text have an in-place view. */
export function sourceDocumentKind(contentType: string | null): SourceDocumentKind {
  const type = contentType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (type === "application/pdf") return "pdf";
  if (type.startsWith("text/")) return "text";
  return "unsupported";
}

/** The served file name from a `Content-Disposition` header. */
export function contentDispositionFileName(header: string | null): string | null {
  if (!header) return null;
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (encoded?.[1]) {
    try {
      return decodeURIComponent(encoded[1]).trim() || null;
    } catch {
      return encoded[1].trim() || null;
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain?.[1]?.trim() || null;
}

/** Extensions the corpus stores as text, so a text response is the original. */
const TEXTUAL_FILE_EXTENSIONS: ReadonlySet<string> = new Set([
  "txt",
  "text",
  "md",
  "markdown",
  "csv",
  "tsv",
  "json",
  "xml",
  "html",
  "htm",
]);

/**
 * Whether a text response is the extracted Markdown instead of the original.
 *
 * This is the legacy heuristic for a response without the authoritative
 * `X-Source-Served-As` header (an older deployment): the extracted form came
 * back as `text/markdown` under the original file's name, so a text response
 * whose name carries a non-text extension (a `.pdf`, a `.docx`) was the
 * fallback. The header wins whenever it is present; see `servedAsFromResponse`.
 */
export function looksLikeExtractedText(
  contentType: string | null,
  fileName: string | null,
): boolean {
  if (sourceDocumentKind(contentType) !== "text") return false;
  if (!fileName) return false;
  const dot = fileName.lastIndexOf(".");
  if (dot < 0 || dot === fileName.length - 1) return false;
  return !TEXTUAL_FILE_EXTENSIONS.has(fileName.slice(dot + 1).toLowerCase());
}

/**
 * The form the viewer knows it holds: the two route variants, or `unknown`
 * when the response does not say and the type/name cannot decide it.
 */
export type SourceServedForm = SourceServedAs | "unknown";

/** The served form the route states in its header, or null when it is absent. */
export function parseServedAs(header: string | null): SourceServedAs | null {
  const value = header?.trim().toLowerCase();
  return value === "original" || value === "extracted" ? value : null;
}

/**
 * What the route really served, from its explicit header.
 *
 * The header is authoritative and is always sent by this application; the
 * route also exposes it to cross-origin clients. Without it (an older
 * deployment, or a proxy that drops it) the answer is only inferred when the
 * media type makes it certain: the extracted form is always Markdown, so a
 * non-text type or a plain-text type is the original, and a Markdown body under
 * a non-text name is the fallback. A Markdown body under a textual name is
 * genuinely ambiguous - a `.md` original and the extracted text look the same -
 * so it is reported `unknown`, never labelled as the original.
 */
export function servedAsFromResponse(
  header: string | null,
  contentType: string | null,
  fileName: string | null,
): SourceServedForm {
  const stated = parseServedAs(header);
  if (stated) return stated;
  const kind = sourceDocumentKind(contentType);
  if (kind !== "text") return "original";
  if (looksLikeExtractedText(contentType, fileName)) return "extracted";
  const type = contentType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return type === "text/markdown" ? "unknown" : "original";
}

/** What the viewer renders for a served document. */
export type SourceDocumentMode = "pdf" | "text" | "download";

/** The viewer's decision for one served document: what to show and what to offer. */
export interface SourceDocumentPresentation {
  readonly mode: SourceDocumentMode;
  readonly servedAs: SourceServedForm;
  /** True when the original bytes were unavailable and the Markdown is shown. */
  readonly showOriginalUnavailable: boolean;
  /** The download the primary action offers, if any. */
  readonly primaryDownload: SourceServedAs | null;
  /** An additional, useful download (the searchable text of a binary original). */
  readonly secondaryDownload: SourceServedAs | null;
}

/**
 * Decide how a served document is presented.
 *
 * A readable original is the primary experience: a PDF renders inline, text is
 * scrolled as text, and any other type is an explicit download state. The
 * extracted Markdown is only a fallback, always flagged, and then the primary
 * action is to download that Markdown - never a file labelled as the original.
 * When the form is unknown, no download is labelled as either one: the generic
 * route download is offered and the header shows an Unknown badge.
 */
export function sourceDocumentPresentation(input: {
  readonly kind: SourceDocumentKind;
  readonly servedAs: SourceServedForm;
}): SourceDocumentPresentation {
  if (input.servedAs === "extracted") {
    return {
      mode: "text",
      servedAs: "extracted",
      showOriginalUnavailable: true,
      primaryDownload: "extracted",
      secondaryDownload: null,
    };
  }
  if (input.servedAs === "unknown") {
    return {
      mode: input.kind === "pdf" ? "pdf" : input.kind === "text" ? "text" : "download",
      servedAs: "unknown",
      showOriginalUnavailable: false,
      primaryDownload: null,
      secondaryDownload: null,
    };
  }
  return {
    mode: input.kind === "pdf" ? "pdf" : input.kind === "text" ? "text" : "download",
    servedAs: "original",
    showOriginalUnavailable: false,
    primaryDownload: "original",
    // The clean text of a binary original stays useful (search, copy) even
    // when the original is what is shown; a text original already is text.
    secondaryDownload: input.kind === "text" ? null : "extracted",
  };
}

/** A located passage inside a served document, as UTF-16 offsets. */
export interface PassageAnchor {
  readonly start: number;
  readonly end: number;
}

/** Longest quote used to locate a passage; a longer passage is cut at a word boundary. */
export const PASSAGE_ANCHOR_MAX_LENGTH = 480;

/**
 * The bounded quote that identifies a passage inside its source document.
 *
 * The retrieved content is the exact chunk text, but it can be long and it can
 * end in the wire's truncation ellipsis. The anchor keeps the start of the
 * passage, cut at a word boundary, because a prefix is enough to locate it and
 * a shorter quote survives line-ending and spacing differences better than a
 * full chunk. Pure: no DOM, no React.
 */
export function passageAnchorQuote(content: string, maxLength = PASSAGE_ANCHOR_MAX_LENGTH): string {
  const trimmed = content.trim().replace(/…$/u, "").trimEnd();
  if (trimmed.length <= maxLength) return trimmed;
  const cut = trimmed.slice(0, maxLength);
  const boundary = Math.max(cut.lastIndexOf(" "), cut.lastIndexOf("\n"), cut.lastIndexOf("\t"));
  return (boundary > 0 ? cut.slice(0, boundary) : cut).trimEnd();
}

/**
 * The passage as plain text, for measuring it inside a rendered PDF.
 *
 * Chunk content is Markdown; a PDF's own text layer carries none of its
 * markers, so searching the raw quote would miss even a verbatim passage. This
 * removes only structural markers (headings, emphasis, code fences, list
 * bullets, link targets) and keeps the words and their order. Pure.
 */
export function plainPassageText(content: string): string {
  return content
    .replace(/```[^\n]*\n?/gu, "")
    .replace(/^#{1,6}\s+/gmu, "")
    .replace(/\*\*|__|`/gu, "")
    .replace(/^\s*[-*+]\s+/gmu, "")
    .replace(/\[([^\]]+)\]\([^)\s]+\)/gu, "$1")
    .replace(/\s+/gu, " ")
    .trim();
}

/**
 * Fold every whitespace run to one space, keeping each folded character's
 * offset in the original text so a match maps back to exact UTF-16 offsets.
 */
function foldWhitespace(text: string): { readonly text: string; readonly offsets: number[] } {
  const chars: string[] = [];
  const offsets: number[] = [];
  let pendingSpace = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (/\s/u.test(char)) {
      pendingSpace = chars.length > 0;
      continue;
    }
    if (pendingSpace) {
      chars.push(" ");
      offsets.push(index);
      pendingSpace = false;
    }
    chars.push(char);
    offsets.push(index);
  }
  return { text: chars.join(""), offsets };
}

/**
 * Locate a passage in a served document.
 *
 * The document is the original file (or its extracted Markdown), so the passage
 * is normally verbatim. When it is not - line endings, collapsed spaces - the
 * whitespace-folded search still maps the match back to offsets in the original
 * text, which is what the highlight needs. Returns null when the passage is not
 * in this document (a truncated chunk, a different version, a PDF served as
 * text), never a guessed position.
 */
export function findPassageAnchor(text: string, quote: string): PassageAnchor | null {
  const needle = passageAnchorQuote(quote);
  if (!needle || !text) return null;
  const exact = text.indexOf(needle);
  if (exact >= 0) return { start: exact, end: exact + needle.length };
  const foldedText = foldWhitespace(text);
  const foldedNeedle = needle.replace(/\s+/gu, " ").trim();
  const found = foldedText.text.indexOf(foldedNeedle);
  if (found < 0) return null;
  const start = foldedText.offsets[found];
  const last = foldedText.offsets[found + foldedNeedle.length - 1];
  if (start === undefined || last === undefined) return null;
  return { start, end: last + 1 };
}

/** A document the viewer can present, already read from the authenticated route. */
export interface SourceDocumentView {
  readonly chunkId: string;
  readonly status: "ready";
  readonly kind: SourceDocumentKind;
  readonly contentType: string;
  readonly fileName: string | null;
  /** Which form the route served, or `unknown` when the response cannot say. */
  readonly servedAs: SourceServedForm;
  /** The original PDF, for the EmbedPDF viewer. */
  readonly pdf: Blob | null;
  /** The text of a text/markdown document (or of the extracted fallback). */
  readonly text: string | null;
}

/** A document request that ended without content. */
export interface SourceDocumentFailure {
  readonly chunkId: string;
  readonly status: "error";
  /** The HTTP status, or null for a network/read failure. */
  readonly httpStatus: number | null;
}

export type SourceDocumentState = SourceDocumentView | SourceDocumentFailure;
