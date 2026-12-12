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
 * A PDF original gets the inline `pdf` mode: the surface picks a renderer per
 * platform (see `pdfInlineStrategy`) while the downloads stay exactly as they
 * were. Text is shown in place. The extracted Markdown is only a fallback,
 * always flagged, and then the primary action downloads that Markdown - never
 * a file labelled as the original. When the form is unknown, no download is
 * labelled as either one.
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

/**
 * The passage as plain text, for measuring it inside a rendered document.
 *
 * Chunk content is Markdown; a PDF's own text layer carries none of its
 * markers, so searching the raw quote would miss even a verbatim passage.
 * This removes only structural markers (headings, emphasis, code fences, list
 * bullets, link targets) and keeps the words and their order. Mirrors the web
 * viewer's `plainPassageText` so both surfaces try the same quotes.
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
 * The passage-reveal fallback sequence, longest first, plain text before the
 * raw Markdown, duplicates removed. Mirrors the web viewer's sequence so a
 * deep link tries the same quotes on every surface.
 */
export function passageRevealQuotes(passage: string): string[] {
  const plain = plainPassageText(passage);
  const seen = new Set<string>();
  const quotes: string[] = [];
  for (const length of [PASSAGE_ANCHOR_MAX_LENGTH, 200, 100]) {
    for (const text of [passageAnchorQuote(plain, length), passageAnchorQuote(passage, length)]) {
      if (!text || seen.has(text)) continue;
      seen.add(text);
      quotes.push(text);
    }
  }
  return quotes;
}

/** The two operations a surface search provides; the reveal sequence is injected. */
export interface PassageSearch {
  search(query: { readonly text: string }): Promise<unknown>;
  goToHit(index: number): unknown;
}

export interface PassageReveal {
  readonly revealed: boolean;
  /** The quote that produced the hit, or null when nothing matched. */
  readonly quote: string | null;
  /** Every quote tried, in order. */
  readonly attempts: readonly string[];
}

/**
 * Run the fallback sequence against an injected search.
 *
 * Stops at the first hit and reports what it tried, so a miss is observable
 * instead of silently leaving the reader at the start of the document.
 */
export async function revealPassageInSearch(
  search: PassageSearch | null,
  passage: string,
): Promise<PassageReveal> {
  if (!search) return { revealed: false, quote: null, attempts: [] };
  const attempts: string[] = [];
  for (const text of passageRevealQuotes(passage)) {
    attempts.push(text);
    await search.search({ text });
    if (search.goToHit(0)) return { revealed: true, quote: text, attempts };
  }
  return { revealed: false, quote: null, attempts };
}

/** How the inline PDF surface renders on one platform. */
export type PdfInlineStrategy = "webview" | "extracted-text";

/**
 * Pick the inline PDF renderer for a platform.
 *
 * iOS WKWebView and the browser render PDF themselves, so the authenticated
 * file (downloaded locally on iOS, the route URL on web) goes into a WebView.
 * The Android WebView does not render PDF at all, and this app ships no native
 * PDF module (one needs a development build and config plugins), so Android
 * shows the extracted text inline instead, with the original one tap away on
 * the download action. The choice is reported, never disguised as a PDF render.
 */
export function pdfInlineStrategy(platformOs: string): PdfInlineStrategy {
  return platformOs === "ios" || platformOs === "web" ? "webview" : "extracted-text";
}

/**
 * The saved annotation layer of one document, as the server stores it.
 *
 * The web EmbedPDF viewer keeps notes, highlights and ink as a bundle whose
 * binary resources travel base64-encoded; this is that wire envelope. The
 * native surfaces cannot render or edit the bundle (EmbedPDF editing is a web
 * surface), so mobile validates and counts the layer and can re-save it
 * unchanged, but never claims to restore marks it cannot draw.
 */
export interface SavedAnnotationBundle {
  readonly format: "embedpdf/annotations";
  readonly version: 1;
  readonly pages: readonly unknown[];
  readonly items: readonly unknown[];
  /** Binary resources, base64-encoded for JSON transport. */
  readonly resources: Readonly<Record<string, string>>;
}

const BASE64_RESOURCE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** True when a value is the annotation envelope this surface can hold. */
export function isSavedAnnotationBundle(value: unknown): value is SavedAnnotationBundle {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const bundle = value as Record<string, unknown>;
  if (bundle.format !== "embedpdf/annotations" || bundle.version !== 1) return false;
  if (!Array.isArray(bundle.pages) || !Array.isArray(bundle.items)) return false;
  if (typeof bundle.resources !== "object" || bundle.resources === null) return false;
  return Object.values(bundle.resources as Record<string, unknown>).every(
    (resource) => typeof resource === "string" && BASE64_RESOURCE.test(resource),
  );
}

/** How many marks the saved layer holds. */
export function annotationItemCount(bundle: SavedAnnotationBundle): number {
  return bundle.items.length;
}

/**
 * Read the layer out of the annotations route response, mirroring the web
 * reader: a missing layer, a stale layer (another document version) and a
 * malformed bundle are all treated as absent rather than shown half-way.
 */
export function parseAnnotationLayer(payload: unknown): SavedAnnotationBundle | null {
  if (typeof payload !== "object" || payload === null) return null;
  const layer = (payload as Record<string, unknown>).layer;
  if (typeof layer !== "object" || layer === null) return null;
  if ((layer as Record<string, unknown>).stale === true) return null;
  const bundle = (layer as Record<string, unknown>).bundle;
  return isSavedAnnotationBundle(bundle) ? bundle : null;
}

/**
 * One mobile-native annotation of a source document.
 *
 * Anchored by quote text, not PDF geometry: `quote` is the exact paragraph the
 * reader tapped, and the text surface re-locates it with
 * {@link findQuoteAnchor}, so the same item renders in the text viewer and in
 * the extracted-text PDF fallback. Persisting to the server envelope is a
 * separate concern (see {@link mergeMobileAnnotationsIntoBundle}): on the wire
 * the item is this same record, tagged by its `mobile:` id prefix so web
 * EmbedPDF items are never mistaken for — or overwritten by — mobile ones.
 */
export interface MobileAnnotation {
  readonly id: string;
  readonly chunkId: string;
  readonly kind: "highlight" | "note";
  readonly quote: string;
  readonly note?: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** Ids of annotations created by this surface; the prefix is the ownership tag. */
export const MOBILE_ANNOTATION_ID_PREFIX = "mobile:";

/** A fresh mobile annotation id from injected time/random parts (testable, pure). */
export function createMobileAnnotationId(now: number, randomPart: string): string {
  return `${MOBILE_ANNOTATION_ID_PREFIX}${now.toString(36)}-${randomPart}`;
}

/** True when an unknown id belongs to a mobile-created annotation. */
export function isMobileAnnotationId(id: unknown): id is string {
  return typeof id === "string" && id.startsWith(MOBILE_ANNOTATION_ID_PREFIX);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTimestamp(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && Number.isFinite(Date.parse(value))
    ? value
    : null;
}

/**
 * Validate one stored/loaded annotation record; null when it cannot be trusted.
 *
 * Ids must carry the mobile prefix — a record without it is a web item or
 * foreign data, never something this surface may edit or drop.
 */
export function parseMobileAnnotation(value: unknown, chunkId?: string): MobileAnnotation | null {
  if (!isRecord(value)) return null;
  const { id, chunkId: owner, kind, quote, note, createdAt, updatedAt } = value;
  if (!isMobileAnnotationId(id)) return null;
  if (typeof owner !== "string" || owner.length === 0) return null;
  if (chunkId !== undefined && owner !== chunkId) return null;
  if (kind !== "highlight" && kind !== "note") return null;
  if (typeof quote !== "string" || quote.trim().length === 0) return null;
  if (note !== undefined && typeof note !== "string") return null;
  const created = parseTimestamp(createdAt);
  const updated = parseTimestamp(updatedAt);
  if (!created || !updated) return null;
  return {
    id,
    chunkId: owner,
    kind,
    quote,
    ...(typeof note === "string" && note.length > 0 ? { note } : {}),
    createdAt: created,
    updatedAt: updated,
  };
}

/** The wire form of one mobile annotation inside the server bundle. */
export function serializeMobileAnnotation(annotation: MobileAnnotation): MobileAnnotation {
  return { ...annotation };
}

/** The mobile annotations a saved server bundle carries, in bundle order. */
export function extractMobileAnnotations(bundle: SavedAnnotationBundle | null): MobileAnnotation[] {
  if (!bundle) return [];
  const found: MobileAnnotation[] = [];
  for (const item of bundle.items) {
    const parsed = parseMobileAnnotation(item);
    if (parsed) found.push(parsed);
  }
  return found;
}

/**
 * Merge two mobile sets by id, the newer `updatedAt` winning per id.
 *
 * The union is sorted by creation time so list order is stable on every
 * surface. Neither input is mutated.
 */
export function mergeMobileAnnotationSets(
  local: readonly MobileAnnotation[],
  remote: readonly MobileAnnotation[],
): MobileAnnotation[] {
  const byId = new Map<string, MobileAnnotation>();
  for (const annotation of [...local, ...remote]) {
    const current = byId.get(annotation.id);
    if (!current || Date.parse(annotation.updatedAt) >= Date.parse(current.updatedAt)) {
      byId.set(annotation.id, annotation);
    }
  }
  return [...byId.values()].sort(
    (left, right) =>
      Date.parse(left.createdAt) - Date.parse(right.createdAt) || left.id.localeCompare(right.id),
  );
}

/** True when two mobile sets hold the same items (the sync-pending check). */
export function mobileAnnotationSetsEqual(
  left: readonly MobileAnnotation[],
  right: readonly MobileAnnotation[],
): boolean {
  if (left.length !== right.length) return false;
  const byId = new Map(left.map((annotation) => [annotation.id, annotation]));
  return right.every((annotation) => {
    const current = byId.get(annotation.id);
    return (
      current !== undefined &&
      current.chunkId === annotation.chunkId &&
      current.kind === annotation.kind &&
      current.quote === annotation.quote &&
      (current.note ?? null) === (annotation.note ?? null) &&
      current.updatedAt === annotation.updatedAt
    );
  });
}

/**
 * Fold the mobile set into the server envelope, replacing only mobile items.
 *
 * Web-created items, pages and resources are preserved byte-for-value: the
 * non-mobile items of `base` keep their order and the mobile items follow. A
 * missing layer starts from an empty envelope. The caller validates the
 * result with {@link isSavedAnnotationBundle} before persisting it.
 */
export function mergeMobileAnnotationsIntoBundle(
  base: SavedAnnotationBundle | null,
  items: readonly MobileAnnotation[],
): SavedAnnotationBundle {
  const validBase = base && isSavedAnnotationBundle(base) ? base : null;
  const webItems = validBase
    ? validBase.items.filter((item) => parseMobileAnnotation(item) === null)
    : [];
  return {
    format: "embedpdf/annotations",
    version: 1,
    pages: validBase ? validBase.pages : [],
    items: [...webItems, ...items.map(serializeMobileAnnotation)],
    resources: validBase ? validBase.resources : {},
  };
}

/** One paragraph of a served document, as exact offsets into the full text. */
export interface DocumentParagraph {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/**
 * Split a served document into paragraphs at blank lines, keeping offsets so
 * a paragraph can be read back out of (and highlighted in) the full text.
 *
 * Single line breaks stay inside a paragraph: a PDF's extracted text wraps
 * lines freely, and the blank line is the only break a reader can see as a
 * paragraph boundary. A document with no blank line is one paragraph.
 */
export function splitDocumentParagraphs(text: string): DocumentParagraph[] {
  const paragraphs: DocumentParagraph[] = [];
  let start: number | null = null;
  let end = 0;
  let index = 0;
  while (index < text.length) {
    const newline = text.indexOf("\n", index);
    const lineEnd = newline < 0 ? text.length : newline;
    const line = text.slice(index, lineEnd);
    if (line.trim().length === 0) {
      if (start !== null) paragraphs.push({ start, end, text: text.slice(start, end) });
      start = null;
    } else {
      if (start === null) start = index;
      end = lineEnd;
    }
    index = newline < 0 ? text.length : newline + 1;
  }
  if (start !== null) paragraphs.push({ start, end, text: text.slice(start, end) });
  return paragraphs;
}

/** Build a fresh mobile annotation record (the id and timestamps are injected). */
export function createMobileAnnotation(input: {
  readonly id: string;
  readonly chunkId: string;
  readonly kind: MobileAnnotation["kind"];
  readonly quote: string;
  readonly note?: string;
  readonly now: string;
}): MobileAnnotation {
  return {
    id: input.id,
    chunkId: input.chunkId,
    kind: input.kind,
    quote: input.quote,
    ...(input.note ? { note: input.note } : {}),
    createdAt: input.now,
    updatedAt: input.now,
  };
}

/** Apply an edit to a mobile annotation: new kind/note, fresh `updatedAt`. */
export function updateMobileAnnotation(
  existing: MobileAnnotation,
  input: {
    readonly kind: MobileAnnotation["kind"];
    readonly note?: string;
    readonly now: string;
  },
): MobileAnnotation {
  return {
    id: existing.id,
    chunkId: existing.chunkId,
    kind: input.kind,
    quote: existing.quote,
    ...(input.note ? { note: input.note } : {}),
    createdAt: existing.createdAt,
    updatedAt: input.now,
  };
}

/**
 * What a paragraph tap means: edit the annotation already anchored on it, or
 * (in annotate mode) start a new one on its text. Null when neither applies.
 */
export type ParagraphTapTarget =
  | { readonly mode: "edit"; readonly annotationId: string }
  | { readonly mode: "create"; readonly quote: string };

export function resolveParagraphTap(
  paragraphText: string,
  annotations: readonly MobileAnnotation[],
  annotateMode: boolean,
): ParagraphTapTarget | null {
  const quote = paragraphText.trim();
  if (!quote) return null;
  const existing = annotationForParagraph(quote, annotations);
  if (existing) return { mode: "edit", annotationId: existing.id };
  return annotateMode ? { mode: "create", quote } : null;
}

/** The annotation anchored exactly on a paragraph's text, if there is one. */
export function annotationForParagraph(
  paragraphText: string,
  annotations: readonly MobileAnnotation[],
): MobileAnnotation | null {
  const quote = paragraphText.trim();
  return annotations.find((annotation) => annotation.quote === quote) ?? null;
}

/**
 * Locate a quote in a document and map it back to exact offsets.
 *
 * Exact match first, then a whitespace-folded match (mapped through
 * {@link foldWhitespace}), unlike the passage anchor the quote is never
 * length-bounded: a paragraph highlight must cover the whole paragraph.
 * Null when absent — the surface never guesses a position.
 */
export function findQuoteAnchor(text: string, quote: string): PassageAnchor | null {
  const needle = quote.trim();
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

/** One run of document text: plain, inside the clicked passage, or annotated. */
export interface DocumentTextSegment {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly annotationId: string | null;
  readonly isPassage: boolean;
}

/**
 * Segment a document for the text surface: plain runs, the clicked passage
 * and every locatable annotation quote, contiguous over the whole text.
 *
 * Overlaps resolve deterministically — annotations before the passage mark,
 * longer spans before shorter at the same start — and an annotation whose
 * quote is not in this text is simply not drawn. (`passageAnchor` is the
 * already-located clicked passage, or null.)
 */
export function segmentDocumentText(
  text: string,
  annotations: readonly MobileAnnotation[],
  passageAnchor: PassageAnchor | null,
): DocumentTextSegment[] {
  if (!text) return [];
  interface Candidate {
    start: number;
    end: number;
    priority: number;
    annotationId: string | null;
    isPassage: boolean;
  }
  const candidates: Candidate[] = [];
  for (const annotation of annotations) {
    const anchor = findQuoteAnchor(text, annotation.quote);
    if (anchor) {
      candidates.push({
        start: anchor.start,
        end: anchor.end,
        priority: 0,
        annotationId: annotation.id,
        isPassage: false,
      });
    }
  }
  if (passageAnchor) {
    candidates.push({
      start: passageAnchor.start,
      end: passageAnchor.end,
      priority: 1,
      annotationId: null,
      isPassage: true,
    });
  }
  candidates.sort(
    (left, right) =>
      left.start - right.start ||
      left.priority - right.priority ||
      right.end - right.start - (left.end - left.start),
  );
  const accepted: Candidate[] = [];
  let coveredUntil = 0;
  for (const candidate of candidates) {
    if (candidate.start < coveredUntil) continue;
    accepted.push(candidate);
    coveredUntil = candidate.end;
  }
  const segments: DocumentTextSegment[] = [];
  let cursor = 0;
  const push = (start: number, end: number, annotationId: string | null, isPassage: boolean) => {
    if (end <= start) return;
    segments.push({ start, end, text: text.slice(start, end), annotationId, isPassage });
  };
  for (const candidate of accepted) {
    push(cursor, candidate.start, null, false);
    push(candidate.start, candidate.end, candidate.annotationId, candidate.isPassage);
    cursor = candidate.end;
  }
  push(cursor, text.length, null, false);
  return segments;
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
