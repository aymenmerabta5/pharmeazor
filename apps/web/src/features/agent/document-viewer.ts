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

/** The unique document a chunk belongs to, if the evidence still holds it. */
export function sourceDocumentFor(
  documents: readonly AgentEvidenceDocument[],
  chunkId: string,
): AgentSourceDocument | null {
  const artifactId = sourceArtifactId(chunkId);
  return groupSourceDocuments(documents).find((group) => group.artifactId === artifactId) ?? null;
}

/**
 * The authenticated route that serves a passage's document.
 *
 * Only the chunk id is sent: the server resolves the artifact, the document
 * and the stored object from it, so no path or URL crosses the wire.
 */
export function sourceDocumentUrl(chunkId: string, download = false): string {
  const params = new URLSearchParams({ chunk: chunkId });
  if (download) params.set("download", "1");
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
 * The route serves the original collected file when it can read it and the
 * clean Markdown otherwise. The extracted form always comes back as
 * `text/markdown` while keeping the original file's name, so a text response
 * whose name carries a non-text extension (a `.pdf`, a `.docx`) is the
 * fallback. When the route had no original name at all (`<id>.txt`) the two
 * forms cannot be told apart from the response, so no claim is made.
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

/** A document the viewer can present, already read from the authenticated route. */
export interface SourceDocumentView {
  readonly chunkId: string;
  readonly status: "ready";
  readonly kind: SourceDocumentKind;
  readonly contentType: string;
  readonly fileName: string | null;
  /** True when the route served the extracted Markdown instead of the original. */
  readonly extracted: boolean;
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
