/**
 * The deterministic UI spec a medicine answer is composed from.
 *
 * The model writes prose; it never writes layout. This module turns an answer
 * that already passed the citation and numeric gates into a closed tree of
 * semantic blocks, and it validates that tree again before a surface renders
 * it. A block is a statement about the answer - a section, an interaction
 * alert, a register identity, a source list - never a generic HTML or Markdown
 * escape hatch, so an injected string stays data inside a block. An answer
 * that failed those gates composes its grounding alert and a withheld
 * placeholder in place of every model-authored body: no section body, source
 * line or limit text from the model is ever presented as fact.
 *
 * The catalog description is renderer-neutral: the web surface builds it with
 * `@json-render/react` and the mobile surface with
 * `@json-render/react-native`, both from this single definition. json-render
 * renders the tree; the citation, numeric and authority rules stay in code.
 */

import { z } from "zod";
import type {
  AgentEvidence,
  AgentEvidenceConflict,
  AgentEvidenceDocument,
  AgentEvidenceInteractionLookup,
  AgentEvidenceRegistryLookup,
} from "./agent-evidence";
import { evidenceHasBlock } from "./agent-evidence";

export const AGENT_UI_BLOCK_TYPES = [
  "AnswerStack",
  "AnswerSection",
  "GroundingAlert",
  "WithheldNotice",
  "InteractionAlert",
  "InteractionAbsence",
  "MedicineIdentity",
  "SourceConflictList",
  "SourceList",
  "SourceGapNotice",
  "LimitNotice",
] as const;

export type AgentUiBlockType = (typeof AGENT_UI_BLOCK_TYPES)[number];

export interface AgentUiElement {
  readonly type: AgentUiBlockType;
  readonly props: Record<string, unknown>;
  readonly children: string[];
}

/**
 * Structurally compatible with json-render's flat `Spec`; kept here so the
 * builder and its validator share one shape without importing a renderer.
 */
export interface AgentUiSpec {
  readonly root: string;
  readonly elements: Record<string, AgentUiElement>;
}

export type AgentUiSectionKey = "answer" | "explanation" | "limits" | "body" | "sources";

/** One link an answer cites, extracted without inventing provenance. */
export interface AgentAnswerLink {
  readonly label: string;
  readonly url: string;
  readonly host: string;
}

export interface AgentAnswerSpecInput {
  readonly text: string;
  readonly evidence: AgentEvidence | null;
  /** Links the answer itself cites, when it has no retrieval evidence. */
  readonly links?: readonly AgentAnswerLink[];
  /** Measured overlaps when the turn has no evidence projection. */
  readonly conflicts?: readonly AgentEvidenceConflict[];
  /** The answer is still arriving; only the last section animates. */
  readonly streaming?: boolean;
}

/* -------------------------------------------------------------------------- */
/* Catalog                                                                    */
/* -------------------------------------------------------------------------- */

const documentSchema = z.object({
  chunkId: z.string().min(1).max(400),
  title: z.string().max(400),
  sectionHeading: z.string().max(400),
  sourceId: z.string().max(200),
  sourceName: z.string().min(1).max(300),
  sourceUrl: z.string().max(2000).nullable(),
  authorityLevel: z.number().int().min(0).max(99),
  authorityLabel: z.string().min(1).max(200),
  authorityOfficial: z.boolean(),
  publicationDate: z.string().max(40).nullable(),
  collectedAt: z.string().max(64).nullable(),
  citationStamp: z.string().min(1).max(600),
  excerpt: z.string().min(1).max(2000),
  content: z.string().min(1).max(24000),
  excerptTruncated: z.boolean(),
  cited: z.boolean(),
  searchIndex: z.number().int().min(0),
  rank: z.number().int().min(0),
});

const conflictEntrySchema = z.object({
  chunkId: z.string().min(1).max(400),
  sourceName: z.string().min(1).max(300),
  authorityLevel: z.number().int().min(0).max(99),
  authorityLabel: z.string().min(1).max(200),
});

const conflictSchema = z.object({
  key: z.string().min(1).max(1200),
  medicineIds: z.array(z.string().max(200)).max(12),
  sectionCodes: z.array(z.string().max(80)).max(12),
  conflictType: z.enum(["authority", "complementary", "freshness", "numeric", "opinion"]),
  entries: z.array(conflictEntrySchema).min(2).max(8),
  // Null on a same-level tie: no chunk is preferred and none may be invented.
  // The tie fields default so a spec built before they existed still validates.
  preferredChunkId: z.string().min(1).max(400).nullable(),
  preferredSourceName: z.string().min(1).max(300).nullable(),
  sameLevelTie: z.boolean().default(false),
  tiedChunkIds: z.array(z.string().min(1).max(400)).max(8).default([]),
  preferredAuthorityLevel: z.number().int().min(0).max(99),
  numericDivergence: z.array(z.string().max(120)).max(12),
  numbersCompared: z.boolean(),
});

const interactionRowSchema = z.object({
  pairKey: z.string().min(1).max(400),
  a: z.string().min(1).max(200),
  b: z.string().min(1).max(200),
  severity: z.string().min(1).max(200),
  severityRank: z.number().int().min(1).max(4),
  severityLabels: z.array(z.string().max(200)).max(8),
  riskText: z.string().max(4000).nullable(),
  sourcePages: z.array(z.number().int().positive()).max(50),
  sourceId: z.string().min(1).max(200),
  sourceUrl: z.string().max(2000),
  edition: z.string().min(1).max(200),
});

const registryProductSchema = z.object({
  registrationNumber: z.string().min(1).max(200),
  brand: z.string().min(1).max(300),
  dci: z.string().max(300).nullable(),
  dciCode: z.string().max(120).nullable(),
  form: z.string().max(200).nullable(),
  dosage: z.string().max(200).nullable(),
  pack: z.string().max(300).nullable(),
  schedule: z.string().max(120).nullable(),
  holder: z.string().max(300).nullable(),
  holderCountry: z.string().max(120).nullable(),
  productType: z.string().max(40).nullable(),
  registrationStatus: z.string().min(1).max(40),
  withdrawalDate: z.string().max(40).nullable(),
  withdrawalReason: z.string().max(1000).nullable(),
  shelfLife: z.string().max(120).nullable(),
  isCombination: z.boolean(),
  inScope: z.boolean(),
});

/**
 * The catalog every surface must implement. Component names and prop shapes
 * are the product contract; the rendering technology is the app's choice.
 */
export const AGENT_UI_CATALOG = {
  components: {
    AnswerStack: {
      props: z.object({}),
      slots: ["default"],
      description: "Vertical composition of the answer blocks, in reading order.",
    },
    AnswerSection: {
      props: z.object({
        section: z.enum(["answer", "explanation", "limits", "body", "sources"]),
        body: z.string().min(1).max(24000),
        streaming: z.boolean(),
      }),
      slots: [],
      description: "One imposed answer part: (a), (b), (d), or unstructured body text.",
    },
    GroundingAlert: {
      props: z.object({
        unknownCitations: z.array(z.string().max(400)).max(24),
        unsupportedNumbers: z.array(z.string().max(120)).max(24),
      }),
      slots: [],
      description: "The answer cites or states something the retrieved evidence does not contain.",
    },
    WithheldNotice: {
      props: z.object({}),
      slots: [],
      description:
        "The answer body is withheld because it is not grounded; no answer section is shown.",
    },
    InteractionAlert: {
      props: z.object({
        a: z.string().min(1).max(200),
        b: z.string().max(200).nullable(),
        interactions: z.array(interactionRowSchema).min(1).max(8),
        total: z.number().int().min(1),
        truncated: z.boolean(),
        disclaimer: z.string().min(1).max(2000),
        absenceNotice: z.string().max(2000),
      }),
      slots: [],
      description: "ANSM Thesaurus rows: level, rank, risk text, edition and disclaimer.",
    },
    InteractionAbsence: {
      props: z.object({
        a: z.string().min(1).max(200),
        b: z.string().max(200).nullable(),
        absenceNotice: z.string().min(1).max(2000),
        disclaimer: z.string().min(1).max(2000),
      }),
      slots: [],
      description: "The Thesaurus lists no interaction; absence is never presented as safety.",
    },
    MedicineIdentity: {
      props: z.object({
        query: z.string().max(300),
        products: z.array(registryProductSchema).min(1).max(8),
        total: z.number().int().min(0),
        truncated: z.boolean(),
        disclaimer: z.string().min(1).max(2000),
      }),
      slots: [],
      description: "Register rows: status, schedule, holder, registration number and withdrawal.",
    },
    SourceConflictList: {
      props: z.object({ conflicts: z.array(conflictSchema).min(1).max(8) }),
      slots: [],
      description: "Measured overlaps between retrieved passages and the rule that resolved them.",
    },
    SourceList: {
      props: z.object({
        documents: z.array(documentSchema).max(24),
        links: z
          .array(
            z.object({
              label: z.string().min(1).max(300),
              url: z.string().min(1).max(2000),
              host: z.string().max(300),
            }),
          )
          .max(8),
        graphBuildId: z.string().max(128).nullable(),
        thesaurusEdition: z.string().max(64).nullable(),
      }),
      slots: [],
      description: "Retrieved passages and cited links, with their citation state.",
    },
    SourceGapNotice: {
      props: z.object({
        unknownCitations: z.array(z.string().max(400)).max(24),
        searched: z.boolean(),
      }),
      slots: [],
      description: "No retrieved source backs the answer, or it cites an unretrieved passage.",
    },
    LimitNotice: {
      props: z.object({}),
      slots: [],
      description: "The standing patient-context and decision-ownership notice.",
    },
  },
  // This product has no renderer actions: every block is static presentation.
  actions: {},
};

/* -------------------------------------------------------------------------- */
/* Answer parsing                                                             */
/* -------------------------------------------------------------------------- */

export type AgentAnswerLetter = "a" | "b" | "c" | "d";

export interface ParsedAgentAnswer {
  /** Text before the first imposed marker; never discarded. */
  readonly preamble: string;
  readonly sections: ReadonlyMap<AgentAnswerLetter, string>;
}

function markerOf(line: string): { letter: AgentAnswerLetter; rest: string } | null {
  const bold = line.match(/^\s*\*\*\s*\(([a-dA-D])\)(.*)$/);
  if (bold) {
    const letter = (bold[1] ?? "").toLowerCase() as AgentAnswerLetter;
    const remainder = bold[2] ?? "";
    const close = remainder.indexOf("**");
    const rest = close >= 0 ? remainder.slice(close + 2) : remainder;
    return { letter, rest: rest.trimStart() };
  }
  const plain = line.match(/^\s*\(([a-dA-D])\)(?=[\s.:–—-])(.*)$/);
  if (plain) {
    const letter = (plain[1] ?? "").toLowerCase() as AgentAnswerLetter;
    return { letter, rest: (plain[2] ?? "").replace(/^[\s.:–—-]+/, "") };
  }
  return null;
}

/**
 * Split the imposed (a)-(d) answer into its parts.
 *
 * The labels are localized, so only the ordinal survives: the surface supplies
 * its own translated heading. Duplicate markers append instead of overwriting,
 * and text before the first marker is kept as preamble.
 */
export function parseAgentAnswer(text: string): ParsedAgentAnswer {
  const sections = new Map<AgentAnswerLetter, string>();
  const preamble: string[] = [];
  let current: AgentAnswerLetter | null = null;
  let body: string[] = [];

  const flush = (): void => {
    if (!current) return;
    const joined = body.join("\n").trim();
    if (!joined) return;
    const previous = sections.get(current);
    sections.set(current, previous ? `${previous}\n\n${joined}` : joined);
  };

  for (const line of text.split(/\r?\n/)) {
    const marker = markerOf(line);
    if (marker) {
      flush();
      current = marker.letter;
      body = marker.rest ? [marker.rest] : [];
      continue;
    }
    if (current) body.push(line);
    else preamble.push(line);
  }
  flush();

  return { preamble: preamble.join("\n").trim(), sections };
}

const IMPOSED_ANSWER_LETTERS = ["a", "b", "c", "d"] as const;

/**
 * The imposed (a)-(d) parts an answer is missing.
 *
 * The brief fixes four parts on every answer: (a) short answer, (b)
 * explanation, (c) sources with authority and collection date, (d) confidence
 * and limits. The labels are localized but the letters are not, so this reads
 * the parsed ordinals. A part present but empty counts as missing, because an
 * empty (c) is not a source list.
 */
export function missingImposedSections(text: string): AgentAnswerLetter[] {
  const parsed = parseAgentAnswer(text);
  return IMPOSED_ANSWER_LETTERS.filter((letter) => {
    const body = parsed.sections.get(letter);
    return !body || body.trim().length === 0;
  });
}

const markdownLinkPattern = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
const bareUrlPattern = /https?:\/\/[^\s<>()"']+/g;

function sourceHost(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Extract the links an answer cites, without inventing provenance. */
export function extractAnswerLinks(text: string, limit = 8): AgentAnswerLink[] {
  // A URL shown as a code sample is not a citation.
  const prose = text.replace(/(```|~~~)[\s\S]*?\1/g, "").replace(/`[^`\n]*`/g, "");
  const links = new Map<string, AgentAnswerLink>();
  for (const match of prose.matchAll(markdownLinkPattern)) {
    const url = match[2];
    if (!url || links.has(url)) continue;
    const label = match[1]?.trim() || sourceHost(url);
    links.set(url, { label, url, host: sourceHost(url) });
  }
  for (const url of prose.match(bareUrlPattern) ?? []) {
    if (links.has(url)) continue;
    links.set(url, { label: sourceHost(url), url, host: sourceHost(url) });
  }
  return [...links.values()].slice(0, limit);
}

/* -------------------------------------------------------------------------- */
/* Builder                                                                    */
/* -------------------------------------------------------------------------- */

const SECTION_KEYS: Readonly<Record<AgentAnswerLetter, AgentUiSectionKey>> = {
  a: "answer",
  b: "explanation",
  c: "sources",
  d: "limits",
};

function interactionProps(lookup: AgentEvidenceInteractionLookup): Record<string, unknown> {
  return {
    a: lookup.a,
    b: lookup.b,
    interactions: lookup.interactions.map((row) => ({
      pairKey: row.pairKey,
      a: row.a,
      b: row.b,
      severity: row.severity,
      severityRank: row.severityRank,
      severityLabels: row.severityLabels,
      riskText: row.riskText,
      sourcePages: [...row.sourcePages],
      sourceId: row.sourceId,
      sourceUrl: row.sourceUrl,
      edition: row.edition,
    })),
    total: lookup.total,
    truncated: lookup.truncated,
    disclaimer: lookup.disclaimer,
    absenceNotice: lookup.absenceNotice,
  };
}

function identityProps(lookup: AgentEvidenceRegistryLookup): Record<string, unknown> {
  return {
    query: lookup.query,
    products: lookup.products.map((product) => ({
      registrationNumber: product.registrationNumber,
      brand: product.brand,
      dci: product.dci,
      dciCode: product.dciCode,
      form: product.form,
      dosage: product.dosage,
      pack: product.pack,
      schedule: product.schedule,
      holder: product.holder,
      holderCountry: product.holderCountry,
      productType: product.productType,
      registrationStatus: product.registrationStatus,
      withdrawalDate: product.withdrawalDate,
      withdrawalReason: product.withdrawalReason,
      shelfLife: product.shelfLife,
      isCombination: product.isCombination,
      inScope: product.inScope,
    })),
    total: lookup.total,
    truncated: lookup.truncated,
    disclaimer: lookup.disclaimer,
  };
}

/**
 * Compose one answer spec from validated data.
 *
 * Every element is derived from the answer text, the evidence projection or
 * the tool rows. Nothing here reads a model-authored layout, and a turn with
 * no text and no evidence produces no spec at all.
 */
export function buildAgentAnswerSpec(input: AgentAnswerSpecInput): AgentUiSpec | null {
  const text = input.text.trim();
  if (!text) return null;

  const parsed = parseAgentAnswer(text);
  const elements: Record<string, AgentUiElement> = {};
  const children: string[] = [];
  const add = (key: string, type: AgentUiBlockType, props: Record<string, unknown>): void => {
    if (elements[key]) return;
    elements[key] = { type, props, children: [] };
    children.push(key);
  };

  const evidence = input.evidence;
  const streaming = input.streaming === true;
  // A blocked answer is never shown as fact: the alert explains the defect and
  // a withheld placeholder replaces every model-authored body (preamble and
  // the (a)-(d) sections, including the model's own source lines). Blocks that
  // carry no model prose - an interaction or register tool row - still render,
  // exactly as the safety fallback below keeps them.
  const blocked = evidence !== null && evidenceHasBlock(evidence);

  if (blocked) {
    add("grounding", "GroundingAlert", {
      unknownCitations: [...evidence.unknownCitations],
      unsupportedNumbers: [...evidence.unsupportedNumbers],
    });
    add("withheld", "WithheldNotice", {});
  }

  if (!blocked && parsed.preamble) {
    add("section-body", "AnswerSection", {
      section: "body",
      body: parsed.preamble,
      streaming,
    });
  }

  if (!blocked) {
    for (const letter of ["a", "b"] as const) {
      const body = parsed.sections.get(letter);
      if (!body) continue;
      add(`section-${letter}`, "AnswerSection", {
        section: SECTION_KEYS[letter],
        body,
        streaming,
      });
    }
  }

  for (const [index, lookup] of (evidence?.interactionLookups ?? []).entries()) {
    if (lookup.interactions.length > 0) {
      add(`interaction-${index}`, "InteractionAlert", interactionProps(lookup));
      continue;
    }
    if (lookup.noListedInteraction && lookup.absenceNotice) {
      add(`interaction-absence-${index}`, "InteractionAbsence", {
        a: lookup.a,
        b: lookup.b,
        absenceNotice: lookup.absenceNotice,
        disclaimer: lookup.disclaimer,
      });
    }
  }

  for (const [index, lookup] of (evidence?.registryLookups ?? []).entries()) {
    if (lookup.products.length === 0) continue;
    add(`identity-${index}`, "MedicineIdentity", identityProps(lookup));
  }

  const conflicts = evidence?.conflicts ?? input.conflicts ?? [];
  if (!blocked && conflicts.length > 0) {
    add("conflicts", "SourceConflictList", {
      conflicts: conflicts.map((conflict) => ({
        key: conflict.key,
        medicineIds: [...conflict.medicineIds],
        sectionCodes: [...conflict.sectionCodes],
        conflictType: conflict.conflictType,
        entries: conflict.entries.map((entry) => ({
          chunkId: entry.chunkId,
          sourceName: entry.sourceName,
          authorityLevel: entry.authorityLevel,
          authorityLabel: entry.authorityLabel,
        })),
        preferredChunkId: conflict.preferredChunkId,
        preferredSourceName: conflict.preferredSourceName,
        sameLevelTie: conflict.sameLevelTie,
        tiedChunkIds: [...conflict.tiedChunkIds],
        preferredAuthorityLevel: conflict.preferredAuthorityLevel,
        numericDivergence: [...conflict.numericDivergence],
        numbersCompared: conflict.numbersCompared,
      })),
    });
  }

  const documents: readonly AgentEvidenceDocument[] = evidence?.documents ?? [];
  const links = input.links ?? [];
  const sourcesBody = parsed.sections.get("c");
  const unknownCitations = evidence?.unknownCitations ?? [];

  if (!blocked && (documents.length > 0 || links.length > 0)) {
    add("sources", "SourceList", {
      documents: documents.map((document) => ({
        chunkId: document.chunkId,
        title: document.title,
        sectionHeading: document.sectionHeading,
        sourceId: document.sourceId,
        sourceName: document.sourceName,
        sourceUrl: document.sourceUrl,
        authorityLevel: document.authorityLevel,
        authorityLabel: document.authorityLabel,
        authorityOfficial: document.authorityOfficial,
        publicationDate: document.publicationDate,
        collectedAt: document.collectedAt,
        citationStamp: document.citationStamp,
        excerpt: document.excerpt,
        content: document.content,
        excerptTruncated: document.excerptTruncated,
        cited: document.cited,
        searchIndex: document.searchIndex,
        rank: document.rank,
      })),
      links: links.slice(0, 8).map((link) => ({
        label: link.label,
        url: link.url,
        host: link.host,
      })),
      graphBuildId: evidence?.graphBuildId ?? null,
      thesaurusEdition: evidence?.thesaurusEdition ?? null,
    });
  } else if (!blocked && sourcesBody) {
    // Without a structured source list, the model's own (c) lines are still
    // the only provenance the reader has; keep them verbatim.
    add("section-c", "AnswerSection", {
      section: "sources",
      body: sourcesBody,
      streaming,
    });
  }

  if (
    !blocked &&
    (unknownCitations.length > 0 || (documents.length === 0 && links.length === 0 && !sourcesBody))
  ) {
    add("source-gap", "SourceGapNotice", {
      unknownCitations: [...unknownCitations],
      searched: (evidence?.searchCount ?? 0) > 0,
    });
  }

  const limits = parsed.sections.get("d");
  if (!blocked && limits) {
    add("section-d", "AnswerSection", {
      section: SECTION_KEYS.d,
      body: limits,
      streaming,
    });
  }

  if (!blocked) add("limit", "LimitNotice", {});

  elements["stack"] = { type: "AnswerStack", props: {}, children };
  return { root: "stack", elements };
}

/**
 * The safety blocks of one answer, independent of its prose.
 *
 * A full spec is all-or-nothing: one bounds or catalog failure rejects the
 * whole tree, and the caller falls back to prose. That fallback must not lose
 * the blocks that carry a warning, an interaction level or a register status,
 * so they are also composed on their own and validated separately. Returns
 * null when the turn has nothing safety-bearing to show.
 */
export function buildAgentSafetySpec(evidence: AgentEvidence | null): AgentUiSpec | null {
  if (!evidence) return null;
  const elements: Record<string, AgentUiElement> = {};
  const children: string[] = [];
  const add = (key: string, type: AgentUiBlockType, props: Record<string, unknown>): void => {
    elements[key] = { type, props, children: [] };
    children.push(key);
  };

  if (evidenceHasBlock(evidence)) {
    add("grounding", "GroundingAlert", {
      unknownCitations: [...evidence.unknownCitations],
      unsupportedNumbers: [...evidence.unsupportedNumbers],
    });
    // The prose fallback must not resurrect a blocked body either: the
    // placeholder rides along so a surface that renders only these safety
    // blocks still shows that the answer itself was withheld.
    add("withheld", "WithheldNotice", {});
  }

  for (const [index, lookup] of evidence.interactionLookups.entries()) {
    if (lookup.interactions.length > 0) {
      add(`interaction-${index}`, "InteractionAlert", interactionProps(lookup));
      continue;
    }
    if (lookup.noListedInteraction && lookup.absenceNotice) {
      add(`interaction-absence-${index}`, "InteractionAbsence", {
        a: lookup.a,
        b: lookup.b,
        absenceNotice: lookup.absenceNotice,
        disclaimer: lookup.disclaimer,
      });
    }
  }

  for (const [index, lookup] of evidence.registryLookups.entries()) {
    if (lookup.products.length === 0) continue;
    add(`identity-${index}`, "MedicineIdentity", identityProps(lookup));
  }

  if (children.length === 0) return null;
  elements["stack"] = { type: "AnswerStack", props: {}, children };
  return { root: "stack", elements };
}

/* -------------------------------------------------------------------------- */
/* Validator                                                                  */
/* -------------------------------------------------------------------------- */

export type AgentUiIssueCode =
  | "root-missing"
  | "unknown-block"
  | "invalid-element"
  | "missing-child"
  | "repeated-child"
  | "cycle"
  | "depth"
  | "bounds"
  | "forbidden-prop"
  | "citation-unknown"
  | "interaction-rank"
  | "absence-notice";

export interface AgentUiIssue {
  readonly code: AgentUiIssueCode;
  readonly message: string;
  readonly key?: string;
}

export interface AgentUiValidation {
  readonly ok: boolean;
  readonly issues: readonly AgentUiIssue[];
}

const MAX_ELEMENTS = 64;
const MAX_DEPTH = 12;
const MAX_TEXT = 48_000;
const FORBIDDEN_PROP = /(__html|dangerously|innerhtml|outerhtml)/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** JSON-safe, bounded text extraction; rejects functions, dates and class instances. */
function textSize(value: unknown, issues: AgentUiIssue[], key: string): number {
  if (typeof value === "string") return value.length;
  if (typeof value === "number" || typeof value === "boolean" || value === null) return 0;
  if (Array.isArray(value)) {
    let total = 0;
    for (const entry of value) total += textSize(entry, issues, key);
    return total;
  }
  if (isRecord(value)) {
    let total = 0;
    for (const [name, entry] of Object.entries(value)) {
      if (FORBIDDEN_PROP.test(name)) {
        issues.push({ code: "forbidden-prop", message: `Forbidden prop "${name}"`, key });
      }
      total += textSize(entry, issues, key);
    }
    return total;
  }
  issues.push({ code: "invalid-element", message: "A prop is not JSON data", key });
  return 0;
}

function documentIds(spec: AgentUiSpec): { docs: string[]; gaps: string[] } {
  const docs: string[] = [];
  const gaps: string[] = [];
  for (const element of Object.values(spec.elements)) {
    if (element.type === "SourceList" && Array.isArray(element.props.documents)) {
      for (const entry of element.props.documents) {
        if (isRecord(entry) && typeof entry.chunkId === "string") docs.push(entry.chunkId);
      }
    }
    if (element.type === "SourceGapNotice" && Array.isArray(element.props.unknownCitations)) {
      for (const entry of element.props.unknownCitations) {
        if (typeof entry === "string") gaps.push(entry);
      }
    }
  }
  return { docs, gaps };
}

/**
 * Validate a built spec before a surface is allowed to render it.
 *
 * This is deliberately independent of the renderer: it enforces the closed
 * block vocabulary, a single tree, bounded JSON data, and the safety rules
 * that matter to this product - a source row must be a chunk the search
 * returned, an interaction rank must be one of the four ANSM levels, and an
 * absence notice must exist before "not listed" can be shown.
 */
export function validateAgentAnswerSpec(
  spec: AgentUiSpec,
  evidence: AgentEvidence | null,
): AgentUiValidation {
  const issues: AgentUiIssue[] = [];
  const elements = isRecord(spec.elements) ? spec.elements : {};
  const entries = Object.entries(elements);
  if (typeof spec.root !== "string" || !isRecord(elements[spec.root])) {
    issues.push({ code: "root-missing", message: "The spec has no root element." });
    return { ok: false, issues };
  }
  if (entries.length > MAX_ELEMENTS) {
    issues.push({ code: "bounds", message: `The spec has ${entries.length} elements.` });
  }

  const seen = new Set<string>();
  const stack: { key: string; depth: number }[] = [{ key: spec.root, depth: 0 }];
  let textTotal = 0;
  let interactionBlocks = 0;
  let identityBlocks = 0;

  while (stack.length > 0) {
    const { key, depth } = stack.pop()!;
    if (depth > MAX_DEPTH) {
      issues.push({ code: "depth", message: "The spec is too deep.", key });
      continue;
    }
    if (seen.has(key)) {
      issues.push({
        code: "repeated-child",
        message: `Element "${key}" is referenced twice.`,
        key,
      });
      continue;
    }
    seen.add(key);
    const element = elements[key];
    if (!isRecord(element)) {
      issues.push({ code: "invalid-element", message: `Element "${key}" is missing.`, key });
      continue;
    }
    const type = element.type;
    if (typeof type !== "string" || !(AGENT_UI_BLOCK_TYPES as readonly string[]).includes(type)) {
      issues.push({ code: "unknown-block", message: `Unknown block "${String(type)}".`, key });
      continue;
    }
    if (!isRecord(element.props)) {
      issues.push({ code: "invalid-element", message: `Element "${key}" has no props.`, key });
      continue;
    }
    const elementChildren = element.children;
    if (!Array.isArray(elementChildren)) {
      issues.push({ code: "invalid-element", message: `Element "${key}" has no children.`, key });
      continue;
    }
    textTotal += textSize(element.props, issues, key);
    if (type === "InteractionAlert" || type === "InteractionAbsence") interactionBlocks += 1;
    if (type === "MedicineIdentity") identityBlocks += 1;

    if (type === "InteractionAlert" && Array.isArray(element.props.interactions)) {
      for (const row of element.props.interactions) {
        const rank = isRecord(row) ? row.severityRank : undefined;
        if (typeof rank !== "number" || !Number.isInteger(rank) || rank < 1 || rank > 4) {
          issues.push({
            code: "interaction-rank",
            message: "An interaction row has no ANSM rank between 1 and 4.",
            key,
          });
        }
      }
    }
    if (type === "InteractionAbsence") {
      const notice = element.props.absenceNotice;
      if (typeof notice !== "string" || notice.trim().length === 0) {
        issues.push({
          code: "absence-notice",
          message: "An absence block has no absence notice.",
          key,
        });
      }
    }

    for (const child of elementChildren) {
      if (typeof child !== "string" || !isRecord(elements[child])) {
        issues.push({
          code: "missing-child",
          message: `Element "${key}" references a missing child.`,
          key,
        });
        continue;
      }
      stack.push({ key: child, depth: depth + 1 });
    }
  }

  if (seen.size !== entries.length) {
    issues.push({ code: "bounds", message: "The spec has unreachable elements." });
  }
  if (textTotal > MAX_TEXT) {
    issues.push({ code: "bounds", message: "The spec text exceeds its bound." });
  }
  if (interactionBlocks > 3 || identityBlocks > 3) {
    issues.push({ code: "bounds", message: "Too many tool blocks." });
  }

  const { docs, gaps } = documentIds({
    root: spec.root,
    elements: elements as Record<string, AgentUiElement>,
  });
  const known = new Set(evidence?.documents.map((document) => document.chunkId) ?? []);
  const unknown = new Set(evidence?.unknownCitations ?? []);
  for (const chunkId of docs) {
    if (!known.has(chunkId)) {
      issues.push({
        code: "citation-unknown",
        message: `Source row "${chunkId}" was not returned by a search.`,
      });
    }
  }
  for (const chunkId of gaps) {
    if (!unknown.has(chunkId) && !known.has(chunkId)) {
      issues.push({
        code: "citation-unknown",
        message: `Gap notice cites "${chunkId}", which no search reported.`,
      });
    }
  }

  return { ok: issues.length === 0, issues };
}
