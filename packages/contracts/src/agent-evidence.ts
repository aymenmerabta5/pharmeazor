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
  readonly preferredChunkId: string;
  readonly preferredSourceName: string;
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

/** One relation from each flagged passage to the source retained for the overlap. */
function relationsFromConflicts(
  conflicts: readonly AgentEvidenceConflict[],
): AgentEvidenceRelation[] {
  const relations: AgentEvidenceRelation[] = [];
  for (const conflict of conflicts) {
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
  if (question) texts.push(question);
  return numericClaimSet(texts);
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
    if (orphaned.unknown.length === 0 && relations.length === 0) return null;
    return {
      searchCount: 0,
      graphBuildId: null,
      thesaurusEdition: null,
      documents: [],
      conflicts: [],
      citedChunkIds: [],
      unknownCitations: orphaned.unknown,
      unsupportedNumbers: [],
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
      allowedNumbers(chunks, cited, question, registries, interactionLookups),
    ),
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
    (evidence.unknownCitations.length > 0 || evidence.unsupportedNumbers.length > 0)
  );
}
