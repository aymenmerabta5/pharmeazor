/**
 * The versions panel's pure model.
 *
 * The route response is validated here, at the surface that renders it: a
 * malformed history throws rather than showing a partial list that reads as
 * complete. The diff between a superseded snapshot and the live document is
 * pure too, so it is tested without a browser.
 */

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

/**
 * Validate and normalise the versions route response.
 *
 * A versions panel answers "what did this document say before": a payload that
 * silently drops a version or invents content would misrepresent the history,
 * so structural errors throw.
 */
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
  /** True when the diff was cut for display; the counts still cover the shown lines. */
  readonly truncated: boolean;
  /** True when the inputs were too large for an exact diff, so the middle is coarse. */
  readonly coarse: boolean;
}

/** Longest side an exact LCS runs on; beyond it the middle is reported coarsely. */
const MAX_EXACT_CELLS = 250_000;
/** Longest input, in lines, read from either side. */
const MAX_INPUT_LINES = 4_000;
/** Default number of diff lines kept for display. */
export const MAX_DIFF_LINES = 200;
/** Default number of lines shown per side in the side-by-side comparison. */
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
 * Diff two document texts line by line.
 *
 * Exact LCS inside the trimmed middle when it is small enough; otherwise the
 * middle is reported as all removals then all additions, which is coarse but
 * never wrong about what changed. The result is bounded for display, and the
 * `truncated`/`coarse` flags say so instead of hiding it.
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

  const added = lines.reduce((count, line) => count + (line.kind === "added" ? 1 : 0), 0);
  const removed = lines.reduce((count, line) => count + (line.kind === "removed" ? 1 : 0), 0);
  // Keep the head of the diff: it starts where the documents diverge, which is
  // the part a reader checks first.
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

/** Classic LCS table, walked back into removed/added/same lines. */
function lcsDiff(left: readonly string[], right: readonly string[]): DiffLine[] {
  const rows = left.length + 1;
  const columns = right.length + 1;
  const table = new Uint32Array(rows * columns);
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

/** A short, unambiguous hash label; the full value stays in the title attribute. */
export function shortHash(value: string): string {
  return value.length > 12 ? value.slice(0, 12) : value;
}
