/**
 * The source viewer's pure model, shared shape with the web surface.
 *
 * Everything here is deterministic and free of React and React Native: the
 * passage anchor, the versions response parser and the bounded line diff. The
 * native surfaces only render what these functions return, so they are tested
 * by `bun test` without a device.
 */

/** Which form of the document the route really served. */
export type SourceServedAs = "original" | "extracted";

/** How the native surface can present a served document. */
export type MobileDocumentKind = "text" | "pdf" | "unsupported";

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
 * Legacy heuristic for a response without the authoritative
 * `X-Source-Served-As` header; the header wins whenever it is present.
 */
export function looksLikeExtractedText(
  contentType: string | null,
  fileName: string | null,
): boolean {
  const type = contentType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (!type.startsWith("text/") || !fileName) return false;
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
 * What the route really served; the explicit header is authoritative.
 *
 * Without it the answer is only inferred when the media type makes it certain:
 * the extracted form is always Markdown, so a non-text type or a plain-text
 * type is the original, and Markdown under a non-text name is the fallback.
 * Markdown under a textual name is ambiguous and stays `unknown`, never
 * labelled as the original.
 */
export function servedAsFromResponse(
  header: string | null,
  contentType: string | null,
  fileName: string | null,
): SourceServedForm {
  const stated = parseServedAs(header);
  if (stated) return stated;
  const type = contentType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (!type.startsWith("text/") && type !== "application/pdf") return "original";
  if (looksLikeExtractedText(contentType, fileName)) return "extracted";
  return type === "text/markdown" ? "unknown" : "original";
}

/** What the native viewer renders for a served document. */
export type MobileDocumentMode = "text" | "pdf" | "download";

/** The viewer's decision for one served document: what to show and what to offer. */
export interface MobileDocumentPresentation {
  readonly mode: MobileDocumentMode;
  readonly servedAs: SourceServedForm;
  /** True when the original bytes were unavailable and the Markdown is shown. */
  readonly showOriginalUnavailable: boolean;
  readonly primaryDownload: SourceServedAs | null;
  readonly secondaryDownload: SourceServedAs | null;
}

/**
 * Decide how a served document is presented on the native surface.
 *
 * The native app has no in-place PDF renderer, so a PDF original is an explicit
 * download state instead of an inline view; text is shown in place. The
 * extracted Markdown is only a fallback, always flagged, and then the primary
 * action downloads that Markdown - never a file labelled as the original. When
 * the form is unknown, no download is labelled as either one.
 */
export function sourceDocumentPresentation(input: {
  readonly kind: MobileDocumentKind;
  readonly servedAs: SourceServedForm;
}): MobileDocumentPresentation {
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
      mode: input.kind === "text" ? "text" : input.kind === "pdf" ? "pdf" : "download",
      servedAs: "unknown",
      showOriginalUnavailable: false,
      primaryDownload: null,
      secondaryDownload: null,
    };
  }
  return {
    mode: input.kind === "text" ? "text" : input.kind === "pdf" ? "pdf" : "download",
    servedAs: "original",
    showOriginalUnavailable: false,
    primaryDownload: "original",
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
 * A prefix is enough to locate a passage and survives line-ending and spacing
 * differences better than a full chunk. A trailing truncation ellipsis is
 * dropped: it is wire formatting, not document text.
 */
export function passageAnchorQuote(content: string, maxLength = PASSAGE_ANCHOR_MAX_LENGTH): string {
  const trimmed = content.trim().replace(/…$/u, "").trimEnd();
  if (trimmed.length <= maxLength) return trimmed;
  const cut = trimmed.slice(0, maxLength);
  const boundary = Math.max(cut.lastIndexOf(" "), cut.lastIndexOf("\n"), cut.lastIndexOf("\t"));
  return (boundary > 0 ? cut.slice(0, boundary) : cut).trimEnd();
}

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
 * Locate a passage in a served document and map it back to exact offsets.
 *
 * Exact match first; then a whitespace-folded match, because a PDF's extracted
 * text and a chunk can differ only in line breaks. Null when the passage is not
 * in this document - never a guessed position.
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

export interface DocumentVersionEntry {
  readonly versionId: string;
  readonly artifactId: string;
  readonly documentId: string;
  readonly contentSha256: string;
  readonly supersededBySha256: string | null;
  readonly publicationDate: string | null;
  readonly collectedAt: string | null;
  readonly revisionDate: string | null;
  readonly supersededAt: string | null;
  readonly title: string;
  readonly contentMarkdown: string;
  readonly truncated: boolean;
}

export interface DocumentVersionsView {
  readonly artifactId: string;
  readonly documentId: string;
  readonly current: {
    readonly contentSha256: string;
    readonly title: string;
    readonly publicationDate: string | null;
    readonly collectedAt: string | null;
    readonly revisionDate: string | null;
    readonly updatedAt: string | null;
    readonly contentMarkdown: string;
    readonly truncated: boolean;
  };
  readonly versions: readonly DocumentVersionEntry[];
  readonly total: number;
  readonly truncated: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`The document versions response is missing ${field}.`);
  }
  return value;
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function count(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

/** Validate the versions route response; structural errors throw, like the web surface. */
export function parseDocumentVersions(payload: unknown): DocumentVersionsView {
  const envelope = asRecord(payload);
  if (!envelope) throw new Error("The document versions response is not an object.");
  if (envelope.ok !== true) {
    const code = typeof envelope.code === "string" ? `${envelope.code}: ` : "";
    const message = typeof envelope.error === "string" ? envelope.error : "unknown error";
    throw new Error(`Document versions failed (${code}${message})`);
  }
  const current = asRecord(envelope.current);
  if (!current) throw new Error("The document versions response is missing current.");
  const versions: DocumentVersionEntry[] = [];
  if (Array.isArray(envelope.versions)) {
    for (const entry of envelope.versions) {
      const version = asRecord(entry);
      if (!version) continue;
      versions.push({
        versionId: requiredString(version.versionId, "versions.versionId"),
        artifactId: requiredString(version.artifactId, "versions.artifactId"),
        documentId: requiredString(version.documentId, "versions.documentId"),
        contentSha256: requiredString(version.contentSha256, "versions.contentSha256"),
        supersededBySha256: optionalString(version.supersededBySha256),
        publicationDate: optionalString(version.publicationDate),
        collectedAt: optionalString(version.collectedAt),
        revisionDate: optionalString(version.revisionDate),
        supersededAt: optionalString(version.supersededAt),
        title: optionalString(version.title) ?? "",
        contentMarkdown: requiredString(version.contentMarkdown, "versions.contentMarkdown"),
        truncated: version.truncated === true,
      });
    }
  }
  return {
    artifactId: requiredString(envelope.artifactId, "artifactId"),
    documentId: requiredString(envelope.documentId, "documentId"),
    current: {
      contentSha256: requiredString(current.contentSha256, "current.contentSha256"),
      title: optionalString(current.title) ?? "",
      publicationDate: optionalString(current.publicationDate),
      collectedAt: optionalString(current.collectedAt),
      revisionDate: optionalString(current.revisionDate),
      updatedAt: optionalString(current.updatedAt),
      contentMarkdown: requiredString(current.contentMarkdown, "current.contentMarkdown"),
      truncated: current.truncated === true,
    },
    versions,
    total: count(envelope.total, versions.length),
    truncated: envelope.truncated === true,
  };
}

export type DiffLineKind = "same" | "added" | "removed";

export interface DiffLine {
  readonly kind: DiffLineKind;
  readonly text: string;
}

export interface DocumentDiff {
  readonly lines: readonly DiffLine[];
  readonly added: number;
  readonly removed: number;
  readonly truncated: boolean;
  readonly coarse: boolean;
}

const MAX_EXACT_CELLS = 250_000;
const MAX_INPUT_LINES = 4_000;
export const MAX_DIFF_LINES = 200;
export const MAX_COMPARE_LINES = 120;

function splitLines(text: string): string[] {
  return text.replace(/\r\n?/gu, "\n").split("\n");
}

function commonPrefix(left: readonly string[], right: readonly string[]): number {
  const limit = Math.min(left.length, right.length);
  let index = 0;
  while (index < limit && left[index] === right[index]) index += 1;
  return index;
}

function commonSuffix(left: readonly string[], right: readonly string[], prefix: number): number {
  const limit = Math.min(left.length, right.length) - prefix;
  let count = 0;
  while (count < limit && left[left.length - 1 - count] === right[right.length - 1 - count]) {
    count += 1;
  }
  return count;
}

/**
 * Diff two document texts line by line, bounded for display.
 *
 * Exact LCS inside the trimmed middle when small enough; otherwise the middle
 * is all removals then all additions, flagged `coarse`. `truncated` says the
 * display cut lines, never that the counts are incomplete for what is shown.
 */
export function diffDocumentLines(
  before: string,
  after: string,
  options: { readonly maxLines?: number } = {},
): DocumentDiff {
  const maxLines = options.maxLines ?? MAX_DIFF_LINES;
  const left = splitLines(before).slice(0, MAX_INPUT_LINES);
  const right = splitLines(after).slice(0, MAX_INPUT_LINES);
  const prefix = commonPrefix(left, right);
  const suffix = commonSuffix(left, right, prefix);
  const leftMiddle = left.slice(prefix, left.length - suffix);
  const rightMiddle = right.slice(prefix, right.length - suffix);

  const lines: DiffLine[] = [];
  for (const text of left.slice(0, prefix)) lines.push({ kind: "same", text });
  let coarse = false;
  if (leftMiddle.length * rightMiddle.length > MAX_EXACT_CELLS) {
    coarse = true;
    for (const text of leftMiddle) lines.push({ kind: "removed", text });
    for (const text of rightMiddle) lines.push({ kind: "added", text });
  } else {
    lines.push(...lcsDiff(leftMiddle, rightMiddle));
  }
  for (const text of left.slice(left.length - suffix)) lines.push({ kind: "same", text });

  const added = lines.reduce((total, line) => total + (line.kind === "added" ? 1 : 0), 0);
  const removed = lines.reduce((total, line) => total + (line.kind === "removed" ? 1 : 0), 0);
  const bounded = lines.slice(0, maxLines);
  return { lines: bounded, added, removed, truncated: lines.length > bounded.length, coarse };
}

export interface DocumentComparison {
  /** The first bounded lines of the left snapshot, normalised to `\n`. */
  readonly leftLines: readonly string[];
  /** The first bounded lines of the right snapshot, normalised to `\n`. */
  readonly rightLines: readonly string[];
  readonly added: number;
  readonly removed: number;
  /** True when either side was cut for display, or the line diff was. */
  readonly truncated: boolean;
  readonly coarse: boolean;
}

/**
 * Prepare two archived snapshots for a side-by-side read.
 *
 * The columns are the raw archived Markdown, not a rendered or summarised
 * version: an as-of reconstruction does not exist for these documents, so the
 * panel shows exactly what each snapshot stored. The counts still come from the
 * line diff, which is the measured answer to "what changed".
 */
export function compareDocumentSides(
  left: string,
  right: string,
  options: { readonly maxLines?: number } = {},
): DocumentComparison {
  const maxLines = options.maxLines ?? MAX_COMPARE_LINES;
  const diff = diffDocumentLines(left, right);
  const leftAll = splitLines(left);
  const rightAll = splitLines(right);
  return {
    leftLines: leftAll.slice(0, maxLines),
    rightLines: rightAll.slice(0, maxLines),
    added: diff.added,
    removed: diff.removed,
    truncated: diff.truncated || leftAll.length > maxLines || rightAll.length > maxLines,
    coarse: diff.coarse,
  };
}

function lcsDiff(left: readonly string[], right: readonly string[]): DiffLine[] {
  const columns = right.length + 1;
  const table = new Uint32Array((left.length + 1) * columns);
  for (let row = left.length - 1; row >= 0; row -= 1) {
    for (let column = right.length - 1; column >= 0; column -= 1) {
      table[row * columns + column] =
        left[row] === right[column]
          ? table[(row + 1) * columns + column + 1]! + 1
          : Math.max(table[(row + 1) * columns + column]!, table[row * columns + column + 1]!);
    }
  }
  const lines: DiffLine[] = [];
  let row = 0;
  let column = 0;
  while (row < left.length && column < right.length) {
    if (left[row] === right[column]) {
      lines.push({ kind: "same", text: left[row]! });
      row += 1;
      column += 1;
    } else if (table[(row + 1) * columns + column]! >= table[row * columns + column + 1]!) {
      lines.push({ kind: "removed", text: left[row]! });
      row += 1;
    } else {
      lines.push({ kind: "added", text: right[column]! });
      column += 1;
    }
  }
  while (row < left.length) {
    lines.push({ kind: "removed", text: left[row]! });
    row += 1;
  }
  while (column < right.length) {
    lines.push({ kind: "added", text: right[column]! });
    column += 1;
  }
  return lines;
}

/**
 * A short, unambiguous hash label for display.
 *
 * The short value is all a reader can compare by eye; every render site also
 * sets the full hash as its accessibility label, so assistive technology never
 * receives the elided value.
 */
export function shortHash(value: string): string {
  return value.length > 12 ? value.slice(0, 12) : value;
}
