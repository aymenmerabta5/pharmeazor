/**
 * The evidence a corpus answer is built from, projected from what the browser
 * already received.
 *
 * The harness returns every retrieved passage with its stable chunk id,
 * authority, dates and exact text, and it reports the cross-source overlaps it
 * measured. This module turns those tool outputs into one bounded presentation
 * model, then checks the finished answer against it: a cited id that the search
 * never returned, and a number that no retrieved passage states, are marked so
 * the answer cannot present them as grounded.
 *
 * It is a pure model: no React, no network, no vendor client. The checks reuse
 * `@repo/contracts` so the browser applies the same rule and the same conflict
 * vocabulary as the harness instead of a second, drifting copy.
 */

import {
  isRetrievalConflictType,
  numericClaimSet,
  stripCitationReferences,
  unsupportedNumericClaims,
  validateCitations,
  type RetrievalConflictType,
} from "@repo/contracts";
import type { AgentMessageLike } from "./model";

/** The conflict vocabulary is defined once, on the wire contract. */
export type AgentConflictType = RetrievalConflictType;

const SEARCH_TOOL_NAME = "search_medical_corpus";
const MAX_DOCUMENTS = 24;
const MAX_CONFLICTS = 8;
const EXCERPT_LENGTH = 320;

/** One retrieved passage, as the source panel renders it. */
export interface AgentEvidenceDocument {
  readonly chunkId: string;
  readonly title: string;
  readonly sectionHeading: string;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly sourceUrl: string | null;
  readonly authorityLevel: number;
  readonly authorityLabel: string;
  readonly authorityOfficial: boolean;
  /** Regulator publication date, or null when the source stated none. */
  readonly publicationDate: string | null;
  /** When the application fetched the document. */
  readonly collectedAt: string | null;
  /** Pre-rendered `source · published · extracted` label, verbatim from the wire. */
  readonly citationStamp: string;
  /** The exact passage, clamped for the list; never paraphrased. */
  readonly excerpt: string;
  /** The whole retrieved passage, shown when the reader expands it. */
  readonly content: string;
  readonly excerptTruncated: boolean;
  /** True when the finished answer cites this chunk id. */
  readonly cited: boolean;
}

export interface AgentEvidenceConflictEntry {
  readonly chunkId: string;
  readonly sourceName: string;
  readonly authorityLevel: number;
  readonly authorityLabel: string;
}

/** One measured overlap between passages of different authority. */
export interface AgentEvidenceConflict {
  readonly key: string;
  readonly medicineIds: readonly string[];
  readonly sectionCodes: readonly string[];
  readonly conflictType: AgentConflictType;
  readonly entries: readonly AgentEvidenceConflictEntry[];
  readonly preferredChunkId: string;
  readonly preferredSourceName: string;
  readonly preferredAuthorityLevel: number;
  readonly numericDivergence: readonly string[];
  readonly numbersCompared: boolean;
}

export interface AgentEvidence {
  /** Number of corpus searches this answer is built on. */
  readonly searchCount: number;
  readonly documents: readonly AgentEvidenceDocument[];
  readonly conflicts: readonly AgentEvidenceConflict[];
  readonly citedChunkIds: readonly string[];
  /** Cited ids the search never returned. */
  readonly unknownCitations: readonly string[];
  /** Numbers in the answer that no retrieved passage states. */
  readonly unsupportedNumbers: readonly string[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function toolOutput(value: unknown): Record<string, unknown> | null {
  const direct = asRecord(value);
  if (direct) return direct;
  if (typeof value !== "string") return null;
  try {
    return asRecord(JSON.parse(value));
  } catch {
    return null;
  }
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function level(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function date(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  const prefix = raw.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(prefix) ? prefix : null;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

/** The search calls a turn made, in order, from Eve's tool parts. */
function searchOutputs(messages: readonly AgentMessageLike[]): Record<string, unknown>[] {
  const outputs: Record<string, unknown>[] = [];
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type !== "tool" || part.name !== SEARCH_TOOL_NAME) continue;
      if (part.state !== "completed") continue;
      const output = toolOutput(part.output);
      if (output) outputs.push(output);
    }
  }
  return outputs;
}

interface ParsedChunk {
  readonly chunkId: string;
  readonly title: string;
  readonly sectionHeading: string;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly sourceUrl: string | null;
  readonly authorityLevel: number;
  readonly authorityLabel: string;
  readonly authorityOfficial: boolean;
  readonly publicationDate: string | null;
  readonly collectedAt: string | null;
  readonly extractedAt: string | null;
  readonly citationStamp: string;
  readonly content: string;
  readonly contentTruncated: boolean;
}

function parseChunk(value: unknown): ParsedChunk | null {
  const chunk = asRecord(value);
  if (!chunk) return null;
  const chunkId = text(chunk.chunkId);
  const content = text(chunk.content);
  const sourceName = text(chunk.sourceName);
  if (!chunkId || !content || !sourceName) return null;
  const authority = asRecord(chunk.authority);
  const authorityLevel = level(chunk.authorityLevel) ?? level(authority?.level) ?? 99;
  const urls = stringList(chunk.sourceUrls);
  const publicationDate = date(chunk.publicationDate);
  return {
    chunkId,
    title: text(chunk.title) ?? "",
    sectionHeading: text(chunk.sectionHeading) ?? "",
    sourceId: text(chunk.sourceId) ?? "",
    sourceName,
    sourceUrl: urls[0] ?? null,
    authorityLevel,
    authorityLabel: text(authority?.label) ?? `Authority level ${authorityLevel}`,
    authorityOfficial: authority?.official === true,
    publicationDate,
    collectedAt: date(chunk.collectedAt),
    extractedAt: date(chunk.extractedAt),
    citationStamp: text(chunk.citationStamp) ?? sourceName,
    content,
    contentTruncated: chunk.contentTruncated === true,
  };
}

function parseConflicts(value: unknown): AgentEvidenceConflict[] {
  if (!Array.isArray(value)) return [];
  const conflicts: AgentEvidenceConflict[] = [];
  for (const entry of value) {
    const overlap = asRecord(entry);
    if (!overlap) continue;
    const entries: AgentEvidenceConflictEntry[] = [];
    if (Array.isArray(overlap.entries)) {
      for (const item of overlap.entries) {
        const record = asRecord(item);
        if (!record) continue;
        const chunkId = text(record.chunkId);
        const sourceName = text(record.sourceName);
        const authorityLevel = level(record.authorityLevel);
        if (!chunkId || !sourceName || authorityLevel === null) continue;
        entries.push({
          chunkId,
          sourceName,
          authorityLevel,
          authorityLabel: text(record.authorityLabel) ?? `Authority level ${authorityLevel}`,
        });
      }
    }
    const preferredChunkId = text(overlap.preferredChunkId);
    if (!preferredChunkId || entries.length < 2) continue;
    const preferred = entries.find((item) => item.chunkId === preferredChunkId) ?? entries[0]!;
    const rawType = text(overlap.conflictType) ?? "authority";
    conflicts.push({
      key: entries
        .map((item) => item.chunkId)
        .sort()
        .join("|"),
      medicineIds: stringList(overlap.medicineIds),
      sectionCodes: stringList(overlap.sectionCodes),
      conflictType: isRetrievalConflictType(rawType) ? rawType : "authority",
      entries,
      preferredChunkId,
      preferredSourceName: preferred.sourceName,
      preferredAuthorityLevel: level(overlap.preferredAuthorityLevel) ?? preferred.authorityLevel,
      numericDivergence: stringList(overlap.numericDivergence),
      numbersCompared: overlap.numbersCompared === true,
    });
  }
  return conflicts.slice(0, MAX_CONFLICTS);
}

function excerptOf(content: string): { excerpt: string; truncated: boolean } {
  if (content.length <= EXCERPT_LENGTH) return { excerpt: content, truncated: false };
  return { excerpt: `${content.slice(0, EXCERPT_LENGTH).trimEnd()}…`, truncated: true };
}

/** The numbers an answer may state: every retrieved field plus the question. */
function allowedNumbers(chunks: readonly ParsedChunk[], question: string | null): Set<string> {
  const texts: string[] = [];
  for (const chunk of chunks) {
    texts.push(
      chunk.content,
      chunk.citationStamp,
      chunk.title,
      chunk.sectionHeading,
      chunk.sourceName,
      chunk.publicationDate ?? "",
      chunk.collectedAt ?? "",
      chunk.extractedAt ?? "",
    );
  }
  if (question) texts.push(question);
  return numericClaimSet(texts);
}

function lastUserText(messages: readonly AgentMessageLike[], beforeIndex: number): string | null {
  for (let index = beforeIndex - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.role !== "user") continue;
    const content = message.parts
      .flatMap((part) => (part.type === "text" && part.text ? [part.text] : []))
      .join("\n")
      .trim();
    if (content) return content;
  }
  return null;
}

/**
 * Build the evidence panel for one assistant message.
 *
 * Returns null when the turn never searched the corpus, so a graph-reasoning
 * answer keeps its own source list instead of an empty panel.
 */
export function messageEvidence(
  messages: readonly AgentMessageLike[],
  messageId: string,
  answerText: string,
): AgentEvidence | null {
  const messageIndex = messages.findIndex((message) => message.id === messageId);
  const scoped = messageIndex >= 0 ? messages.slice(0, messageIndex + 1) : messages;
  // Only the current question's searches ground this answer. A passage from an
  // earlier turn is still cited history, but a number it happens to contain
  // must not validate a claim the current search did not return.
  let turnStart = 0;
  for (let index = scoped.length - 1; index >= 0; index -= 1) {
    if (scoped[index]?.role === "user") {
      turnStart = index;
      break;
    }
  }
  const outputs = searchOutputs(scoped.slice(turnStart));
  if (outputs.length === 0) return null;

  const byChunkId = new Map<string, ParsedChunk>();
  for (const output of outputs) {
    if (!Array.isArray(output.chunks)) continue;
    for (const entry of output.chunks) {
      const chunk = parseChunk(entry);
      if (chunk && !byChunkId.has(chunk.chunkId)) byChunkId.set(chunk.chunkId, chunk);
    }
  }
  const chunks = [...byChunkId.values()];
  const chunkIds = chunks.map((chunk) => chunk.chunkId);

  const validation = validateCitations(answerText, chunkIds);
  const cited = new Set(validation.citedChunkIds);

  const conflicts: AgentEvidenceConflict[] = [];
  const seenConflict = new Set<string>();
  for (const output of outputs) {
    for (const conflict of parseConflicts(output.authorityOverlaps)) {
      if (seenConflict.has(conflict.key)) continue;
      seenConflict.add(conflict.key);
      conflicts.push(conflict);
    }
  }

  // A cited passage is what the reader is being asked to verify, so cited
  // documents come first; the rest stay visible as retrieved-but-unused.
  const documents: AgentEvidenceDocument[] = chunks
    .map((chunk) => {
      const { excerpt, truncated } = excerptOf(chunk.content);
      return {
        chunkId: chunk.chunkId,
        title: chunk.title,
        sectionHeading: chunk.sectionHeading,
        sourceId: chunk.sourceId,
        sourceName: chunk.sourceName,
        sourceUrl: chunk.sourceUrl,
        authorityLevel: chunk.authorityLevel,
        authorityLabel: chunk.authorityLabel,
        authorityOfficial: chunk.authorityOfficial,
        publicationDate: chunk.publicationDate,
        collectedAt: chunk.collectedAt,
        citationStamp: chunk.citationStamp,
        excerpt,
        content: chunk.content,
        excerptTruncated: truncated || chunk.contentTruncated,
        cited: cited.has(chunk.chunkId),
      };
    })
    .sort((left, right) => Number(right.cited) - Number(left.cited))
    .slice(0, MAX_DOCUMENTS);

  return {
    searchCount: outputs.length,
    documents,
    conflicts: conflicts.slice(0, MAX_CONFLICTS),
    citedChunkIds: validation.citedChunkIds,
    unknownCitations: validation.unknown,
    unsupportedNumbers: unsupportedNumericClaims(
      stripCitationReferences(answerText),
      allowedNumbers(chunks, lastUserText(messages, messageIndex)),
    ),
  };
}

/** True when the answer carries a finding the reader must not overlook. */
export function evidenceHasBlock(evidence: AgentEvidence | null): boolean {
  return (
    evidence !== null &&
    (evidence.unknownCitations.length > 0 || evidence.unsupportedNumbers.length > 0)
  );
}
