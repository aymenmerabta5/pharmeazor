/**
 * The evidence a corpus answer is built from, projected from retrieval tool
 * output.
 *
 * The harness returns every retrieved passage with its stable chunk id,
 * authority, dates and exact text, and it reports the cross-source overlaps it
 * measured. This module turns those outputs into one bounded presentation
 * model, then checks a finished answer against it: a cited id the search never
 * returned, and a number that no passage the answer cites states, are marked
 * so the answer cannot present them as grounded. Numbers from register and
 * interaction lookups stay valid: those are deterministic rows, not corpus
 * claims.
 *
 * It is a pure model shared by the web and mobile surfaces: no React, no
 * network, no vendor client. Both apps read the same retrieval wire, so they
 * must also read it with the same rules. The conflict vocabulary and the
 * citation/numeric validators come from the sibling wire contracts rather than
 * a second, drifting copy.
 */

import { isRetrievalConflictType, type RetrievalConflictType } from "./retrieval";
import { stripCitationReferences, validateCitations } from "./retrieval-citation";
import { numericClaimSet, unsupportedNumericClaims } from "./retrieval-numeric";

/** The conflict vocabulary is defined once, on the wire contract. */
export type AgentConflictType = RetrievalConflictType;

const MAX_DOCUMENTS = 24;
const MAX_CONFLICTS = 8;
const MAX_REGISTRY_LOOKUPS = 3;
const MAX_REGISTRY_PRODUCTS = 8;
const MAX_INTERACTION_LOOKUPS = 3;
const MAX_INTERACTION_ROWS = 8;
const MAX_RELATIONS = 24;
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
  /** Zero-based position of the search that returned this passage in the turn. */
  readonly searchIndex: number;
  /** Zero-based position of this passage in that search's final retrieval order. */
  readonly rank: number;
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
  /**
   * The chunk the precedence rule retains, or null for a same-level tie:
   * no chunk is preferred and no winner may be invented downstream.
   */
  readonly preferredChunkId: string | null;
  /** Source of the preferred chunk; null exactly when `preferredChunkId` is. */
  readonly preferredSourceName: string | null;
  /** True when the lowest authority level is tied across different sources. */
  readonly sameLevelTie: boolean;
  /** Chunk ids sharing the lowest authority level in a tie; empty when none. */
  readonly tiedChunkIds: readonly string[];
  readonly preferredAuthorityLevel: number;
  readonly numericDivergence: readonly string[];
  readonly numbersCompared: boolean;
}

/** One register row, as the identity card renders it. */
export interface AgentEvidenceRegistryProduct {
  readonly registrationNumber: string;
  readonly brand: string;
  readonly dci: string | null;
  readonly dciCode: string | null;
  readonly form: string | null;
  readonly dosage: string | null;
  readonly pack: string | null;
  readonly schedule: string | null;
  readonly holder: string | null;
  readonly holderCountry: string | null;
  readonly productType: string | null;
  readonly registrationStatus: string;
  readonly withdrawalDate: string | null;
  readonly withdrawalReason: string | null;
  readonly shelfLife: string | null;
  readonly isCombination: boolean;
  readonly inScope: boolean;
}

/** One register lookup of the turn, with the boundary text the tool returned. */
export interface AgentEvidenceRegistryLookup {
  readonly query: string;
  readonly kind: string;
  readonly products: readonly AgentEvidenceRegistryProduct[];
  readonly total: number;
  readonly truncated: boolean;
  readonly disclaimer: string;
}

/** One ANSM Thesaurus row, as the interaction alert renders it. */
export interface AgentEvidenceInteractionRow {
  readonly pairKey: string;
  readonly a: string;
  readonly b: string;
  readonly severity: string;
  readonly severityRank: number;
  readonly severityLabels: readonly string[];
  readonly riskText: string | null;
  /** Source PDF page(s) of the passage; empty when unattributed. */
  readonly sourcePages: readonly number[];
  readonly sourceId: string;
  readonly sourceUrl: string;
  readonly edition: string;
}

/** One interaction lookup, including the absence notice when nothing is listed. */
export interface AgentEvidenceInteractionLookup {
  readonly a: string;
  readonly b: string | null;
  readonly interactions: readonly AgentEvidenceInteractionRow[];
  readonly total: number;
  readonly truncated: boolean;
  readonly disclaimer: string;
  readonly absenceNotice: string;
  readonly noListedInteraction: boolean;
}

/**
 * The kind of relation the trace draws. Graph edges come from a validated
 * reasoning path; interactions and source overlaps come from deterministic
 * lookups and measured overlaps, never from model prose.
 */
export type AgentEvidenceRelationKind = "graph_edge" | "interaction" | "source_overlap";

/** One directed relation the trace can show next to the steps. */
export interface AgentEvidenceRelation {
  readonly key: string;
  readonly kind: AgentEvidenceRelationKind;
  /** Edge type, interaction severity, or conflict type. */
  readonly type: string;
  readonly from: string;
  readonly to: string;
  readonly fromLabel: string;
  readonly toLabel: string;
  readonly direction: "forward" | "reverse" | null;
  readonly sourceName: string | null;
  readonly chunkId: string | null;
  readonly detail: string | null;
}

export interface AgentEvidence {
  /** Number of corpus searches this answer is built on. */
  readonly searchCount: number;
  /**
   * Build id of the published graph the corpus search read, or null when the
   * graph arm was off, failed, or matched nothing. It is provenance, not a
   * quality claim: the answer still rests on the hybrid arms.
   */
  readonly graphBuildId: string | null;
  /** Edition of the ANSM Thesaurus behind the interaction lookups, or null. */
  readonly thesaurusEdition: string | null;
  readonly documents: readonly AgentEvidenceDocument[];
  readonly conflicts: readonly AgentEvidenceConflict[];
  readonly citedChunkIds: readonly string[];
  /** Cited ids the search never returned. */
  readonly unknownCitations: readonly string[];
  /** Numbers in the answer that no retrieved passage states. */
  readonly unsupportedNumbers: readonly string[];
  /**
   * Cited chunk ids whose expected citation stamp does not appear verbatim
   * in the answer. Stamps stating `published unknown` are compared as
   * literal text. Optional so older projections stay valid.
   */
  readonly missingStamps?: readonly string[];
  /** Deterministic register lookups this answer used. */
  readonly registryLookups: readonly AgentEvidenceRegistryLookup[];
  /** Deterministic ANSM interaction lookups this answer used. */
  readonly interactionLookups: readonly AgentEvidenceInteractionLookup[];
  /** Directed relations from the validated path, interactions, and overlaps. */
  readonly relations: readonly AgentEvidenceRelation[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Read a tool output that may arrive as an object or as a JSON string. */
export function agentToolOutput(value: unknown): Record<string, unknown> | null {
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

/** Source PDF pages: positive integers, deduplicated, sorted and bounded. */
function pageList(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const pages = value.filter(
    (entry): entry is number => typeof entry === "number" && Number.isInteger(entry) && entry > 0,
  );
  return [...new Set(pages)].sort((left, right) => left - right).slice(0, 50);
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
    const tiedChunkIds = stringList(overlap.tiedChunkIds);
    const preferredText = text(overlap.preferredChunkId);
    // A null preferred chunk is a same-level tie, not a missing field: the
    // overlap is kept and no winner is substituted for it. A preferred chunk
    // that is absent entirely (neither a string nor an explicit null) stays
    // a half-parsed overlap and is skipped, as before.
    const isTie =
      overlap.preferredChunkId === null ||
      overlap.sameLevelTie === true ||
      (preferredText === null && tiedChunkIds.length > 0);
    if (entries.length < 2 || (!preferredText && !isTie)) continue;
    const preferredChunkId = preferredText;
    const preferred = preferredChunkId
      ? (entries.find((item) => item.chunkId === preferredChunkId) ?? entries[0]!)
      : null;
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
      preferredSourceName: preferred ? preferred.sourceName : null,
      sameLevelTie: preferredChunkId === null,
      tiedChunkIds,
      preferredAuthorityLevel:
        level(overlap.preferredAuthorityLevel) ??
        preferred?.authorityLevel ??
        entries[0]!.authorityLevel,
      numericDivergence: stringList(overlap.numericDivergence),
      numbersCompared: overlap.numbersCompared === true,
    });
  }
  return conflicts.slice(0, MAX_CONFLICTS);
}

function parseRegistryProduct(value: unknown): AgentEvidenceRegistryProduct | null {
  const product = asRecord(value);
  if (!product) return null;
  const registrationNumber = text(product.registrationNumber);
  const brand = text(product.brand);
  const registrationStatus = text(product.registrationStatus);
  if (!registrationNumber || !brand || !registrationStatus) return null;
  return {
    registrationNumber,
    brand,
    dci: text(product.dci),
    dciCode: text(product.dciCode),
    form: text(product.form),
    dosage: text(product.dosage),
    pack: text(product.pack),
    schedule: text(product.schedule),
    holder: text(product.holder),
    holderCountry: text(product.holderCountry),
    productType: text(product.productType),
    registrationStatus,
    withdrawalDate: date(product.withdrawalDate),
    withdrawalReason: text(product.withdrawalReason),
    shelfLife: text(product.shelfLife),
    isCombination: product.isCombination === true,
    inScope: product.inScope === true,
  };
}

function count(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

function parseRegistryLookup(value: unknown): AgentEvidenceRegistryLookup | null {
  const output = asRecord(value);
  if (!output) return null;
  const disclaimer = text(output.disclaimer);
  if (!disclaimer) return null;
  const products: AgentEvidenceRegistryProduct[] = [];
  if (Array.isArray(output.products)) {
    for (const entry of output.products) {
      const product = parseRegistryProduct(entry);
      if (product) products.push(product);
      if (products.length >= MAX_REGISTRY_PRODUCTS) break;
    }
  }
  const query = text(output.query) ?? "";
  if (!query && products.length === 0) return null;
  return {
    query,
    kind: text(output.kind) ?? "",
    products,
    total: Math.max(products.length, count(output.total, products.length)),
    truncated: output.truncated === true,
    disclaimer,
  };
}

function parseInteractionRow(value: unknown): AgentEvidenceInteractionRow | null {
  const row = asRecord(value);
  if (!row) return null;
  const pairKey = text(row.pairKey);
  const a = text(row.a);
  const b = text(row.b);
  const severity = text(row.severity);
  const severityRank = level(row.severityRank);
  const sourceId = text(row.sourceId);
  const sourceUrl = text(row.sourceUrl);
  const edition = text(row.edition);
  if (
    !pairKey ||
    !a ||
    !b ||
    !severity ||
    severityRank === null ||
    severityRank < 1 ||
    severityRank > 4 ||
    !sourceId ||
    !sourceUrl ||
    !edition
  ) {
    return null;
  }
  return {
    pairKey,
    a,
    b,
    severity,
    severityRank: Math.trunc(severityRank),
    severityLabels: stringList(row.severityLabels).slice(0, 8),
    riskText: text(row.riskText),
    sourcePages: pageList(row.sourcePages),
    sourceId,
    sourceUrl,
    edition,
  };
}

function parseInteractionLookup(value: unknown): AgentEvidenceInteractionLookup | null {
  const output = asRecord(value);
  if (!output) return null;
  const a = text(output.a);
  const disclaimer = text(output.disclaimer);
  if (!a || !disclaimer) return null;
  const interactions: AgentEvidenceInteractionRow[] = [];
  if (Array.isArray(output.interactions)) {
    for (const entry of output.interactions) {
      const row = parseInteractionRow(entry);
      if (row) interactions.push(row);
      if (interactions.length >= MAX_INTERACTION_ROWS) break;
    }
  }
  const noListedInteraction = output.noListedInteraction === true;
  const absenceNotice = text(output.absenceNotice) ?? "";
  // Without the server-rendered absence notice, "not listed" would read as a
  // clearance. Drop the lookup instead of presenting that inference.
  if (interactions.length === 0 && (!noListedInteraction || !absenceNotice)) return null;
  return {
    a,
    b: text(output.b),
    interactions,
    total: Math.max(interactions.length, 1, count(output.total, interactions.length)),
    truncated: output.truncated === true,
    disclaimer,
    absenceNotice,
    noListedInteraction,
  };
}

function excerptOf(content: string): { excerpt: string; truncated: boolean } {
  if (content.length <= EXCERPT_LENGTH) return { excerpt: content, truncated: false };
  return { excerpt: `${content.slice(0, EXCERPT_LENGTH).trimEnd()}…`, truncated: true };
}

/**
 * Read the validated graph path a reasoning tool returned.
 *
 * The harness parser already enforced the path shape; this projection is the
 * second, tolerant reader for the presentation layer. A malformed entry is
 * skipped instead of throwing, because losing one edge must not blank the
 * documents and steps of the same turn.
 */
function relationsFromReasoning(output: Record<string, unknown>): AgentEvidenceRelation[] {
  const path = asRecord(output.path);
  if (!path) return [];
  const labels = new Map<string, string>();
  if (Array.isArray(path.nodes)) {
    for (const entry of path.nodes) {
      const node = asRecord(entry);
      const id = text(node?.id);
      const label = text(node?.label);
      if (id && label) labels.set(id, label);
    }
  }
  if (!Array.isArray(path.relations)) return [];
  const relations: AgentEvidenceRelation[] = [];
  for (const entry of path.relations) {
    const relation = asRecord(entry);
    if (!relation) continue;
    const type = text(relation.type);
    const from = text(relation.from);
    const to = text(relation.to);
    if (!type || !from || !to) continue;
    const direction =
      relation.direction === "forward" || relation.direction === "reverse"
        ? relation.direction
        : null;
    relations.push({
      key: `graph:${type}:${from}:${to}`,
      kind: "graph_edge",
      type,
      from,
      to,
      fromLabel: text(relation.fromLabel) ?? labels.get(from) ?? from,
      toLabel: text(relation.toLabel) ?? labels.get(to) ?? to,
      direction,
      sourceName: null,
      chunkId: null,
      detail: null,
    });
  }
  return relations;
}

/** One relation per deterministic interaction row. */
function relationsFromInteractions(
  lookups: readonly AgentEvidenceInteractionLookup[],
): AgentEvidenceRelation[] {
  const relations: AgentEvidenceRelation[] = [];
  for (const lookup of lookups) {
    for (const row of lookup.interactions) {
      relations.push({
        key: `interaction:${row.pairKey}:${row.severity}`,
        kind: "interaction",
        type: row.severity,
        from: row.a,
        to: row.b,
        fromLabel: row.a,
        toLabel: row.b,
        direction: null,
        sourceName: row.sourceId,
        chunkId: null,
        detail: row.riskText,
      });
    }
  }
  return relations;
}

/**
 * One relation from each flagged passage to the source retained for the overlap.
 *
 * A same-level tie retains no source, so it contributes no relation: pointing
 * every tied passage at one of them would invent the winner the precedence
 * rule deliberately did not choose.
 */
function relationsFromConflicts(
  conflicts: readonly AgentEvidenceConflict[],
): AgentEvidenceRelation[] {
  const relations: AgentEvidenceRelation[] = [];
  for (const conflict of conflicts) {
    if (conflict.preferredChunkId === null) continue;
    const preferred =
      conflict.entries.find((entry) => entry.chunkId === conflict.preferredChunkId) ??
      conflict.entries[0];
    if (!preferred) continue;
    for (const entry of conflict.entries) {
      if (entry.chunkId === preferred.chunkId) continue;
      const detail =
        conflict.numericDivergence.length > 0
          ? conflict.numericDivergence.join("; ")
          : conflict.sectionCodes.length > 0
            ? conflict.sectionCodes.join(", ")
            : null;
      relations.push({
        key: `overlap:${conflict.key}:${entry.chunkId}`,
        kind: "source_overlap",
        type: conflict.conflictType,
        from: entry.sourceName,
        to: preferred.sourceName,
        fromLabel: entry.sourceName,
        toLabel: preferred.sourceName,
        direction: null,
        sourceName: entry.sourceName,
        chunkId: entry.chunkId,
        detail,
      });
    }
  }
  return relations;
}

/** Keep the first occurrence of every key and bound the list. */
function mergeRelations(...groups: readonly AgentEvidenceRelation[][]): AgentEvidenceRelation[] {
  const seen = new Set<string>();
  const merged: AgentEvidenceRelation[] = [];
  for (const group of groups) {
    for (const relation of group) {
      if (seen.has(relation.key)) continue;
      seen.add(relation.key);
      merged.push(relation);
      if (merged.length >= MAX_RELATIONS) return merged;
    }
  }
  return merged;
}

/**
 * The numbers an answer may state: the passages it cites, deterministic
 * lookups, and the question.
 *
 * A passage the answer did not cite is not evidence for it. Including every
 * retrieved passage would let a number taken from an unused document pass as
 * grounded, which is exactly the defect the cited-passage rule exists to stop.
 */
function allowedNumbers(
  chunks: readonly ParsedChunk[],
  cited: ReadonlySet<string>,
  question: string | null,
  registries: readonly AgentEvidenceRegistryLookup[],
  interactions: readonly AgentEvidenceInteractionLookup[],
  reasoningTexts: readonly string[] = [],
): Set<string> {
  const texts: string[] = [];
  for (const chunk of chunks) {
    if (!cited.has(chunk.chunkId)) continue;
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
  for (const lookup of registries) {
    texts.push(lookup.query, lookup.disclaimer, lookup.kind);
    for (const product of lookup.products) {
      texts.push(
        product.registrationNumber,
        product.brand,
        product.dci ?? "",
        product.dciCode ?? "",
        product.form ?? "",
        product.dosage ?? "",
        product.pack ?? "",
        product.schedule ?? "",
        product.holder ?? "",
        product.holderCountry ?? "",
        product.productType ?? "",
        product.registrationStatus,
        product.withdrawalDate ?? "",
        product.withdrawalReason ?? "",
        product.shelfLife ?? "",
      );
    }
  }
  for (const lookup of interactions) {
    texts.push(lookup.a, lookup.b ?? "", lookup.disclaimer, lookup.absenceNotice);
    for (const row of lookup.interactions) {
      texts.push(
        row.severity,
        row.riskText ?? "",
        row.edition,
        row.sourceId,
        row.a,
        row.b,
        ...row.severityLabels,
        ...row.sourcePages.map(String),
      );
    }
  }
  // A validated reasoning answer already passed its own numeric check
  // against the graph bundle, so the numbers it states are deterministic
  // evidence here too — the same allowance the harness guard makes.
  texts.push(...reasoningTexts);
  if (question) texts.push(question);
  return numericClaimSet(texts);
}

/** The numbers-bearing text of validated reasoning outputs. */
function reasoningTextsFrom(outputs: readonly Record<string, unknown>[]): string[] {
  const texts: string[] = [];
  for (const output of outputs) {
    const answer = text(output.answer);
    if (answer) texts.push(answer);
    const explanation = text(output.explanation);
    if (explanation) texts.push(explanation);
    texts.push(...stringList(output.limitations), ...stringList(output.sourceUrls));
    if (Array.isArray(output.citations)) {
      for (const entry of output.citations) {
        const label = text(asRecord(entry)?.label);
        if (label) texts.push(label);
      }
    }
  }
  return texts;
}

/**
 * Cited chunks whose stamp the answer did not reproduce verbatim. The stamp
 * is required literal text next to the citation, `published unknown`
 * included; a stamp the wire never stated (the source-name fallback in
 * `parseChunk`) is still the stamp the reader was shown for that passage.
 */
function missingStampsFor(
  answerText: string,
  chunks: readonly ParsedChunk[],
  cited: ReadonlySet<string>,
): string[] {
  const missing: string[] = [];
  for (const chunk of chunks) {
    if (!cited.has(chunk.chunkId)) continue;
    const stamp = chunk.citationStamp.trim();
    if (stamp.length === 0) continue;
    if (!answerText.includes(stamp) && !missing.includes(chunk.chunkId)) {
      missing.push(chunk.chunkId);
    }
  }
  return missing;
}

/** The non-search tool outputs of one turn, already validated by their adapters. */
export interface AgentEvidenceToolOutputs {
  readonly registries?: readonly Record<string, unknown>[];
  readonly interactions?: readonly Record<string, unknown>[];
  readonly reasoning?: readonly Record<string, unknown>[];
}

/**
 * Project the corpus searches of one turn into evidence.
 *
 * Returns null when the turn used none of the evidence tools, so a
 * graph-reasoning answer keeps its own source list instead of an empty panel. A
 * search that returned zero passages still produces evidence: "the corpus was
 * searched and found nothing" is a different fact from "no search happened".
 * Register and interaction lookups are deterministic rows, so they produce an
 * evidence panel even when the turn never searched the corpus.
 */
export function agentEvidenceFromOutputs(
  outputs: readonly Record<string, unknown>[],
  answerText: string,
  question: string | null,
  tools: AgentEvidenceToolOutputs = {},
): AgentEvidence | null {
  const registries: AgentEvidenceRegistryLookup[] = [];
  const seenRegistry = new Set<string>();
  for (const output of tools.registries ?? []) {
    const lookup = parseRegistryLookup(output);
    if (!lookup) continue;
    const key = `${lookup.kind}\u0000${lookup.query}`;
    if (seenRegistry.has(key)) continue;
    seenRegistry.add(key);
    registries.push(lookup);
    if (registries.length >= MAX_REGISTRY_LOOKUPS) break;
  }

  const interactionLookups: AgentEvidenceInteractionLookup[] = [];
  const seenInteraction = new Set<string>();
  for (const output of tools.interactions ?? []) {
    const lookup = parseInteractionLookup(output);
    if (!lookup) continue;
    const key = `${lookup.a}\u0000${lookup.b ?? ""}`;
    if (seenInteraction.has(key)) continue;
    seenInteraction.add(key);
    interactionLookups.push(lookup);
    if (interactionLookups.length >= MAX_INTERACTION_LOOKUPS) break;
  }

  const reasoningRelations = (tools.reasoning ?? []).flatMap(relationsFromReasoning);
  const interactionRelations = relationsFromInteractions(interactionLookups);

  if (outputs.length === 0 && registries.length === 0 && interactionLookups.length === 0) {
    // No tool ran, but an answer that cites a corpus-shaped id is still making
    // a grounding claim we can check: nothing was retrieved, so the id cannot
    // have come from a search. A validated graph path is evidence even when no
    // corpus search ran, so it keeps the trace's relation list alive.
    const orphaned = validateCitations(answerText, []);
    const relations = mergeRelations(reasoningRelations);
    // The numeric check is always on, here as in the harness guard: with no
    // retrieved passage, only the question and a validated reasoning answer
    // can ground a significant number. An invented dose in a no-search
    // answer is therefore reported, not silently passed with an empty list.
    const unsupportedNumbers = unsupportedNumericClaims(
      stripCitationReferences(answerText),
      numericClaimSet([question ?? "", ...reasoningTextsFrom(tools.reasoning ?? [])]),
    );
    if (
      orphaned.unknown.length === 0 &&
      relations.length === 0 &&
      unsupportedNumbers.length === 0
    ) {
      return null;
    }
    return {
      searchCount: 0,
      graphBuildId: null,
      thesaurusEdition: null,
      documents: [],
      conflicts: [],
      citedChunkIds: [],
      unknownCitations: orphaned.unknown,
      unsupportedNumbers,
      missingStamps: [],
      registryLookups: [],
      interactionLookups: [],
      relations,
    };
  }

  const byChunkId = new Map<string, { chunk: ParsedChunk; searchIndex: number; rank: number }>();
  outputs.forEach((output, searchIndex) => {
    if (!Array.isArray(output.chunks)) return;
    output.chunks.forEach((entry, rank) => {
      const chunk = parseChunk(entry);
      if (chunk && !byChunkId.has(chunk.chunkId)) {
        byChunkId.set(chunk.chunkId, { chunk, searchIndex, rank });
      }
    });
  });
  const entries = [...byChunkId.values()];
  const chunks = entries.map((entry) => entry.chunk);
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
  const buildIds = new Set<string>();
  for (const output of outputs) {
    const buildId = text(asRecord(output.diagnostics)?.graphBuildId);
    if (buildId) buildIds.add(buildId);
  }
  const graphBuildId = buildIds.size === 1 ? ([...buildIds][0] ?? null) : null;
  const thesaurusEdition =
    interactionLookups.flatMap((lookup) => lookup.interactions.map((row) => row.edition))[0] ??
    null;

  const documents: AgentEvidenceDocument[] = entries
    .map(({ chunk, searchIndex, rank }) => {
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
        searchIndex,
        rank,
      };
    })
    // A cited passage is what the reader is being asked to verify, so cited
    // documents come first; the rest stay visible as retrieved-but-unused.
    // Inside each group the retrieval order is kept: the order of the searches
    // in the turn, then the rank each search returned. The panel is evidence,
    // not a relevance list, but it must not shuffle the ranking it reports.
    .sort(
      (left, right) =>
        Number(right.cited) - Number(left.cited) ||
        left.searchIndex - right.searchIndex ||
        left.rank - right.rank,
    )
    .slice(0, MAX_DOCUMENTS);

  return {
    searchCount: outputs.length,
    graphBuildId,
    thesaurusEdition,
    documents,
    conflicts: conflicts.slice(0, MAX_CONFLICTS),
    citedChunkIds: validation.citedChunkIds,
    unknownCitations: validation.unknown,
    unsupportedNumbers: unsupportedNumericClaims(
      stripCitationReferences(answerText),
      allowedNumbers(
        chunks,
        cited,
        question,
        registries,
        interactionLookups,
        reasoningTextsFrom(tools.reasoning ?? []),
      ),
    ),
    missingStamps: missingStampsFor(answerText, chunks, cited),
    registryLookups: registries,
    interactionLookups,
    relations: mergeRelations(
      reasoningRelations,
      interactionRelations,
      relationsFromConflicts(conflicts),
    ),
  };
}

/** Map the wire overlaps of a turn that has no evidence projection. */
export function agentEvidenceConflicts(value: unknown): AgentEvidenceConflict[] {
  return parseConflicts(value);
}

/** True when the answer carries a finding the reader must not overlook. */
export function evidenceHasBlock(evidence: AgentEvidence | null): boolean {
  return (
    evidence !== null &&
    (evidence.unknownCitations.length > 0 ||
      evidence.unsupportedNumbers.length > 0 ||
      (evidence.missingStamps?.length ?? 0) > 0)
  );
}

/**
 * The withheld-answer placeholder copy, shared by every surface that must
 * replace a blocked answer body with a notice (chat, share snapshots, forks).
 *
 * The web and mobile apps keep their own feature-local tables (`answer-
 * withheld-copy.ts` in each app, pre-existing duplication); this contracts
 * copy exists so the server can mint the same placeholder without importing
 * an app. The strings must stay identical to the app tables.
 */
export const ANSWER_WITHHELD_COPY: Readonly<Record<"en" | "fr" | "ar", string>> = {
  en: "This answer is withheld because it is not grounded in the retrieved evidence. Its text is not shown.",
  fr: "Cette réponse est retenue car elle ne s'appuie pas sur les preuves récupérées. Son texte n'est pas affiché.",
  ar: "تم حجب هذه الإجابة لأنها غير مسندة بالأدلة المسترجعة. لا يُعرض نصها.",
};

/** The copy for a locale such as `fr`, `fr-FR` or `ar-EG`; English is the fallback. */
export function answerWithheldCopy(locale: string): string {
  const language = locale.slice(0, 2).toLowerCase();
  return language === "fr" || language === "ar"
    ? ANSWER_WITHHELD_COPY[language]
    : ANSWER_WITHHELD_COPY.en;
}

function prescriptionRankOf(row: Record<string, unknown>): number {
  return typeof row.severityRank === "number" ? row.severityRank : 5;
}

/**
 * Project prescription-review outputs onto the interaction-lookup shape the
 * shared evidence model reads. This is the same projection the web and
 * mobile evidence adapters apply before calling `agentEvidenceFromOutputs`;
 * it lives here so a server-side derivation (for example share creation)
 * reaches the same block verdict without importing an app.
 */
export function prescriptionInteractionOutputs(
  outputs: readonly Record<string, unknown>[],
): Record<string, unknown>[] {
  const lookups: Record<string, unknown>[] = [];
  for (const output of outputs) {
    if (output.ok !== true) continue;
    const disclaimer = text(output.disclaimer) ?? "";
    const absenceNotice = text(output.absenceNotice) ?? "";

    const alertsByPair = new Map<number, Record<string, unknown>[]>();
    for (const raw of Array.isArray(output.alerts) ? output.alerts : []) {
      const alert = agentToolOutput(raw);
      if (!alert || typeof alert.pairIndex !== "number") continue;
      const row = {
        pairKey: text(alert.pairKey),
        a: text(alert.aLabel),
        b: text(alert.bLabel),
        severity: text(alert.severity),
        severityRank: alert.severityRank,
        severityLabels: Array.isArray(alert.severityLabels)
          ? alert.severityLabels.filter((value): value is string => typeof value === "string")
          : [],
        riskText: text(alert.passage),
        sourcePages: pageList(alert.sourcePages),
        sourceId: text(alert.sourceId),
        sourceUrl: text(alert.sourceUrl),
        edition: text(alert.edition),
      };
      const rows = alertsByPair.get(alert.pairIndex) ?? [];
      rows.push(row);
      alertsByPair.set(alert.pairIndex, rows);
    }

    for (const raw of Array.isArray(output.pairs) ? output.pairs : []) {
      const pair = agentToolOutput(raw);
      if (!pair) continue;
      const index = typeof pair.index === "number" ? pair.index : -1;
      const a = text(pair.thesaurusA);
      const b = text(pair.thesaurusB);
      if (!a || !b) continue;
      const rows = (alertsByPair.get(index) ?? []).sort(
        (left, right) => prescriptionRankOf(left) - prescriptionRankOf(right),
      );
      const noListedInteraction = pair.noListedInteraction === true;
      if (rows.length === 0 && !noListedInteraction) continue;
      lookups.push({
        a,
        b,
        interactions: rows.slice(0, 8),
        total: typeof pair.total === "number" ? pair.total : rows.length,
        truncated: pair.truncated === true,
        disclaimer,
        absenceNotice,
        noListedInteraction: rows.length === 0,
      });
    }
  }
  return lookups.sort(
    (left, right) =>
      Number((left.interactions as unknown[]).length === 0) -
      Number((right.interactions as unknown[]).length === 0),
  );
}

/** The completed tool outputs of one turn, grouped the way the surfaces group them. */
export interface AgentTurnEvidenceOutputs {
  readonly searchOutputs?: readonly Record<string, unknown>[];
  readonly registryOutputs?: readonly Record<string, unknown>[];
  readonly interactionOutputs?: readonly Record<string, unknown>[];
  readonly prescriptionOutputs?: readonly Record<string, unknown>[];
  readonly reasoningOutputs?: readonly Record<string, unknown>[];
}

/**
 * True when one answer is blocked by its turn's evidence, derived exactly as
 * the chat surfaces derive it (`agentEvidenceFromOutputs` + `evidenceHasBlock`,
 * prescription reviews projected first). Server callers (share creation,
 * forks, legacy-share reads) use this so their verdict cannot drift from the
 * answer the owner saw.
 */
export function agentEvidenceHasBlock(input: {
  readonly outputs: AgentTurnEvidenceOutputs;
  readonly answerText: string;
  readonly question?: string | null;
}): boolean {
  const { outputs } = input;
  return evidenceHasBlock(
    agentEvidenceFromOutputs(
      outputs.searchOutputs ?? [],
      input.answerText,
      input.question ?? null,
      {
        registries: outputs.registryOutputs ?? [],
        interactions: [
          ...(outputs.interactionOutputs ?? []),
          ...prescriptionInteractionOutputs(outputs.prescriptionOutputs ?? []),
        ],
        reasoning: outputs.reasoningOutputs ?? [],
      },
    ),
  );
}
