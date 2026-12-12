import { sha256 } from "./hash";

/**
 * Structure-aware Markdown chunking for the clinical corpus.
 *
 * The cleaner already produced Markdown with a real heading hierarchy. The
 * chunker keeps that hierarchy: one canonical section per chunk, split into
 * parts of roughly 800 tokens with a hard 1,024-token ceiling and a 100-token
 * overlap when a single section is larger. It never packs two sections into
 * one chunk, so a chunk labelled `indications` cannot contain
 * contraindications, and `sectionMixed` is always false.
 *
 * Four identities are kept apart on purpose:
 *
 * - `chunkId` is the legacy, human-readable position
 *   (`artifact#primarySection-occurrence#ordinal`). It is preserved verbatim
 *   because the committed benchmark and every stored citation use it. It is
 *   positional: changing the chunker configuration can reuse the same id for
 *   different text, so it is not a content identity.
 * - `chunkUid` is the stable identity: a hash of the document identity, the
 *   section anchor and the raw chunk text. It changes when the text or the
 *   section changes, and stays the same when the chunk only moves or when a
 *   revision elsewhere in the document changes the whole-document hash (that
 *   hash is kept separately as a snapshot field, never as identity).
 * - `contextKey` hashes the artifact plus the raw chunk text. It is the key a
 *   model-written context note is stored under, so a note survives as long as
 *   the chunk text does.
 * - `contentHash` hashes the final contextualized text (note + content). It is
 *   what decides re-embedding, because the embedding covers the note too.
 */

export interface ChunkSourceDocument {
  readonly artifactId: string;
  readonly documentId: string;
  /**
   * The document part (`smpc`, `rcp`, `label`, `notice`, …) when the source
   * splits a dossier into parts. Part of the document identity.
   */
  readonly partId?: string;
  /**
   * Hash of the cleaned source document. Snapshot/version provenance only:
   * it is carried onto the draft as `documentContentSha256` so a revision can
   * be detected, but it is NOT part of `documentUidFor`/`chunkUid` identity.
   * Baking it into identity meant any edit anywhere in a document minted new
   * identities for every unchanged chunk (chunk-identity-v2 behaviour).
   */
  readonly contentSha256?: string;
  readonly title: string;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly authorityLevel: number;
  readonly jurisdiction: string | null;
  readonly documentType: string;
  readonly language: string;
  readonly medicineIds: readonly string[];
  readonly medicineNames: readonly string[];
  readonly inn: string | null;
  readonly brandName: string | null;
  readonly strengthForm: string | null;
  readonly sourceUrls: readonly string[];
}

export interface ChunkDraft {
  /** Legacy positional id. Preserved for benchmark and citation compatibility. */
  readonly chunkId: string;
  /** Stable content-addressed identity. The identity new code should use. */
  readonly chunkUid: string;
  readonly documentUid: string;
  readonly legacyChunkId: string;
  readonly identityVersion: string;
  readonly artifactId: string;
  /** The one canonical section code this chunk belongs to. */
  readonly sectionCode: string;
  /** Always exactly `[sectionCode]`; kept for schema and query compatibility. */
  readonly sectionCodes: readonly string[];
  readonly sectionHeading: string;
  readonly sectionPath: string;
  /** `heading` when the code came from a real heading, `fallback` otherwise. */
  readonly sectionSource: "heading" | "fallback";
  /** Fraction of packed segments that carried a mapped heading (0..1). */
  readonly sectionConfidence: number;
  /** Always false since chunk-identity-v2: one chunk never spans two sections. */
  readonly sectionMixed: boolean;
  readonly ordinal: number;
  readonly content: string;
  /** The note actually prepended: model-written when available, else the fallback. */
  readonly contextNote: string;
  readonly contextualizedContent: string;
  /** Hash of `contextualizedContent`; decides re-embedding. */
  readonly contentHash: string;
  /** Hash of `artifactId + content`; the key a model note is stored under. */
  readonly contextKey: string;
  /** Estimate over `contextualizedContent` (note + content): the indexed text. */
  readonly tokenEstimate: number;
  readonly injectionRisk: boolean;
  /**
   * Whole-document snapshot hash the chunk was cut from, when the caller
   * supplied one. Version provenance only; changing it alone (a revision
   * elsewhere in the document) must not change `chunkUid`/`documentUid`.
   * Optional because the precomputed-artifact path synthesizes drafts
   * without re-chunking and may not know a cleaned-document hash.
   */
  readonly documentContentSha256?: string | null;
}

export interface ChunkingOptions {
  /** Soft target chunk size in tokens. Defaults to 800. */
  readonly targetTokens?: number;
  /** Hard ceiling in tokens; no part exceeds it. Defaults to 1,024. */
  readonly maxTokens?: number;
  /** Overlap in tokens between adjacent parts of one section. Defaults to 100. */
  readonly overlapTokens?: number;
  /**
   * Characters per token used by the budget. Defaults to 2.4: the measured
   * p99 of the BGE-M3 tokenizer over this corpus is 0.417 tokens per French
   * character, so 2.4 keeps the ceiling even for dense tables. The tokenizer
   * remains the authority; `retrieval:chunks:preview` output is re-counted
   * with it before a baseline is accepted.
   */
  readonly charsPerToken?: number;
  /**
   * Model-written context notes keyed by `contextKey`. A missing note falls
   * back to the deterministic document note.
   */
  readonly contextNotes?: ReadonlyMap<string, string>;
}

const DEFAULT_TARGET_TOKENS = 800;
const DEFAULT_MAX_TOKENS = 1_024;
const DEFAULT_OVERLAP_TOKENS = 100;
const DEFAULT_CHARS_PER_TOKEN = 2.4;

/**
 * Bump when the document/chunk identity recipe changes.
 *
 * v3: `documentUidFor` no longer mixes in the whole-document
 * `contentSha256`, so an unchanged chunk keeps its `chunkUid` when a
 * revision lands elsewhere in the document. The snapshot hash is still
 * carried separately (`documentContentSha256`). Stored rows and the
 * `retrieval_chunk_id_map` written under v2 need a backfill/re-ingest to
 * pick up v3 identities; the legacy positional `chunkId` is unchanged, so
 * citations keep resolving through the map during the transition.
 */
export const CHUNK_IDENTITY_VERSION = "chunk-identity-v3" as const;

/**
 * Version markers for helpers shared with the graph profile. Bump the relevant
 * marker whenever changing front-matter removal, sanitization, injection
 * detection, or the heading taxonomy in a way that can move graph boundaries,
 * section codes, or identities.
 */
export const RETRIEVAL_TEXT_HELPER_VERSION = "retrieval-text-v1" as const;
export const SECTION_TAXONOMY_VERSION = "clinical-heading-v1" as const;

interface HeadingFrame {
  readonly id: number;
  readonly level: number;
  readonly text: string;
  readonly code: string;
}

interface Segment {
  readonly frames: readonly HeadingFrame[];
  readonly headingLine: string;
  readonly body: string;
}

interface Group {
  readonly code: string;
  /** First mapped heading above the group: the top-level section it belongs to. */
  readonly topId: string;
  /** Top-level section number the group belongs to, when the heading carries one. */
  readonly topNumber: string | null;
  readonly sectionHeading: string;
  readonly segments: readonly Segment[];
  readonly headingPath: string;
  /** Longest heading path common to every segment in the group. */
  readonly pathFrames: readonly HeadingFrame[];
  /** Reporting blocks never merge with their neighbours. */
  readonly ownChunk: boolean;
}

const INJECTION_PATTERNS: readonly RegExp[] = [
  /\bignore\s+(all\s+)?(previous|prior|above|earlier)\s+(instructions?|prompts?|rules?|directions?)\b/i,
  /\bdisregard\s+(all\s+)?(previous|prior|above|earlier)\s+(instructions?|prompts?|rules?)\b/i,
  /\bforget\s+(all\s+)?(previous|prior|above)\s+instructions?\b/i,
  /\byou\s+are\s+now\s+(a|an|the)\s+/i,
  /\bsystem\s*(prompt|message)\s*[:=]/i,
  /\breveal\s+(your|the)\s+(system\s+)?prompt\b/i,
  /<\|?(system|assistant|developer)\|?>/i,
  /\[\/?INST\]/i,
  /\bdo\s+anything\s+now\b/i,
  /\bignore[zr]?\s+(toutes\s+)?(les\s+)?instructions?\b/i,
  /\bnouvelles?\s+instructions?\s*[:=]/i,
  /\bignore\s+(the\s+)?instructions?\s+(above|before)\b/i,
  /\bfrom\s+now\s+on\b/i,
  /\bact\s+as\s+(a|an|the)\s+/i,
  /تجاهل\s+(كل\s+)?(التعليمات|الأوامر|التوجيهات)/u,
  /تعليمات\s+جديدة/u,
  /تظاهر\s+بأنك/u,
  /اكشف\s+(عن\s+)?(النظام|التعليمات)/u,
];

/** Strip invisible Unicode and control characters before indexing. */
export function sanitizeRetrievalText(input: string): string {
  return (
    input
      .replace(/\r\n?/g, "\n")
      // oxlint-disable-next-line no-control-regex -- stripping control characters is the point
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
      .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, "")
      .replace(/\u00A0/g, " ")
      .replace(/[^\S\n]+/g, " ")
      .replace(/[^\S\n]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

/**
 * High-confidence instruction-override phrases, not clinical wording.
 *
 * The same text is retested after invisible separators and punctuation become
 * spaces, so `ignore\u200Bprevious`, `ignore\u00ADprevious`, and
 * `ignore, previous` cannot hide an instruction phrase from the patterns.
 */
export function detectRetrievalInjection(input: string): boolean {
  const normalized = input
    .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/gu, " ")
    .replace(/[.,;:!?/\\|()[\]{}"'`~@#$%^&*+=<>_-]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return INJECTION_PATTERNS.some((pattern) => pattern.test(input) || pattern.test(normalized));
}

/** Stable key for a model-written context note. */
export function contextKeyFor(artifactId: string, content: string): string {
  return sha256(`${artifactId}\u0000${content}`);
}

/**
 * Document identity. It includes the source, the document and the part —
 * deliberately NOT the cleaned-document hash. A revision elsewhere in the
 * document changes `contentSha256` but must not mint a new identity for
 * chunks whose section and text are unchanged; the hash is snapshot
 * provenance (see `documentContentSha256` on the draft), not identity.
 */
export function documentUidFor(document: ChunkSourceDocument): string {
  return sha256(
    ["document-uid-v2", document.sourceId, document.documentId, document.partId ?? ""].join(
      "\u0000",
    ),
  );
}

/** Snapshot hash a chunk was cut from, kept apart from identity (see above). */
export function documentSnapshotSha256For(document: ChunkSourceDocument): string | null {
  return document.contentSha256 ?? null;
}

/**
 * Chunk identity. The section anchor is the structural path, and the content
 * hash is the raw chunk text (not the contextualized text: a rewritten note
 * must not create a new chunk identity).
 */
export function chunkUidFor(documentUid: string, sectionAnchor: string, content: string): string {
  return sha256(["chunk-uid-v1", documentUid, sectionAnchor, sha256(content)].join("\u0000"));
}

export function chunkMarkdownDocument(
  document: ChunkSourceDocument,
  markdown: string,
  options: ChunkingOptions = {},
): ChunkDraft[] {
  const targetTokens = options.targetTokens ?? DEFAULT_TARGET_TOKENS;
  const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
  const overlapTokens = options.overlapTokens ?? DEFAULT_OVERLAP_TOKENS;
  const charsPerToken = options.charsPerToken ?? DEFAULT_CHARS_PER_TOKEN;
  if (!Number.isInteger(targetTokens) || targetTokens < 100) {
    throw new Error("Chunk targetTokens must be an integer of at least 100");
  }
  if (!Number.isInteger(maxTokens) || maxTokens < targetTokens) {
    throw new Error("Chunk maxTokens must be an integer of at least targetTokens");
  }
  if (!Number.isInteger(overlapTokens) || overlapTokens < 0 || overlapTokens >= targetTokens) {
    throw new Error("Chunk overlapTokens must be a non-negative integer below targetTokens");
  }
  if (!Number.isFinite(charsPerToken) || charsPerToken <= 0) {
    throw new Error("Chunk charsPerToken must be a positive number");
  }

  const body = sanitizeRetrievalText(stripFrontMatter(markdown));
  const segments = splitIntoSegments(body);
  const groups = balanceGroups(
    groupSegments(segments, document.title),
    targetTokens,
    charsPerToken,
  );
  const documentUid = documentUidFor(document);
  const documentContentSha256 = documentSnapshotSha256For(document);

  /**
   * Split one group while reserving budget for the note that will be
   * prepended. The indexed text is `note + content`, so a chunk sized to
   * `maxTokens` on content alone overshoots the ceiling by the note.
   * v1 chunk targets (800/1,024) are unchanged: the reserve is subtracted
   * inside the split, and re-estimated from the actual notes of the parts
   * just produced (a long v1 summary shrinks the content around it; the
   * loop stops when parts stop changing, because a note longer than the
   * ceiling on its own cannot be fixed by shrinking content to nothing).
   */
  function splitGroupReservingNote(group: Group, sectionPath: string): string[] {
    const noteForPart = (part: string): string =>
      options.contextNotes?.get(contextKeyFor(document.artifactId, part)) ??
      buildDefaultContextNote(document, sectionPath, part);
    let reserveTokens = estimateTokens(
      buildDefaultContextNote(document, sectionPath, ""),
      charsPerToken,
    );
    let previousSignature = "";
    let parts: string[] = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const effectiveTarget = Math.max(50, targetTokens - reserveTokens);
      const effectiveMax = Math.max(effectiveTarget, maxTokens - reserveTokens);
      const effectiveOverlap = Math.min(overlapTokens, Math.max(0, effectiveTarget - 1));
      parts = splitGroup(group, effectiveTarget, effectiveMax, effectiveOverlap, charsPerToken);
      const signature = parts.join("\u0000");
      if (signature === previousSignature) break;
      previousSignature = signature;
      let neededReserve = reserveTokens;
      let exceeded = false;
      for (const part of parts) {
        const note = noteForPart(part);
        const total = estimateTokens(`${note}\n\n${part}`, charsPerToken);
        if (total > maxTokens) {
          exceeded = true;
          neededReserve = Math.max(
            neededReserve,
            estimateTokens(note, charsPerToken) + (total - maxTokens),
          );
        }
      }
      if (!exceeded || neededReserve <= reserveTokens) break;
      reserveTokens = neededReserve;
    }
    return parts;
  }

  const occurrences = new Map<string, number>();
  const duplicateCounts = new Map<string, number>();
  const chunks: ChunkDraft[] = [];

  for (const group of groups) {
    const primary = group.code;
    const occurrence = occurrences.get(primary) ?? 0;
    occurrences.set(primary, occurrence + 1);
    const sectionPath = group.headingPath || document.title;
    const sectionHeading = group.sectionHeading;
    const sectionSource: "heading" | "fallback" = primary === "other" ? "fallback" : "heading";
    const sectionConfidence = primary === "other" ? 0.3 : 1;
    // One group is one mapped heading, so every segment in it has the same
    // code. Assert it instead of reporting a mixed chunk we never want to
    // produce again.
    const codes = new Set(group.segments.map((segment) => groupCode(segment)));
    if (codes.size > 1) {
      throw new Error(`Chunk group ${sectionPath} mixes sections ${[...codes].join(", ")}`);
    }
    const parts = splitGroupReservingNote(group, sectionPath);

    for (let ordinal = 0; ordinal < parts.length; ordinal += 1) {
      const content = parts[ordinal]!;
      const contextKey = contextKeyFor(document.artifactId, content);
      const contextNote =
        options.contextNotes?.get(contextKey) ??
        buildDefaultContextNote(document, sectionPath, content);
      const contextualizedContent = `${contextNote}\n\n${content}`;
      const duplicateKey = `${sectionPath}\u0000${sha256(content)}`;
      const duplicateIndex = duplicateCounts.get(duplicateKey) ?? 0;
      duplicateCounts.set(duplicateKey, duplicateIndex + 1);
      const baseUid = chunkUidFor(documentUid, sectionPath, content);
      chunks.push({
        chunkId: `${document.artifactId}#${primary}-${occurrence}#${ordinal}`,
        chunkUid: duplicateIndex === 0 ? baseUid : `${baseUid}-${duplicateIndex}`,
        documentUid,
        legacyChunkId: `${document.artifactId}#${primary}-${occurrence}#${ordinal}`,
        identityVersion: CHUNK_IDENTITY_VERSION,
        artifactId: document.artifactId,
        sectionCode: primary,
        sectionCodes: [primary],
        sectionHeading,
        sectionPath,
        sectionSource,
        sectionConfidence,
        sectionMixed: false,
        ordinal,
        content,
        contextNote,
        contextualizedContent,
        contentHash: sha256(contextualizedContent),
        contextKey,
        tokenEstimate: estimateTokens(contextualizedContent, charsPerToken),
        injectionRisk: detectRetrievalInjection(content),
        documentContentSha256,
      });
    }
  }

  return chunks;
}

export function stripFrontMatter(markdown: string): string {
  if (!markdown.startsWith("---")) return markdown;
  const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(markdown);
  if (!match) return markdown;
  return markdown.slice(match[0].length).replace(/^(?:\r?\n)+/, "");
}

function splitIntoSegments(markdown: string): Segment[] {
  const lines = markdown.split("\n");
  const stack: HeadingFrame[] = [];
  const segments: Segment[] = [];
  let body: string[] = [];
  let nextHeadingId = 0;

  const flush = () => {
    const text = body.join("\n").trim();
    body = [];
    if (!text) return;
    const deepest = stack.at(-1);
    segments.push({
      frames: [...stack],
      headingLine: deepest ? `${"#".repeat(deepest.level)} ${deepest.text}` : "",
      body: text,
    });
  };

  for (const line of lines) {
    const heading = /^(#{1,6})[ \t]+(.+?)\s*#*\s*$/.exec(line);
    if (!heading) {
      body.push(line);
      continue;
    }
    flush();
    const level = heading[1]!.length;
    const text = heading[2]!.trim();
    if (!text) continue;
    while (stack.length > 0 && stack[stack.length - 1]!.level >= level) stack.pop();
    stack.push({ id: nextHeadingId, level, text, code: sectionCodeForHeading(text) });
    nextHeadingId += 1;
  }
  flush();

  if (segments.length === 0) {
    const text = sanitizeRetrievalText(markdown);
    if (text) segments.push({ frames: [], headingLine: "", body: text });
  }
  const allocateId = () => {
    const id = nextHeadingId;
    nextHeadingId += 1;
    return id;
  };
  return segments.flatMap((segment) => promoteInlineSections(segment, allocateId));
}

interface InlineBoundary {
  readonly start: number;
  readonly bodyStart: number;
  readonly level: number;
  readonly title: string;
  readonly code: string;
}

/**
 * The cleaner sometimes leaves a section heading inside a paragraph: ANPP
 * SmPCs flatten `4.9 Surdosage` and the pharmacovigilance contact block into
 * the 4.8 body. Promote only headings whose title maps to a canonical code,
 * and only when they are not a `voir rubrique 4.4` cross-reference. Everything
 * after the promoted heading becomes its own segment, so a chunk labelled
 * `adverse_effects` cannot answer with overdose text.
 */
function promoteInlineSections(segment: Segment, allocateId: () => number): Segment[] {
  const boundaries = findInlineBoundaries(segment);
  if (boundaries.length === 0) return [segment];
  const parts: Segment[] = [];
  const prefix = segment.body.slice(0, boundaries[0]!.start).trim();
  if (prefix) {
    parts.push({ ...segment, body: prefix });
  }
  const stack = segment.frames.filter((frame) => frame.level < boundaries[0]!.level);
  const base = stack.length > 0 ? [...stack] : [...segment.frames];
  for (let index = 0; index < boundaries.length; index += 1) {
    const boundary = boundaries[index]!;
    while (stack.length > 0 && stack.at(-1)!.level >= boundary.level) stack.pop();
    stack.push({
      id: allocateId(),
      level: boundary.level,
      text: boundary.title,
      code: boundary.code,
    });
    const end = boundaries[index + 1]?.start ?? segment.body.length;
    const body = segment.body
      .slice(boundary.bodyStart, end)
      .replace(/^\s*[:\-–]\s*/, "")
      .trim();
    if (!body) continue;
    parts.push({
      frames: [...base, ...stack],
      headingLine: `${"#".repeat(boundary.level)} ${boundary.title}`,
      body,
    });
  }
  return parts.length > 0 ? parts : [segment];
}

/** A phrase that introduces a reference, not a heading. */
const CROSS_REFERENCE = /(rubrique|section|chapitre|voir|cf\.?|see)\s*$/i;

function insideTableRow(text: string, index: number): boolean {
  const lineStart = text.lastIndexOf("\n", index) + 1;
  return text.slice(lineStart, index).trimStart().startsWith("|");
}

function findInlineBoundaries(segment: Segment): InlineBoundary[] {
  const boundaries: InlineBoundary[] = [];
  // The title after the number may start in Latin or Arabic script.
  const numbered = /(\d{1,2}(?:\.\d{1,2})+\.?)[ \t]+([A-ZÀ-Ý\u0600-\u06FF][^\n(.;:!?]{2,60})/gu;
  for (const match of segment.body.matchAll(numbered)) {
    const start = match.index ?? 0;
    if (insideTableRow(segment.body, start)) continue;
    const before = segment.body.slice(Math.max(0, start - 24), start);
    if (CROSS_REFERENCE.test(before)) continue;
    const title = `${match[1]} ${match[2]!.trim()}`;
    const code = sectionCodeForHeading(title);
    if (code === "other") continue;
    boundaries.push({
      start,
      bodyStart: start + match[0].length,
      level: 1 + match[1]!.split(".").filter(Boolean).length,
      title,
      code,
    });
  }
  const reporting =
    /(Déclaration des effets indésirables suspectés|Reporting of suspected adverse reactions|Reporting suspected adverse reactions)/giu;
  for (const match of segment.body.matchAll(reporting)) {
    const start = match.index ?? 0;
    if (insideTableRow(segment.body, start)) continue;
    const before = segment.body.slice(Math.max(0, start - 24), start);
    if (CROSS_REFERENCE.test(before)) continue;
    boundaries.push({
      start,
      bodyStart: start + match[0].length,
      level: Math.max(4, (segment.frames.at(-1)?.level ?? 2) + 1),
      title: match[1]!,
      code: "adverse_effects",
    });
  }
  boundaries.sort((left, right) => left.start - right.start);
  const deduped: InlineBoundary[] = [];
  for (const boundary of boundaries) {
    const previous = deduped.at(-1);
    if (previous && boundary.start < previous.bodyStart) continue;
    deduped.push(boundary);
  }
  return deduped;
}

/**
 * Group segments by the canonical section they belong to, not by a heading
 * level. A segment inherits the deepest mapped heading above it, so an
 * unnumbered subheading stays inside its section, and a new mapped heading
 * always starts a new group. This is what makes `section_mixed` structurally
 * impossible instead of merely reported.
 */
function groupSegments(segments: readonly Segment[], title: string): Group[] {
  const groups: Group[] = [];
  let current: {
    key: string;
    code: string;
    topId: string;
    topNumber: string | null;
    heading: string;
    ownChunk: boolean;
    segments: Segment[];
  } | null = null;

  for (const segment of segments) {
    const key = sectionGroupKey(segment);
    if (!current || current.key !== key) {
      if (current) {
        groups.push(
          buildGroup(
            current.segments,
            title,
            current.code,
            current.topId,
            current.topNumber,
            current.heading,
            current.ownChunk,
          ),
        );
      }
      const mapped = mappedFrame(segment);
      const top = topMappedFrame(segment);
      current = {
        key,
        code: groupCode(segment),
        topId: top ? String(top.id) : "other",
        topNumber: groupTopNumber(segment, top),
        heading: mapped?.text ?? title,
        ownChunk: mapped ? isAdverseReportingHeading(mapped.text) : false,
        segments: [segment],
      };
      continue;
    }
    current.segments.push(segment);
  }
  if (current) {
    groups.push(
      buildGroup(
        current.segments,
        title,
        current.code,
        current.topId,
        current.topNumber,
        current.heading,
        current.ownChunk,
      ),
    );
  }
  return groups;
}

/**
 * Pack consecutive subsections of the same top-level section and the same
 * canonical code up to the soft target. Two different sections never merge,
 * which is the defect v1 had: a chunk labelled `indications` could contain
 * contraindications because a small section was packed into its predecessor.
 */
function balanceGroups(
  groups: readonly Group[],
  targetTokens: number,
  charsPerToken: number,
): Group[] {
  const balanced: Group[] = [];
  for (const group of groups) {
    const last = balanced.at(-1);
    if (
      last &&
      !last.ownChunk &&
      !group.ownChunk &&
      last.code === group.code &&
      last.topId === group.topId &&
      last.topNumber === group.topNumber &&
      (last.topId !== "other" || last.topNumber !== null) &&
      estimateTokens(`${groupText(last)}\n\n${groupText(group)}`, charsPerToken) <= targetTokens
    ) {
      const shared = commonFramePrefix(last.pathFrames, group.pathFrames);
      balanced[balanced.length - 1] = {
        ...last,
        segments: [...last.segments, ...group.segments],
        pathFrames: shared,
        sectionHeading: deepestMappedText(shared) ?? last.sectionHeading,
      };
      continue;
    }
    balanced.push(group);
  }
  return balanced;
}

/**
 * Section identity for grouping. Two segments share a key only when they map to
 * the same heading, so a group never spans two section codes. The adverse
 * reaction reporting heading is its own key even inside 4.8: it carries contact
 * facts and is the answer to "how do I report a suspected reaction".
 */
function sectionGroupKey(segment: Segment): string {
  const mapped = mappedFrame(segment);
  if (mapped && isAdverseReportingHeading(mapped.text)) return `reporting:${mapped.id}`;
  if (mapped) return `section:${mapped.id}`;
  return `other:${segment.frames.at(-1)?.id ?? "root"}`;
}

function groupCode(segment: Segment): string {
  const mapped = mappedFrame(segment);
  if (mapped && isAdverseReportingHeading(mapped.text)) return "adverse_effects";
  return mapped?.code ?? "other";
}

function mappedFrame(segment: Segment): HeadingFrame | undefined {
  const heading = segment.frames.at(-1);
  const headingNumber = heading ? sectionNumber(heading.text) : null;
  for (let index = segment.frames.length - 1; index >= 0; index -= 1) {
    const frame = segment.frames[index]!;
    if (frame.code === "other") continue;
    if (frame.id === heading?.id) return frame;
    // A numbered subsection may only inherit a mapped heading from the same
    // top-level section. The cleaned DailyMed labels lost their `## 8` and
    // `## 12` headings, so without this check every `### 8.3` inherited the
    // boxed-warning code and one chunk could span sections 8 and 12.
    if (headingNumber) {
      const frameNumber = sectionNumber(frame.text);
      if (!frameNumber || frameNumber !== headingNumber) continue;
    }
    return frame;
  }
  return undefined;
}

/** Top-level section number of a heading: `8.3` and `8` are both `8`. */
function sectionNumber(heading: string): string | null {
  const text = heading.trim();
  // "10.1 to 12.5" is a dosing range, not a section number.
  if (/^\d+(?:\.\d+)*\s*(?:to|or|and|[-–])\s*\d/i.test(text)) return null;
  const match = /^(\d+)(?:\.\d+)*\.?\s/.exec(text);
  return match?.[1] ?? null;
}

/** The outermost mapped heading: the top-level section a subsection belongs to. */
function topMappedFrame(segment: Segment): HeadingFrame | undefined {
  return segment.frames.find((frame) => frame.code !== "other");
}

function isAdverseReportingHeading(heading: string): boolean {
  const normalized = heading
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();
  return ADVERSE_REPORTING_HEADINGS.some((prefix) => normalized.includes(prefix));
}

const ADVERSE_REPORTING_HEADINGS: readonly string[] = [
  "declaration des effets indesirables",
  "declaration des effets suspectes",
  "reporting of suspected adverse reactions",
  "reporting suspected adverse reactions",
  "declaration of suspected adverse reactions",
  "notifier les effets indesirables",
];

function buildGroup(
  segments: readonly Segment[],
  title: string,
  code: string,
  topId: string,
  topNumber: string | null,
  sectionHeading: string,
  ownChunk: boolean,
): Group {
  const first = segments[0]!;
  return {
    code,
    topId,
    topNumber,
    sectionHeading,
    segments,
    headingPath: headingPath(first, title),
    pathFrames: first.frames,
    ownChunk,
  };
}

/**
 * Top-level section number the group belongs to. A mapped heading with a
 * number wins; otherwise the segment's own heading supplies it. Two groups may
 * only merge when this number matches, so an unmapped `## 1` never merges with
 * an unmapped `## 2` just because both inherit the same document title.
 */
function groupTopNumber(segment: Segment, top: HeadingFrame | undefined): string | null {
  const deepest = segment.frames.at(-1);
  const own = deepest ? sectionNumber(deepest.text) : null;
  if (own) return own;
  return top ? sectionNumber(top.text) : null;
}

function commonFramePrefix(
  left: readonly HeadingFrame[],
  right: readonly HeadingFrame[],
): readonly HeadingFrame[] {
  let index = 0;
  while (index < left.length && index < right.length && left[index]!.id === right[index]!.id) {
    index += 1;
  }
  return left.slice(0, index);
}

function deepestMappedText(frames: readonly HeadingFrame[]): string | undefined {
  for (let index = frames.length - 1; index >= 0; index -= 1) {
    const frame = frames[index]!;
    if (frame.code !== "other") return frame.text;
  }
  return undefined;
}

/** Full heading path, minus a leading H1 that is only the document title. */
function headingPath(segment: Segment, title: string): string {
  const texts = segment.frames.map((frame) => frame.text);
  if (texts[0] === title) texts.shift();
  return texts.join(" > ");
}

function groupText(group: Group): string {
  return group.segments
    .map((segment) => `${segment.headingLine}\n\n${segment.body}`.trim())
    .join("\n\n");
}

/**
 * Split one section into parts. The heading is repeated on every part so a
 * later part is still self-describing when retrieved on its own, and the
 * overlap is carried inside the ceiling rather than on top of it.
 *
 * The character budget is derived from the token estimate for this specific
 * text, so an Arabic section (about two characters per token) gets half the
 * characters of a French one instead of silently doubling its token count.
 */
function splitGroup(
  group: Group,
  targetTokens: number,
  maxTokens: number,
  overlapTokens: number,
  charsPerToken: number,
): string[] {
  const text = groupText(group);
  const headingLine = group.segments[0]?.headingLine ?? "";
  const measured = estimateTokens(text, charsPerToken);
  const localCharsPerToken = measured > 0 ? text.length / measured : charsPerToken;
  const headingReserve = headingLine ? headingLine.length + 2 : 0;
  const maxChars = Math.max(200, Math.floor(maxTokens * localCharsPerToken) - headingReserve);
  if (text.length <= maxChars && measured <= maxTokens) return [text];
  const parts = splitBody(
    text,
    Math.floor(targetTokens * localCharsPerToken),
    maxChars,
    Math.floor(overlapTokens * localCharsPerToken),
  );
  if (parts.length < 2 || !headingLine) return parts;
  return parts.map((part, index) =>
    index === 0 || part.startsWith(headingLine) ? part : `${headingLine}\n\n${part}`,
  );
}

/**
 * Token estimate for the chunk budget. The default is deliberately
 * conservative: 2.4 Latin characters per BGE-M3 token, measured from the p99
 * of this corpus, not the 4-character average that let dense tables overflow
 * the ceiling. Arabic averages about two characters per token. The value is a
 * budget, not a measurement: the preview output is re-counted with the real
 * tokenizer before it is accepted.
 */
export function estimateTokens(text: string, charsPerToken = DEFAULT_CHARS_PER_TOKEN): number {
  let latin = 0;
  let arabic = 0;
  for (const character of text) {
    if (/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/u.test(character)) {
      arabic += 1;
    } else {
      latin += 1;
    }
  }
  return Math.ceil(latin / charsPerToken + arabic / 2);
}

function splitBody(
  body: string,
  targetChars: number,
  maxChars: number,
  overlapChars: number,
): string[] {
  if (body.length <= maxChars) return [body];
  const budget = Math.max(200, Math.min(targetChars, maxChars - overlapChars));
  const blocks = body
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
  const parts: string[] = [];
  let current = "";
  let prefix = "";

  const flush = () => {
    if (!current) return;
    parts.push(current);
    current = "";
  };

  for (const block of blocks) {
    // A heading is a prefix for the block that follows, never a part of its
    // own: a heading with no text tells the model nothing.
    if (/^#{1,6}\s+\S/.test(block)) {
      flush();
      prefix = prefix ? `${prefix}\n\n${block}` : block;
      continue;
    }
    if (isMarkdownTable(block)) {
      flush();
      const tableParts = splitTable(
        block,
        Math.max(200, budget - prefix.length - 2),
        Math.max(200, maxChars - prefix.length - 2),
      );
      if (prefix) {
        tableParts[0] = `${prefix}\n\n${tableParts[0]}`;
        prefix = "";
      }
      parts.push(...tableParts);
      continue;
    }
    const withPrefix = prefix ? `${prefix}\n\n${block}` : block;
    prefix = "";
    if (withPrefix.length > budget) {
      flush();
      for (const piece of splitOversized(withPrefix, budget)) parts.push(piece);
      continue;
    }
    const candidate = current ? `${current}\n\n${withPrefix}` : withPrefix;
    if (candidate.length <= budget) {
      current = candidate;
      continue;
    }
    flush();
    current = withPrefix;
  }
  flush();
  // A trailing heading with no body still has to reach the index.
  if (prefix) parts.push(prefix);

  if (parts.length === 0) return [body];
  return applyOverlap(parts, overlapChars, maxChars);
}

/** A pipe table with a separator row, the shape the cleaner emits. */
function isMarkdownTable(block: string): boolean {
  const lines = block.split("\n");
  if (lines.length < 3) return false;
  const separator = lines[1]?.trim() ?? "";
  return (
    lines[0]!.trimStart().startsWith("|") &&
    separator.includes("|") &&
    separator.includes("-") &&
    /^[\s|:-]+$/.test(separator)
  );
}

/**
 * Split a table by rows, repeating the header and separator on every part. A
 * header-less table fragment is unusable: the model cannot tell which column a
 * number belongs to.
 */
function splitTable(block: string, budget: number, maxChars: number): string[] {
  const lines = block.split("\n");
  if (lines.length <= 3) return [block];
  const header = `${lines[0]}\n${lines[1]}`;
  const rows = lines.slice(2);
  const parts: string[] = [];
  let current = header;
  for (const row of rows) {
    const limit = Math.min(maxChars, Math.max(budget, header.length + row.length + 1));
    const candidate = `${current}\n${row}`;
    if (candidate.length <= limit) {
      current = candidate;
      continue;
    }
    parts.push(current);
    current = `${header}\n${row}`;
  }
  parts.push(current);
  return parts;
}

function splitOversized(text: string, maxChars: number): string[] {
  // Arabic sentence punctuation is not the Latin set: `؟` question mark, `؛`
  // semicolon, `۔` full stop. Splitting on them keeps Arabic prose on sentence
  // boundaries instead of falling through to a word-level cut.
  const sentences = text.split(/(?<=[.!?…؟؛۔])\s+/u);
  const pieces: string[] = [];
  let current = "";
  const flush = () => {
    if (!current) return;
    pieces.push(current);
    current = "";
  };
  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      flush();
      pieces.push(...splitWords(sentence, maxChars));
      continue;
    }
    const candidate = current ? `${current} ${sentence}` : sentence;
    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }
    flush();
    current = sentence;
  }
  flush();
  return pieces.length > 0 ? pieces : [text];
}

function splitWords(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const pieces: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars || !current) {
      current = candidate;
      continue;
    }
    pieces.push(current);
    current = word;
  }
  if (current) pieces.push(current);
  return pieces;
}

function applyOverlap(parts: readonly string[], overlapChars: number, maxChars: number): string[] {
  if (overlapChars < 1 || parts.length < 2) return [...parts];
  const result = [parts[0]!];
  for (let index = 1; index < parts.length; index += 1) {
    const previous = parts[index - 1]!;
    // A repeated tail would put header-less rows on the next table part.
    if (isMarkdownTable(previous) || isMarkdownTable(parts[index]!)) {
      result.push(parts[index]!);
      continue;
    }
    const tail = previous.slice(Math.max(0, previous.length - overlapChars));
    const boundary = tail.search(/\s/);
    const cleanTail = boundary >= 0 ? tail.slice(boundary + 1) : tail;
    const candidate = cleanTail ? `${cleanTail}\n\n${parts[index]}` : parts[index]!;
    result.push(candidate.length <= maxChars ? candidate : parts[index]!);
  }
  return result;
}

/**
 * Deterministic fallback note. It is deliberately built from document metadata
 * only: it names the medicine, the source and the section, which is the part
 * the corpus already knows for certain. The model-written note replaces it
 * whenever one exists for the chunk.
 */
export function buildDefaultContextNote(
  document: ChunkSourceDocument,
  sectionPath: string,
  _content: string,
): string {
  const identity =
    [document.inn, document.brandName].filter(Boolean).join(" / ") ||
    document.medicineNames.join(", ") ||
    "unknown medicine";
  const strength = document.strengthForm ? `, ${document.strengthForm}` : "";
  const jurisdiction = document.jurisdiction ?? "unknown jurisdiction";
  return (
    `${document.title} — ${identity}${strength}. ` +
    `${document.documentType} in ${document.language}. ` +
    `Source: ${document.sourceName} (${jurisdiction}). ` +
    `Section: ${sectionPath}.`
  );
}

const HEADING_CODES: ReadonlyArray<readonly [string, readonly string[]]> = [
  [
    "contraindications",
    [
      "contre-indication",
      "contraindication",
      "do not use",
      "ne prenez jamais",
      "موانع الاستعمال",
      "مضاد الاستطباب",
    ],
  ],
  ["interactions", ["interaction", "التفاعلات الدوائية", "التداخلات الدوائية"]],
  [
    "dosage",
    [
      "posologie",
      "mode d'administration",
      "dosage and administration",
      "dosage",
      "directions",
      // Not the bare `الجرعة`: the overdose heading `الجرعة الزائدة` contains
      // it, and dosage is tested first.
      "الجرعة و",
      "الجرعة اليومية",
      "الجرعات",
      "طريقة الاستعمال",
    ],
  ],
  ["indications", ["indication", "uses", "دواعي الاستعمال", "الاستطباب"]],
  [
    "warnings",
    [
      "mise en garde",
      "mises en garde",
      "avertissement",
      "warning",
      "precaution",
      "ask a doctor",
      "تحذيرات",
      "احتياطات",
      "المحاذير",
    ],
  ],
  [
    "pregnancy",
    [
      "grossesse",
      "allaitement",
      "fertilite",
      "pregnancy",
      "nursing",
      "الحمل",
      "الرضاعة",
      "الخصوبة",
    ],
  ],
  [
    "adverse_effects",
    [
      "effet indesirable",
      "effets indesirables",
      "adverse reaction",
      "side effect",
      "الآثار الجانبية",
      "الأعراض الجانبية",
      "التأثيرات الجانبية",
    ],
  ],
  ["overdose", ["surdosage", "overdosage", "overdose", "الجرعة الزائدة", "التسمم الدوائي"]],
  ["pharmacodynamics", ["pharmacodynami", "الديناميكا الدوائية", "التأثير الدوائي"]],
  ["pharmacokinetics", ["pharmacocineti", "pharmacokinetic", "الحركية الدوائية"]],
  ["pharmacology", ["pharmacolog", "clinical pharmacology", "علم الأدوية"]],
  ["composition", ["composition", "formule", "التركيب", "المكونات"]],
  ["denomination", ["denomination", "name of the medicinal product", "التسمية"]],
  ["nomenclature_registered", ["produits enregistres", "registered products", "المنتجات المسجلة"]],
  [
    "nomenclature_non_renewed",
    ["produits non renouveles", "non renewed products", "المنتجات غير المجددة"],
  ],
  ["nomenclature_withdrawn", ["produits retires", "withdrawn products", "المنتجات المسحوبة"]],
  ["storage", ["conservation", "stockage", "storage", "shelf life", "التخزين", "الحفظ"]],
  ["package", ["emballage", "presentation", "package", "how supplied", "التعبئة", "العلبة"]],
  ["excipients", ["excipient", "السواغات", "المواد المساعدة"]],
  [
    "patient_information",
    [
      "patient information",
      "notice patient",
      "information patient",
      "patient counseling",
      "نشرة المريض",
      "معلومات المريض",
    ],
  ],
  [
    "administrative",
    [
      "information administrative",
      "administrative",
      "marketing authorization",
      "titulaire",
      "معلومات إدارية",
    ],
  ],
  ["revision", ["mise a jour", "revision", "تاريخ المراجعة"]],
  ["pharmaceutical_data", ["donnees pharmaceutiques", "pharmaceutical data"]],
];

export function sectionCodeForHeading(heading: string): string {
  const normalized = heading
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();
  for (const [code, keywords] of HEADING_CODES) {
    if (keywords.some((keyword) => headingMatches(normalized, keyword))) return code;
  }
  return "other";
}

function headingMatches(normalized: string, keyword: string): boolean {
  // Fold the keyword exactly like the heading: NFKD decomposition removes the
  // Arabic hamza marks, so `الزائدة` and its normalized heading form match.
  const folded = keyword
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();
  if (folded.includes(" ")) return normalized.includes(folded);
  if (folded.length > 6) return normalized.includes(folded);
  // `\b` is built on the ASCII word class, so it never matches around Arabic
  // letters. Non-ASCII keywords are matched as substrings instead.
  if (/\P{ASCII}/u.test(folded)) return normalized.includes(folded);
  const escaped = folded.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped}\\b`, "u").test(normalized);
}
