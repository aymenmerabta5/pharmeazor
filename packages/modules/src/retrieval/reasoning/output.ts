import type { ReasoningCitation, ReasoningPayload, ReasoningTracePath } from "@repo/contracts";
import {
  normalizeNumericDigits,
  numericClaimSet,
  significantNumericClaims,
  unsupportedNumericClaims,
} from "@repo/contracts";

import type {
  GraphEdgeFact,
  GraphEvidenceClaim,
  GraphNodeFact,
  GraphTextEvidenceFact,
  ReasoningResult,
  ValidatedEvidenceBundle,
} from "./types";
import { allEvidenceBlockers } from "./evidence";
import { REASONING_MAX_DEPTH, type ReasoningPathValidation } from "./path-validation";
import type { ReasoningModelOutput } from "./schema";
import { canonicalHttpUrl, canonicalHttpUrls, urlsInText } from "./url";

/**
 * Semantic validation of a schema-valid model answer.
 *
 * This is the safety boundary: the model's prose, citations, URLs, and graph
 * relationships are all checked against the verified bundle before a result is
 * returned. A failure produces a deterministic fallback; the rejected prose is
 * never copied into the result.
 *
 * The grounding checks are deterministic and lexical, not a second model: a
 * claim may only use content words and numbers that appear in the evidence it
 * cites. This is stricter than citation membership and catches the common
 * "real citation, invented sentence" failure.
 */

export type ReasoningOutputFailureReason =
  | "invalid_citation"
  | "invalid_source_url"
  | "unsupported_relationship"
  | "conflict_not_reported"
  | "verdict_override"
  | "unsupported_claim"
  | "unsupported_numeric_claim"
  | "unsafe_markup";

export interface ReasoningOutputValidationFailure {
  readonly ok: false;
  readonly reason: ReasoningOutputFailureReason;
  readonly message: string;
  readonly invalidCitations: readonly string[];
  readonly invalidSourceUrls: readonly string[];
  readonly invalidRelationships: readonly string[];
}

export type ReasoningOutputValidation =
  | { readonly ok: true; readonly result: ReasoningResult }
  | ReasoningOutputValidationFailure;

const ABSTENTION_VERDICTS = new Set([
  "insufficient_evidence",
  "unverified_evidence",
  "not_recorded",
  "excluded_unpublished",
  "disallowed_relationship",
  "unsupported_depth",
  "no_meaningful_path",
]);

const CLAIM_OPTIONAL_VERDICTS = new Set([...ABSTENTION_VERDICTS, "conflict"]);

const ABSTENTION_ANSWER_START =
  /^(?:(?:the\s+)?(?:verified\s+)?(?:register|record|evidence|graph|source|corpus|data)\b[\s\S]*\b(?:does not|doesn't|is insufficient|is not enough|has no|cannot|can't|unable|fails to)\b|(?:no|not enough|insufficient|unknown|unable|cannot|i cannot|we cannot|i do not|i don't|there is no|there is insufficient|it cannot|aucune|pas suffisamment|il n'y a pas|les preuves sont insuffisantes|غير كاف|لا يمكن|لا توجد|المصدر لا|لا توجد أدلة))/iu;

const BUNDLE_ID = /^(?:node|edge|text|claim):\S{1,512}$/u;
const BARE_BUNDLE_ID = /\b(?:node|edge|text|claim):[A-Za-z0-9_.:/+-]+/gu;
const RAW_GRAPH_ID =
  /\b(?:med|product|substance|class|org|form|route|doc|source):[A-Za-z0-9_.:/+-]+/gu;
const RAW_GRAPH_ID_SINGLE = /^(?:med|product|substance|class|org|form|route|doc|source):\S+$/u;
const BRACKET = /\[([^\]]{1,512})\]/gu;
const SCRIPT = /<\s*script\b|javascript:/iu;
const URL = /https?:\/\/[^\s<>()"'`]+/giu;

const CLINICAL_NUMERIC_PROPERTY_KEYS: ReadonlySet<string> = new Set([
  "dosage",
  "form",
  "pack",
  "position",
  "strength",
]);

const GROUNDING_STOPWORDS: ReadonlySet<string> = new Set([
  // English framing and generic terms.
  "about",
  "according",
  "active",
  "after",
  "against",
  "agree",
  "agrees",
  "all",
  "also",
  "although",
  "among",
  "and",
  "any",
  "are",
  "associate",
  "associated",
  "available",
  "based",
  "because",
  "been",
  "before",
  "being",
  "between",
  "both",
  "but",
  "can",
  "carry",
  "choose",
  "citation",
  "citations",
  "claim",
  "claims",
  "composition",
  "confirm",
  "confirming",
  "confirms",
  "conflict",
  "connect",
  "connected",
  "connection",
  "connects",
  "conflicts",
  "correct",
  "could",
  "data",
  "despite",
  "did",
  "disagree",
  "document",
  "documents",
  "does",
  "doing",
  "during",
  "each",
  "edge",
  "either",
  "evidence",
  "exact",
  "few",
  "first",
  "for",
  "from",
  "graph",
  "had",
  "has",
  "have",
  "however",
  "http",
  "https",
  "identifier",
  "id",
  "include",
  "included",
  "includes",
  "ingredient",
  "ingredients",
  "information",
  "into",
  "its",
  "just",
  "limitation",
  "limitations",
  "link",
  "linked",
  "linking",
  "links",
  "listed",
  "lists",
  "many",
  "may",
  "medicine",
  "medicines",
  "mention",
  "mentioned",
  "mentions",
  "might",
  "more",
  "most",
  "must",
  "neither",
  "new",
  "node",
  "none",
  "not",
  "note",
  "notes",
  "now",
  "one",
  "only",
  "other",
  "over",
  "own",
  "per",
  "preferred",
  "product",
  "products",
  "provided",
  "published",
  "quote",
  "record",
  "records",
  "reference",
  "register",
  "registration",
  "regarding",
  "relationship",
  "relationships",
  "report",
  "reported",
  "reports",
  "respectively",
  "result",
  "results",
  "row",
  "same",
  "second",
  "selected",
  "shall",
  "show",
  "shown",
  "shows",
  "should",
  "since",
  "so",
  "some",
  "source",
  "sources",
  "span",
  "state",
  "stated",
  "states",
  "status",
  "such",
  "support",
  "supported",
  "supports",
  "system",
  "text",
  "than",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "therefore",
  "these",
  "they",
  "third",
  "this",
  "those",
  "though",
  "through",
  "thus",
  "too",
  "two",
  "under",
  "unknown",
  "upon",
  "url",
  "urls",
  "use",
  "used",
  "using",
  "valid",
  "value",
  "values",
  "verified",
  "very",
  "via",
  "was",
  "were",
  "what",
  "when",
  "where",
  "whereas",
  "whether",
  "which",
  "while",
  "who",
  "whom",
  "whose",
  "why",
  "will",
  "winner",
  "with",
  "within",
  "without",
  "would",
  // French framing and generic terms.
  "ainsi",
  "alors",
  "apres",
  "au",
  "aucun",
  "aussi",
  "aux",
  "avec",
  "avoir",
  "bien",
  "car",
  "ce",
  "cela",
  "celle",
  "ces",
  "cet",
  "cette",
  "comme",
  "conflit",
  "conflits",
  "contient",
  "contiennent",
  "dans",
  "de",
  "des",
  "donc",
  "dont",
  "du",
  "elle",
  "en",
  "est",
  "et",
  "etre",
  "fait",
  "la",
  "le",
  "les",
  "leur",
  "ligne",
  "limitation",
  "limitations",
  "mais",
  "medicament",
  "medicaments",
  "meme",
  "moins",
  "nœud",
  "noeud",
  "ou",
  "par",
  "pas",
  "plus",
  "pour",
  "preuve",
  "preuves",
  "produit",
  "produits",
  "quand",
  "que",
  "quel",
  "quelle",
  "qui",
  "reference",
  "relation",
  "relations",
  "selon",
  "sans",
  "selecte",
  "selectionne",
  "sont",
  "source",
  "sources",
  "statut",
  "sous",
  "sur",
  "tres",
  "un",
  "une",
  "valeur",
  "verifie",
  "verifiee",
  "vraiment",
  // Arabic framing and generic terms.
  "الى",
  "التي",
  "الذي",
  "الذين",
  "الادلة",
  "الاستشهاد",
  "الاستشهادات",
  "الاقتباس",
  "البيانات",
  "التقييد",
  "التي",
  "الحالة",
  "الرسم",
  "العلاقة",
  "العلاقات",
  "العقدة",
  "القيمة",
  "القيود",
  "المؤشر",
  "المادة",
  "المصدر",
  "المصادر",
  "المنتج",
  "المنتجات",
  "المرجع",
  "المعرف",
  "الدواء",
  "الأدوية",
  "الدليل",
  "الادلة",
  "تم",
  "ثم",
  "حسب",
  "على",
  "عن",
  "في",
  "كان",
  "كانت",
  "كل",
  "كما",
  "لا",
  "لم",
  "ما",
  "مع",
  "من",
  "هذه",
  "هذا",
  "هل",
  "هو",
  "هي",
  "و",
  "أو",
  "او",
  "وفقا",
  "يحتوي",
  "تحتوي",
  "يكون",
]);

/**
 * Short function words and units that are safe even though they are only one
 * to three letters. Any other short alphabetic token is treated as a clinical
 * term and must appear in the cited evidence.
 */
const SHORT_GROUNDING_ALLOWED: ReadonlySet<string> = new Set([
  "a",
  "an",
  "as",
  "at",
  "be",
  "by",
  "cl",
  "cp",
  "do",
  "g",
  "he",
  "if",
  "in",
  "is",
  "it",
  "iu",
  "kg",
  "l",
  "mcg",
  "mg",
  "ml",
  "mm",
  "ne",
  "ni",
  "no",
  "of",
  "on",
  "or",
  "ou",
  "our",
  "sa",
  "se",
  "she",
  "si",
  "son",
  "to",
  "ui",
  "une",
  "uns",
  "vous",
  "we",
  "y",
  "you",
  "µg",
]);

const normalizeDigits = normalizeNumericDigits;

function normalizeGroundingText(text: string): string {
  return normalizeDigits(text)
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase();
}

function citationParts(inner: string): string[] {
  return inner
    .split(/[\s,;]+/u)
    .map((part) => part.replace(/[.,;:!?]+$/u, ""))
    .filter(Boolean);
}

function isCitationLike(value: string): boolean {
  return BUNDLE_ID.test(value) || RAW_GRAPH_ID_SINGLE.test(value);
}

function stripReferences(text: string): string {
  return normalizeDigits(text)
    .replace(URL, " ")
    .replace(BRACKET, (match, inner) => (citationParts(inner).some(isCitationLike) ? " " : match))
    .replace(BARE_BUNDLE_ID, " ")
    .replace(RAW_GRAPH_ID, " ");
}

function citationTokensInText(text: string): string[] {
  const tokens: string[] = [];
  const withoutBrackets = text.replace(BRACKET, (_match, inner) => {
    for (const part of citationParts(inner)) {
      if (isCitationLike(part)) tokens.push(part);
    }
    return " ";
  });
  for (const match of withoutBrackets.matchAll(BARE_BUNDLE_ID)) {
    tokens.push(match[0].replace(/[.,;:!?]+$/u, ""));
  }
  const withoutBundleIds = withoutBrackets.replace(BARE_BUNDLE_ID, " ");
  for (const match of withoutBundleIds.matchAll(RAW_GRAPH_ID)) {
    const token = match[0].replace(/[.,;:!?]+$/u, "");
    if (token) tokens.push(token);
  }
  return tokens;
}

function nodeLabel(node: {
  readonly label: string;
  readonly properties: Readonly<Record<string, unknown>>;
}): string {
  const properties = node.properties;
  // Specific fields first; `label` is the canonical node label and carries no
  // entity name, so it is the last resort rather than the second choice.
  for (const key of [
    "brand",
    "name",
    "dci",
    "title",
    "code",
    "key",
    "documentId",
    "medicineId",
    "label",
  ]) {
    const value = properties[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return node.label;
}

function citationForNode(node: GraphNodeFact): ReasoningCitation {
  return {
    bundleId: node.bundleId,
    kind: "node",
    label: `${node.label} ${nodeLabel(node)}`.slice(0, 512),
    graphRef: node.graphId,
  };
}

function citationForEdge(edge: GraphEdgeFact): ReasoningCitation {
  return {
    bundleId: edge.bundleId,
    kind: "edge",
    label: `${edge.type}: ${edge.from} -> ${edge.to}`.slice(0, 512),
    graphRef: `${edge.type}|${edge.from}|${edge.to}`,
  };
}

function citationForText(evidence: GraphTextEvidenceFact): ReasoningCitation {
  return {
    bundleId: evidence.bundleId,
    kind: "text_span",
    label: `Text span ${evidence.evidenceId} on ${evidence.entityId}`.slice(0, 512),
    graphRef: evidence.entityId,
  };
}

function citationForClaim(claim: GraphEvidenceClaim): ReasoningCitation {
  return {
    bundleId: claim.bundleId,
    kind: "claim",
    label: `${claim.subjectId} ${claim.field} = ${claim.value} (${claim.sourceId})`.slice(0, 512),
    graphRef: claim.subjectId,
  };
}

function buildCitations(bundle: ValidatedEvidenceBundle): Map<string, ReasoningCitation> {
  const citations = new Map<string, ReasoningCitation>();
  for (const entry of bundle.facts) {
    if (entry.status !== "verified") continue;
    const citation =
      entry.item.kind === "node" ? citationForNode(entry.item) : citationForEdge(entry.item);
    citations.set(citation.bundleId, citation);
  }
  for (const entry of bundle.textEvidence) {
    if (entry.status === "verified") {
      const citation = citationForText(entry.item);
      citations.set(citation.bundleId, citation);
    }
  }
  for (const entry of bundle.claims) {
    if (entry.status === "verified") {
      const citation = citationForClaim(entry.item);
      citations.set(citation.bundleId, citation);
    }
  }
  return citations;
}

export function verifiedCitations(bundle: ValidatedEvidenceBundle): ReasoningCitation[] {
  return [...buildCitations(bundle).values()];
}

export function conflictSummary(bundle: ValidatedEvidenceBundle): ReasoningPayload["conflict"] {
  const first = bundle.conflicts[0];
  if (!first) return null;
  return {
    subjectId: first.subjectId,
    field: first.field,
    claims: first.values.map((value) => ({
      claimId: value.claimBundleId,
      value: value.value,
      sourceId: value.sourceId,
      authorityLevel: value.authorityLevel,
      rowReference: value.rowReference,
    })),
  };
}

/**
 * Project the deterministic rule engine's validated path onto the wire.
 *
 * Only a path the engine marked valid is exposed, and only when it actually
 * traverses an edge: a single-node "path" is an absence finding, not a
 * relation a trace should draw. The endpoint labels are the same reader-facing
 * labels the citations use, so the trace and the citation list agree.
 */
export function reasoningTracePath(
  validation: ReasoningPathValidation | null | undefined,
): ReasoningTracePath | null {
  if (!validation || !validation.valid) return null;
  const steps = validation.steps.slice(0, REASONING_MAX_DEPTH);
  if (steps.length === 0) return null;
  const nodes = validation.path.nodes.slice(0, steps.length + 1).map((node) => ({
    id: node.id,
    label: nodeLabel(node),
    kind: node.label,
  }));
  if (nodes.length !== steps.length + 1) return null;
  const relations = steps.map((step) => ({
    type: step.edge.type,
    from: step.from.id,
    to: step.to.id,
    fromLabel: nodeLabel(step.from),
    toLabel: nodeLabel(step.to),
    direction: step.direction,
  }));
  return {
    nodes,
    relations,
    depth: steps.length,
    maxDepth: validation.maxDepth,
    schemaVersion: validation.schemaVersion,
    depthPolicy: validation.depthPolicy,
  };
}

function edgeKey(type: string, from: string, to: string): string {
  return `${type}\u0000${from}\u0000${to}`;
}

function verifiedEdges(bundle: ValidatedEvidenceBundle): Map<string, GraphEdgeFact> {
  const edges = new Map<string, GraphEdgeFact>();
  for (const entry of bundle.facts) {
    if (entry.status === "verified" && entry.item.kind === "edge") {
      edges.set(edgeKey(entry.item.type, entry.item.from, entry.item.to), entry.item);
    }
  }
  return edges;
}

function nodeMap(bundle: ValidatedEvidenceBundle): Map<string, GraphNodeFact> {
  const nodes = new Map<string, GraphNodeFact>();
  for (const entry of bundle.facts) {
    if (entry.status === "verified" && entry.item.kind === "node") {
      nodes.set(entry.item.graphId, entry.item);
    }
  }
  return nodes;
}

function itemNumbers(
  item: GraphNodeFact | GraphEdgeFact | GraphEvidenceClaim | GraphTextEvidenceFact,
): string[] {
  const values: string[] = [];
  if (item.kind === "node" || item.kind === "edge") {
    for (const [key, value] of Object.entries(item.properties)) {
      if (!CLINICAL_NUMERIC_PROPERTY_KEYS.has(key)) continue;
      values.push(JSON.stringify(value));
    }
  } else if (item.kind === "claim") {
    values.push(item.value);
  } else {
    values.push(item.quote);
  }
  const numbers: string[] = [];
  for (const value of values) {
    for (const number of numericClaimSet([value])) numbers.push(number);
  }
  return numbers;
}

function numbersForCitations(
  bundle: ValidatedEvidenceBundle,
  citationIds: readonly string[],
): Set<string> {
  const nodes = nodeMap(bundle);
  const cited = new Set(citationIds);
  const numbers = new Set<string>();
  for (const entry of bundle.facts) {
    if (entry.status !== "verified" || !cited.has(entry.item.bundleId)) continue;
    for (const number of itemNumbers(entry.item)) numbers.add(number);
    if (entry.item.kind === "edge") {
      for (const endpoint of [nodes.get(entry.item.from), nodes.get(entry.item.to)]) {
        if (endpoint) for (const number of itemNumbers(endpoint)) numbers.add(number);
      }
    }
  }
  for (const entry of bundle.claims) {
    if (entry.status !== "verified" || !cited.has(entry.item.bundleId)) continue;
    for (const number of itemNumbers(entry.item)) numbers.add(number);
    const subject = nodes.get(entry.item.subjectId);
    if (subject) for (const number of itemNumbers(subject)) numbers.add(number);
  }
  for (const entry of bundle.textEvidence) {
    if (entry.status !== "verified" || !cited.has(entry.item.bundleId)) continue;
    for (const number of itemNumbers(entry.item)) numbers.add(number);
    const entity = nodes.get(entry.item.entityId);
    if (entity) for (const number of itemNumbers(entity)) numbers.add(number);
  }
  return numbers;
}

function numericClaimsSupported(text: string, allowed: ReadonlySet<string>): string[] {
  return unsupportedNumericClaims(text, allowed);
}

function groundingTokens(text: string): string[] {
  const tokens: string[] = [];
  for (const match of normalizeGroundingText(text).matchAll(/[\p{L}\p{N}]+/gu)) {
    const token = match[0];
    if (token.length < 4) {
      if (GROUNDING_STOPWORDS.has(token) || SHORT_GROUNDING_ALLOWED.has(token)) continue;
      // Numbers and mixed tokens are covered by the numeric validator.
      if (/^\p{L}{1,3}$/u.test(token)) tokens.push(token);
      continue;
    }
    if (GROUNDING_STOPWORDS.has(token)) continue;
    tokens.push(token);
  }
  return tokens;
}

function itemEvidenceText(
  item: GraphNodeFact | GraphEdgeFact | GraphEvidenceClaim | GraphTextEvidenceFact,
  nodes: ReadonlyMap<string, GraphNodeFact>,
): string {
  if (item.kind === "node") {
    return `${item.label} ${JSON.stringify(item.properties)}`;
  }
  if (item.kind === "edge") {
    const from = nodes.get(item.from);
    const to = nodes.get(item.to);
    return [
      item.type,
      JSON.stringify(item.properties),
      from ? JSON.stringify(from.properties) : "",
      to ? JSON.stringify(to.properties) : "",
    ].join(" ");
  }
  if (item.kind === "claim") {
    const subject = nodes.get(item.subjectId);
    const source = nodes.get(`source:${item.sourceId}`);
    return [
      item.field,
      item.value,
      item.sourceId,
      item.rowReference,
      subject ? JSON.stringify(subject.properties) : "",
      source ? JSON.stringify(source.properties) : "",
    ].join(" ");
  }
  const entity = nodes.get(item.entityId);
  return [item.quote, entity ? JSON.stringify(entity.properties) : ""].join(" ");
}

function citedEvidenceText(
  bundle: ValidatedEvidenceBundle,
  citationIds: readonly string[],
): string {
  const cited = new Set(citationIds);
  const nodes = nodeMap(bundle);
  const parts: string[] = [];
  for (const entry of bundle.facts) {
    if (entry.status === "verified" && cited.has(entry.item.bundleId)) {
      parts.push(itemEvidenceText(entry.item, nodes));
    }
  }
  for (const entry of bundle.claims) {
    if (entry.status === "verified" && cited.has(entry.item.bundleId)) {
      parts.push(itemEvidenceText(entry.item, nodes));
    }
  }
  for (const entry of bundle.textEvidence) {
    if (entry.status === "verified" && cited.has(entry.item.bundleId)) {
      parts.push(itemEvidenceText(entry.item, nodes));
    }
  }
  return parts.join("\n");
}

function unsupportedTokens(text: string, evidenceText: string): string[] {
  const allowed = new Set(groundingTokens(evidenceText));
  return groundingTokens(text).filter((token) => !allowed.has(token));
}

function exactTerm(text: string, term: string): boolean {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

function abstentionAssertionError(answer: string): string | null {
  const sentences = answer
    .split(/(?<=[.!?])\s+/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  if (sentences.length < 2) return null;
  const rest = sentences.slice(1).join(" ");
  for (const value of STATUS_VALUES) {
    if (exactTerm(rest, value)) {
      return "An abstention must not append a factual registration status.";
    }
  }
  return null;
}

function sentenceHasPair(text: string, sourceId: string, value: string): boolean {
  for (const segment of text.split(/[.!?\n,;]+|\b(?:and|whereas|while|but|however)\b/iu)) {
    if (exactTerm(segment, sourceId) && exactTerm(segment, value)) return true;
  }
  return false;
}

function conflictBindingError(
  text: string,
  values: readonly {
    readonly sourceId: string;
    readonly value: string;
    readonly claimBundleId: string;
  }[],
): string | null {
  for (const segment of text.split(/[.!?\n,;]+|\b(?:and|whereas|while|but|however)\b/iu)) {
    const sources = values.filter((entry) => exactTerm(segment, entry.sourceId));
    if (sources.length === 0) continue;
    const matchedValues = values.filter((entry) => exactTerm(segment, entry.value));
    if (sources.length > 1) {
      if (matchedValues.length > 0) {
        return "A statement names several conflicting sources and values without binding each value to one source.";
      }
      continue;
    }
    const source = sources[0]!;
    if (matchedValues.some((entry) => entry.claimBundleId !== source.claimBundleId)) {
      return "A conflicting source is bound to another source's value.";
    }
  }
  return null;
}

function unboundConflictValueError(
  text: string,
  values: readonly {
    readonly sourceId: string;
    readonly value: string;
    readonly claimBundleId: string;
  }[],
): string | null {
  for (const segment of text.split(/[.!?\n,;]+|\b(?:and|whereas|while|but|however)\b/iu)) {
    for (const value of values) {
      if (!exactTerm(segment, value.value)) continue;
      const boundToOwner = values.some(
        (entry) =>
          entry.claimBundleId === value.claimBundleId && exactTerm(segment, entry.sourceId),
      );
      if (!boundToOwner) {
        return "The answer asserts a conflicting value as fact without its source.";
      }
    }
  }
  return null;
}

const NEGATION =
  /\b(?:not|no|never|without|none|false|incorrect|untrue|aucun|pas|non|ni|غير|ليس)\b/iu;

const ALLOWED_NEGATION_PHRASE =
  /\b(?:no\s+(?:winner|source|conflict|preference)|does\s+not\s+choose|do\s+not\s+choose|not\s+selected|neither)\b/giu;

const STATUS_VALUES = new Set([
  "registered",
  "withdrawn",
  "suspended",
  "expired",
  "cancelled",
  "canceled",
  "revoked",
  "unregistered",
]);

function sentenceBounds(text: string, index: number): readonly [number, number] {
  let start = index;
  while (start > 0 && !/[.!?;\n]/u.test(text[start - 1]!)) start -= 1;
  let end = index;
  while (end < text.length && !/[.!?;\n]/u.test(text[end]!)) end += 1;
  return [start, end];
}

function stripAllowedNegation(text: string, needle: string): string {
  const siblings = [...STATUS_VALUES].filter((value) => value !== needle);
  const contrast =
    siblings.length > 0 ? new RegExp(`\\bnot\\s+(?:${siblings.join("|")})\\b`, "giu") : null;
  const withoutContrast = contrast ? text.replace(contrast, " ") : text;
  return withoutContrast.replace(ALLOWED_NEGATION_PHRASE, " ");
}

/**
 * Reject polarity that reverses an asserted value.
 *
 * The check covers the value's own sentence and the whole following sentence,
 * so a long trailing sentence such as "The register row is not correct." is
 * caught. Neutral conflict wording and contrastive "not withdrawn" clauses are
 * removed first so "registered, not withdrawn" is not read as negating
 * "registered".
 */
function negatedTerm(text: string, term: string): boolean {
  const normalized = normalizeGroundingText(text);
  const needle = normalizeGroundingText(term);
  if (!needle) return false;
  let index = normalized.indexOf(needle);
  while (index >= 0) {
    const [sentenceStart, sentenceEnd] = sentenceBounds(normalized, index);
    const before = stripAllowedNegation(
      normalized.slice(Math.max(sentenceStart, index - 96), index),
      needle,
    );
    const after = stripAllowedNegation(
      normalized.slice(index + needle.length, Math.min(sentenceEnd, index + needle.length + 96)),
      needle,
    );
    if (NEGATION.test(before) || NEGATION.test(after)) return true;
    if (normalized.includes(`un${needle}`) || normalized.includes(`non ${needle}`)) return true;

    const [nextStart, nextEnd] = sentenceBounds(normalized, sentenceEnd + 1);
    const next = stripAllowedNegation(normalized.slice(nextStart, nextEnd).trim(), needle);
    if (NEGATION.test(next)) return true;
    if (/^(?:it|this|that)\s+is\s+no\s+longer\b/u.test(next)) return true;

    index = normalized.indexOf(needle, index + 1);
  }
  return false;
}

function nodeNames(node: GraphNodeFact): string[] {
  const names = new Set<string>();
  const keys =
    node.label === "MedicinalProduct"
      ? ["brand", "name", "productKey"]
      : node.label === "Substance"
        ? ["dci", "dciNorm", "name"]
        : node.label === "MedicineGroup"
          ? ["medicineId", "label"]
          : ["name", "label", "code", "medicineId"];
  for (const key of keys) {
    const value = node.properties[key];
    if (typeof value === "string" && value.trim().length >= 3) names.add(value.trim());
  }
  names.add(node.graphId);
  return [...names];
}

const DIRECTION_CHECKED_EDGES = new Set(["CONTAINS_SUBSTANCE", "HAS_PRODUCT"]);
const RELATION_VERBS: Readonly<Record<string, RegExp>> = {
  CONTAINS_SUBSTANCE:
    /\b(?:contains?|contained|has|have|includes?|comprises?|contient|contiennent|يحتوي|تحتوي)\b/iu,
  HAS_PRODUCT: /\b(?:has|have|includes?)\b/iu,
};

function directionNames(node: GraphNodeFact, edgeType: string): string[] {
  if (edgeType === "HAS_PRODUCT" && node.label === "MedicineGroup") {
    // "DOLIPRANE has paracetamol" is composition, not the reverse of the
    // dossier membership edge. Only the medicine identifier names the group.
    return [node.properties.medicineId, node.graphId].filter(
      (value): value is string => typeof value === "string" && value.trim().length >= 3,
    );
  }
  return nodeNames(node);
}

function reversedEdge(
  text: string,
  edge: GraphEdgeFact,
  nodes: ReadonlyMap<string, GraphNodeFact>,
): boolean {
  const relation = RELATION_VERBS[edge.type];
  if (!DIRECTION_CHECKED_EDGES.has(edge.type) || !relation) return false;
  const from = nodes.get(edge.from);
  const to = nodes.get(edge.to);
  if (!from || !to) return false;
  const normalized = normalizeGroundingText(text);
  const firstIndex = (names: readonly string[]): number => {
    let best = -1;
    for (const name of names) {
      const index = normalized.indexOf(normalizeGroundingText(name));
      if (index >= 0 && (best < 0 || index < best)) best = index;
    }
    return best;
  };
  const fromIndex = firstIndex(directionNames(from, edge.type));
  const toIndex = firstIndex(nodeNames(to));
  if (fromIndex < 0 || toIndex < 0 || fromIndex <= toIndex) return false;
  const between = normalized.slice(toIndex, fromIndex);
  // "PARACETAMOL is contained in DOLIPRANE" is the correct direction even
  // though the product name appears later in the sentence.
  if (edge.type === "CONTAINS_SUBSTANCE" && /\bcontained\s+in\b/u.test(between)) return false;
  return relation.test(between);
}

const WINNER_PHRASES =
  /\b(?:source of record|reference source|record source|source of truth|primary source|preferred source|authoritative source|gold standard|takes priority|more reliable|more trustworthy)\b/iu;

function mentionsWinner(text: string): boolean {
  let normalized = normalizeGroundingText(text);
  if (WINNER_PHRASES.test(normalized)) return true;
  for (const phrase of [
    "no source is selected as the winner",
    "no source is selected",
    "no winner is selected",
    "no winner was selected",
    "as the winner",
    "no winner",
    "not selected",
    "does not choose",
    "do not choose",
    "without choosing",
    "cannot choose",
    "use both",
    "use all",
    "neither source is preferred",
    "neither source preferred",
    "neither is preferred",
    "no source is preferred",
    "no source preferred",
    "neither",
    "not preferred",
  ]) {
    normalized = normalized.replaceAll(phrase, " ");
  }
  return /\b(winner|wins|winning|correct|preferred|select|selected|choose|chosen|authoritative|use|uses|used|prefer|prefers|favor|favors|pick|picks|priority|prioritize|first|should|recommend|recommended|better|reliable|trust)\b/iu.test(
    normalized,
  );
}

function citedContextNodeIds(
  bundle: ValidatedEvidenceBundle,
  citationIds: readonly string[],
): Set<string> {
  const cited = new Set(citationIds);
  const ids = new Set<string>();
  for (const entry of bundle.facts) {
    if (entry.status !== "verified" || !cited.has(entry.item.bundleId)) continue;
    if (entry.item.kind === "node") ids.add(entry.item.graphId);
    else if (entry.item.kind === "edge") {
      ids.add(entry.item.from);
      ids.add(entry.item.to);
    }
  }
  for (const entry of bundle.claims) {
    if (entry.status === "verified" && cited.has(entry.item.bundleId)) {
      ids.add(entry.item.subjectId);
    }
  }
  for (const entry of bundle.textEvidence) {
    if (entry.status === "verified" && cited.has(entry.item.bundleId)) {
      ids.add(entry.item.entityId);
    }
  }
  return ids;
}

/**
 * Bind a clinical number to the product named beside it.
 *
 * A citation-scoped number set alone is not enough: an answer may cite two
 * products and attach the wrong product's dose to the subject. The nearest
 * cited product name decides ownership, and a number that belongs to a
 * different cited product is a contradiction even though the number is in the
 * bundle.
 */
function productNumberContradictions(
  text: string,
  bundle: ValidatedEvidenceBundle,
  citationIds: readonly string[],
  nodes: ReadonlyMap<string, GraphNodeFact>,
): string[] {
  const normalized = normalizeGroundingText(text);
  const contextIds = citedContextNodeIds(bundle, citationIds);
  const products = [...nodes.values()].filter(
    (node) => node.label === "MedicinalProduct" && contextIds.has(node.graphId),
  );
  if (products.length === 0) return [];
  const named = products.map((product) => ({
    product,
    names: nodeNames(product).map((name) => normalizeGroundingText(name)),
    numbers: new Set(itemNumbers(product)),
  }));
  const allowed = numbersForCitations(bundle, citationIds);
  const contradictions: string[] = [];
  for (const claim of significantNumericClaims(normalized)) {
    const value = claim.value;
    const index = claim.index;
    const normalizedValue = claim.normalized;
    if (!allowed.has(normalizedValue)) continue;
    const [sentenceStart, sentenceEnd] = sentenceBounds(normalized, index);
    let nearest: { brand: string; numbers: Set<string>; distance: number } | null = null;
    for (const entry of named) {
      for (const name of entry.names) {
        if (name.length < 3) continue;
        let at = normalized.indexOf(name);
        while (at >= 0) {
          if (at >= sentenceStart && at < sentenceEnd) {
            const distance = Math.abs(at - index);
            if (!nearest || distance < nearest.distance) {
              nearest = {
                brand: String(entry.product.properties.brand ?? entry.product.graphId),
                numbers: entry.numbers,
                distance,
              };
            }
          }
          at = normalized.indexOf(name, at + 1);
        }
      }
    }
    if (nearest && !nearest.numbers.has(normalizedValue)) {
      contradictions.push(`number ${value} is not on ${nearest.brand}`);
    }
  }
  return contradictions;
}

function evidenceContradictions(
  text: string,
  bundle: ValidatedEvidenceBundle,
  citationIds: readonly string[],
  nodes: ReadonlyMap<string, GraphNodeFact>,
): string[] {
  const cited = new Set(citationIds);
  const contextIds = citedContextNodeIds(bundle, citationIds);
  const contradictions: string[] = [];
  for (const entry of bundle.claims) {
    if (entry.status !== "verified" || !cited.has(entry.item.bundleId)) continue;
    if (negatedTerm(text, entry.item.value)) {
      contradictions.push(`negated claim value ${entry.item.value}`);
    }
  }
  for (const entry of bundle.facts) {
    if (entry.status !== "verified") continue;
    if (entry.item.kind === "node" && contextIds.has(entry.item.graphId)) {
      const status = entry.item.properties.registrationStatus;
      if (typeof status === "string" && negatedTerm(text, status)) {
        contradictions.push(`negated node registrationStatus ${status}`);
      }
    }
    if (entry.item.kind !== "edge") continue;
    const directionChecked = DIRECTION_CHECKED_EDGES.has(entry.item.type);
    const endpointsCited =
      cited.has(`node:${entry.item.from}`) && cited.has(`node:${entry.item.to}`);
    if (!directionChecked && !cited.has(entry.item.bundleId) && !endpointsCited) continue;
    if (reversedEdge(text, entry.item, nodes)) {
      contradictions.push(`reversed ${entry.item.type} direction`);
    }
  }
  contradictions.push(...productNumberContradictions(text, bundle, citationIds, nodes));
  return contradictions;
}

function failure(
  reason: ReasoningOutputFailureReason,
  message: string,
  invalidCitations: string[] = [],
  invalidSourceUrls: string[] = [],
  invalidRelationships: string[] = [],
): ReasoningOutputValidationFailure {
  return {
    ok: false,
    reason,
    message,
    invalidCitations,
    invalidSourceUrls,
    invalidRelationships,
  };
}

/**
 * Validate a model answer against one already-validated evidence bundle.
 *
 * The model is not allowed to choose a verdict, strengthen an abstention, hide
 * a conflict, cite an item outside the bundle, mention an unapproved URL, or
 * assert a graph relationship that is not an exact verified edge. Claim text
 * and answer prose must also stay within the vocabulary and numbers of the
 * evidence they cite.
 */
export function validateReasoningOutput(
  output: ReasoningModelOutput,
  bundle: ValidatedEvidenceBundle,
): ReasoningOutputValidation {
  const citations = buildCitations(bundle);
  const allowedIds = new Set(bundle.allowedCitationIds);
  const edges = verifiedEdges(bundle);
  const nodes = nodeMap(bundle);
  const invalidCitations: string[] = [];
  const invalidSourceUrls: string[] = [];
  const invalidRelationships: string[] = [];

  const allText = [
    output.answer,
    output.explanation,
    ...output.claims.map((claim) => claim.text),
    ...output.limitations,
  ].join("\n");
  if (SCRIPT.test(allText)) {
    return failure("unsafe_markup", "The model answer contains unsafe markup.");
  }

  if (bundle.conflicts.length > 0) {
    if (output.verdict !== "conflict") {
      return failure(
        "verdict_override",
        "The model tried to replace a verified conflict with a verdict.",
      );
    }
    if (output.conflictStatus !== "reported") {
      return failure("conflict_not_reported", "The model did not report the verified conflict.");
    }
    const required = new Set(bundle.conflicts.flatMap((conflict) => conflict.claimBundleIds));
    const reported = new Set(output.conflictClaimIds);
    if (reported.size !== required.size) {
      return failure(
        "conflict_not_reported",
        "The model reported a different set of conflicting claims.",
      );
    }
    for (const claimId of required) {
      if (!reported.has(claimId)) {
        return failure(
          "conflict_not_reported",
          "The model omitted a conflicting claim from its conflict report.",
          [claimId],
        );
      }
    }
    for (const claimId of required) {
      if (!output.citations.includes(claimId)) {
        invalidCitations.push(claimId);
      }
    }
    const answerText = `${output.answer}\n${output.explanation}`;
    if (mentionsWinner(answerText)) {
      return failure(
        "conflict_not_reported",
        "The model selected or ranked a winner instead of reporting the conflict.",
      );
    }
    for (const conflict of bundle.conflicts) {
      const bindingError = conflictBindingError(answerText, conflict.values);
      if (bindingError) {
        return failure("conflict_not_reported", bindingError);
      }
      const unboundError = unboundConflictValueError(answerText, conflict.values);
      if (unboundError) {
        return failure("conflict_not_reported", unboundError);
      }
      for (const value of conflict.values) {
        if (negatedTerm(answerText, value.value)) {
          return failure(
            "conflict_not_reported",
            "The model negated a conflicting value instead of reporting it.",
            [value.claimBundleId],
          );
        }
        if (!sentenceHasPair(answerText, value.sourceId, value.value)) {
          return failure(
            "conflict_not_reported",
            "The model did not bind each conflicting value to its source in the same statement.",
            [value.claimBundleId],
          );
        }
      }
    }
  } else {
    if (output.verdict !== bundle.verdict) {
      return failure(
        "verdict_override",
        `The model verdict ${output.verdict} does not match the deterministic verdict ${bundle.verdict}.`,
      );
    }
    if (output.conflictStatus !== "none" || output.conflictClaimIds.length > 0) {
      return failure(
        "conflict_not_reported",
        "The model reported a conflict that is not in the verified bundle.",
      );
    }
  }

  for (const citationId of output.citations) {
    if (!allowedIds.has(citationId)) invalidCitations.push(citationId);
  }
  for (const claim of output.claims) {
    for (const citationId of claim.citationIds) {
      if (!allowedIds.has(citationId)) invalidCitations.push(citationId);
    }
  }
  for (const claimId of output.conflictClaimIds) {
    if (!allowedIds.has(claimId)) invalidCitations.push(claimId);
  }
  if (invalidCitations.length > 0) {
    return failure(
      "invalid_citation",
      "The model cited evidence that is not in the verified bundle.",
      [...new Set(invalidCitations)],
    );
  }

  for (const relationship of output.relationships) {
    if (!edges.has(edgeKey(relationship.type, relationship.from, relationship.to))) {
      invalidRelationships.push(`${relationship.type}|${relationship.from}|${relationship.to}`);
    }
  }
  if (invalidRelationships.length > 0) {
    return failure(
      "unsupported_relationship",
      "The model asserted a graph relationship that is not an exact verified edge.",
      [],
      [],
      invalidRelationships,
    );
  }

  const citedIds = new Set([
    ...output.citations,
    ...output.claims.flatMap((claim) => claim.citationIds),
    ...output.conflictClaimIds,
  ]);
  const citedNodeIds = new Set<string>();
  for (const entry of bundle.facts) {
    if (entry.status !== "verified" || !citedIds.has(entry.item.bundleId)) continue;
    if (entry.item.kind === "node") citedNodeIds.add(entry.item.graphId);
    else {
      citedNodeIds.add(entry.item.from);
      citedNodeIds.add(entry.item.to);
    }
  }
  for (const entry of bundle.textEvidence) {
    if (entry.status === "verified" && citedIds.has(entry.item.bundleId)) {
      citedNodeIds.add(entry.item.entityId);
    }
  }
  for (const entry of bundle.claims) {
    if (entry.status === "verified" && citedIds.has(entry.item.bundleId)) {
      citedNodeIds.add(entry.item.subjectId);
    }
  }
  const citedUrls = new Set<string>();
  for (const entry of bundle.claims) {
    if (entry.status !== "verified") continue;
    if (!citedIds.has(entry.item.bundleId) && !citedNodeIds.has(entry.item.subjectId)) continue;
    if (entry.item.sourceUrl) {
      const canonical = canonicalHttpUrl(entry.item.sourceUrl);
      if (canonical) citedUrls.add(canonical);
    }
  }
  for (const entry of bundle.textEvidence) {
    if (entry.status !== "verified" || !citedIds.has(entry.item.bundleId)) continue;
    for (const url of entry.item.sourceUrls) {
      const canonical = canonicalHttpUrl(url);
      if (canonical) citedUrls.add(canonical);
    }
  }
  for (const value of output.sourceUrls) {
    const canonical = canonicalHttpUrl(value);
    if (!canonical || !citedUrls.has(canonical)) invalidSourceUrls.push(value);
  }
  for (const value of urlsInText(allText)) {
    const canonical = canonicalHttpUrl(value);
    if (!canonical || !citedUrls.has(canonical)) invalidSourceUrls.push(value);
  }
  if (invalidSourceUrls.length > 0) {
    return failure(
      "invalid_source_url",
      "The model supplied a source URL that is not bound to a cited verified item.",
      [],
      [...new Set(invalidSourceUrls)],
    );
  }

  const citedInProse = citationTokensInText(allText);
  for (const token of citedInProse) {
    if (!allowedIds.has(token)) invalidCitations.push(token);
  }
  if (invalidCitations.length > 0) {
    return failure(
      "invalid_citation",
      "The model prose cited an identifier that is not in the verified bundle.",
      [...new Set(invalidCitations)],
    );
  }

  for (const claim of output.claims) {
    const evidenceText = citedEvidenceText(bundle, claim.citationIds);
    const unsupported = unsupportedTokens(stripReferences(claim.text), evidenceText);
    if (unsupported.length > 0) {
      return failure(
        "unsupported_claim",
        `The claim introduces terms that are not in its cited evidence: ${unsupported
          .slice(0, 8)
          .join(", ")}`,
      );
    }
    const contradictions = evidenceContradictions(
      stripReferences(claim.text),
      bundle,
      claim.citationIds,
      nodes,
    );
    if (contradictions.length > 0) {
      return failure(
        "unsupported_claim",
        `The claim contradicts its cited evidence: ${contradictions.join(", ")}`,
      );
    }
  }

  if (
    !CLAIM_OPTIONAL_VERDICTS.has(bundle.verdict) &&
    (output.citations.length === 0 || output.claims.length === 0)
  ) {
    return failure(
      "unsupported_claim",
      "A non-abstention answer must carry at least one citation and one supported claim.",
    );
  }
  if (ABSTENTION_VERDICTS.has(bundle.verdict) && output.claims.length > 0) {
    return failure(
      "unsupported_claim",
      "An abstention must not carry positive claims that the evidence cannot support.",
    );
  }

  const claimTokens = new Set(
    output.claims.flatMap((claim) => groundingTokens(stripReferences(claim.text))),
  );
  const answerEvidence = [
    citedEvidenceText(bundle, [...citedIds]),
    ...output.claims.map((claim) => stripReferences(claim.text)),
  ].join("\n");
  const answerText = stripReferences(`${output.answer}\n${output.explanation}`);
  const abstentionAnswer = stripReferences(output.answer).trim();
  if (ABSTENTION_VERDICTS.has(bundle.verdict) && !ABSTENTION_ANSWER_START.test(abstentionAnswer)) {
    return failure(
      "unsupported_claim",
      "An abstention must state that the evidence cannot answer the question, not deliver a factual answer.",
    );
  }
  if (ABSTENTION_VERDICTS.has(bundle.verdict)) {
    const assertionError = abstentionAssertionError(abstentionAnswer);
    if (assertionError) {
      return failure("unsupported_claim", assertionError);
    }
  }
  const answerContradictions = evidenceContradictions(answerText, bundle, [...citedIds], nodes);
  if (answerContradictions.length > 0) {
    return failure(
      "unsupported_claim",
      `The answer contradicts its cited evidence: ${answerContradictions.join(", ")}`,
    );
  }
  const answerUnknown = unsupportedTokens(answerText, answerEvidence).filter(
    (token) => !claimTokens.has(token),
  );
  if (answerUnknown.length > 0) {
    return failure(
      "unsupported_claim",
      `The answer introduces terms that are not in the cited evidence: ${answerUnknown
        .slice(0, 8)
        .join(", ")}`,
    );
  }

  const allowedNumbers = numbersForCitations(bundle, [...citedIds]);
  const unsupportedNumbers = numericClaimsSupported(
    stripReferences(`${output.answer}\n${output.explanation}`),
    allowedNumbers,
  );
  const claimNumbers = new Map<string, Set<string>>();
  for (const claim of output.claims) {
    claimNumbers.set(claim.text, numbersForCitations(bundle, claim.citationIds));
  }
  const unsupportedClaimNumbers = output.claims.flatMap((claim) =>
    numericClaimsSupported(
      stripReferences(claim.text),
      claimNumbers.get(claim.text) ?? new Set<string>(),
    ),
  );
  const allUnsupportedNumbers = [...new Set([...unsupportedNumbers, ...unsupportedClaimNumbers])];
  if (allUnsupportedNumbers.length > 0) {
    return failure(
      "unsupported_numeric_claim",
      `The model introduced numbers that are not in the verified evidence: ${allUnsupportedNumbers.join(", ")}`,
    );
  }

  const resultCitations: ReasoningCitation[] = [];
  const seen = new Set<string>();
  for (const citationId of [
    ...output.citations,
    ...output.claims.flatMap((claim) => claim.citationIds),
    ...citedInProse,
  ]) {
    if (seen.has(citationId)) continue;
    const citation = citations.get(citationId);
    if (!citation) continue;
    seen.add(citationId);
    resultCitations.push(citation);
  }
  if (output.verdict === "conflict") {
    for (const conflict of bundle.conflicts) {
      for (const claimId of conflict.claimBundleIds) {
        if (seen.has(claimId)) continue;
        const citation = citations.get(claimId);
        if (!citation) continue;
        seen.add(claimId);
        resultCitations.push(citation);
      }
    }
  }

  const sourceUrls = canonicalHttpUrls([...output.sourceUrls, ...urlsInText(allText)]).slice(0, 40);
  const conflict = conflictSummary(bundle);
  const blockers = [
    ...new Set(
      allEvidenceBlockers(bundle)
        .map((entry) => entry.code)
        .sort(),
    ),
  ];
  const result: ReasoningPayload = {
    validated: true,
    bundleId: bundle.bundleId,
    verdict: output.verdict,
    answer: output.answer,
    explanation: output.explanation,
    citations: resultCitations.slice(0, 80),
    sourceUrls,
    limitations: [
      ...new Set([
        ...bundle.limitations,
        ...(bundle.conclusion
          ? [
              `Deterministic rule ${bundle.conclusion.appliedRule} assigned ${
                bundle.conclusion.verdict ?? "an abstention"
              }${bundle.conclusion.reasonCode ? ` (${bundle.conclusion.reasonCode})` : ""}.`,
            ]
          : []),
        ...(bundle.conflicts.length > 1
          ? [
              `Only the first of ${bundle.conflicts.length} conflicts is shown in the structured conflict metadata.`,
            ]
          : []),
      ]),
    ]
      .slice(0, 30)
      .map((entry) => entry.slice(0, 2_000)),
    conflict,
    path: reasoningTracePath(bundle.conclusion?.pathValidation),
    confidence: output.confidence,
    source: "model",
    fallbackReason: null,
    truncated: bundle.truncated,
    diagnostics: {
      verifiedFacts: bundle.facts.filter((entry) => entry.status === "verified").length,
      unverifiedFacts: bundle.facts.filter((entry) => entry.status !== "verified").length,
      verifiedTextEvidence: bundle.textEvidence.filter((entry) => entry.status === "verified")
        .length,
      unverifiedTextEvidence: bundle.textEvidence.filter((entry) => entry.status !== "verified")
        .length,
      verifiedClaims: bundle.claims.filter((entry) => entry.status === "verified").length,
      unverifiedClaims: bundle.claims.filter((entry) => entry.status !== "verified").length,
      blockers: blockers.slice(0, 60),
      invalidCitations: [],
      invalidSourceUrls: [],
      invalidRelationships: [],
    },
  };
  return { ok: true, result };
}
