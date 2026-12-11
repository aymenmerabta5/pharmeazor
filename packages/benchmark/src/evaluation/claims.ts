/**
 * Claim segmentation and lexical helpers shared by the deterministic citation
 * metrics and the faithfulness judge.
 *
 * A "claim" here is a sentence-level span of an answer. It is a surface unit,
 * not a logical proposition: the splitter is punctuation-based and makes no
 * attempt to resolve coreference or to merge two sentences that state one fact.
 * The faithfulness judge does its own decomposition; this splitter exists so
 * the citation proxy can attach a marker to the span it follows.
 */
import { normalize } from "./text-normalize";
import { normalizeCitationMarkers } from "./grounding";

export interface ClaimSpan {
  /** Position of the claim in the answer, 0-based. */
  index: number;
  /** Claim text as written, citation markers included. */
  text: string;
  /** Canonical evidence ids cited inside this claim, in order of appearance. */
  citations: string[];
}

/**
 * Common words that never act as a support anchor. Stems shorter than four
 * characters are dropped by `contentTokens` anyway; this list keeps the
 * frequent longer words from inflating a lexical overlap.
 */
const STOPWORDS = new Set([
  // French
  "alors",
  "ainsi",
  "apres",
  "aussi",
  "autre",
  "autres",
  "avant",
  "avec",
  "avoir",
  "bien",
  "cela",
  "celle",
  "celui",
  "cette",
  "ces",
  "chez",
  "comme",
  "dans",
  "depuis",
  "des",
  "deux",
  "doit",
  "doivent",
  "donc",
  "dont",
  "elle",
  "elles",
  "encore",
  "entre",
  "etre",
  "fait",
  "faire",
  "fois",
  "leur",
  "leurs",
  "lors",
  "meme",
  "moins",
  "nous",
  "parce",
  "peut",
  "peuvent",
  "plus",
  "pour",
  "presque",
  "quand",
  "quel",
  "quelle",
  "quelles",
  "quels",
  "sans",
  "selon",
  "seule",
  "seulement",
  "sont",
  "sous",
  "sur",
  "tous",
  "toute",
  "toutes",
  "tout",
  "vers",
  "voici",
  "voir",
  "vous",
  // English
  "about",
  "after",
  "also",
  "and",
  "another",
  "answer",
  "because",
  "been",
  "before",
  "being",
  "between",
  "both",
  "could",
  "does",
  "during",
  "each",
  "from",
  "have",
  "into",
  "less",
  "least",
  "many",
  "might",
  "more",
  "most",
  "must",
  "never",
  "only",
  "other",
  "over",
  "same",
  "shall",
  "should",
  "some",
  "such",
  "than",
  "that",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "this",
  "those",
  "through",
  "under",
  "until",
  "very",
  "what",
  "when",
  "where",
  "which",
  "while",
  "will",
  "with",
  "without",
  "would",
  "your",
]);

/** Abbreviations whose trailing period does not end a sentence. */
const ABBREVIATIONS = new Set([
  "al",
  "approx",
  "cf",
  "dr",
  "ed",
  "env",
  "etc",
  "ex",
  "fig",
  "max",
  "min",
  "mme",
  "mlle",
  "no",
  "p",
  "pp",
  "pr",
  "resp",
  "vs",
]);

/**
 * Lowercase ASCII word tokens of at least four characters, minus stopwords and
 * pure digits. Numbers are compared separately with `extractNumbers`, which
 * keeps their unit.
 */
export function contentTokens(text: string): string[] {
  const out: string[] = [];
  for (const match of normalize(text).matchAll(/[a-z0-9]+/g)) {
    const token = match[0];
    if (token.length < 4) continue;
    if (/^[0-9]+$/.test(token)) continue;
    if (STOPWORDS.has(token)) continue;
    out.push(token);
  }
  return out;
}

export function tokenSet(text: string): Set<string> {
  return new Set(contentTokens(text));
}

/** Latin-script claims can be compared lexically; Arabic ones cannot by tokens. */
export function scriptOf(text: string): "latin" | "arabic" | "other" {
  let latin = 0;
  let arabic = 0;
  for (const char of text) {
    if (/[A-Za-z\u00C0-\u024F]/.test(char)) latin += 1;
    else if (/[\u0600-\u06FF]/.test(char)) arabic += 1;
  }
  if (latin === 0 && arabic === 0) return "other";
  return latin >= arabic ? "latin" : "arabic";
}

function isAbbreviation(line: string, dotIndex: number): boolean {
  const before = line.slice(0, dotIndex);
  if (/(?:^|\s)(?:e\.g|i\.e|p\.\s*ex)$/i.test(before)) return true;
  const token = before.match(/([A-Za-z\u00C0-\u024F]+)$/)?.[1]?.toLowerCase();
  return token !== undefined && ABBREVIATIONS.has(token);
}

/** Splits one line on sentence punctuation, keeping `;` as a claim boundary. */
export function splitSentences(line: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (const match of line.matchAll(/[.!?;](?=\s|$)/g)) {
    const index = match.index ?? 0;
    if (match[0] === "." && isAbbreviation(line, index)) continue;
    const piece = line.slice(start, index + 1).trim();
    if (piece) out.push(piece);
    start = index + 1;
  }
  const rest = line.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}

/**
 * Splits an answer into sentence claims. Citation brackets are first folded
 * into the canonical `[E#]` shape so a marker written as 【E1】 or [**E1**] is
 * still attached to its claim. Markdown headings and list markers are dropped
 * from the claim text.
 */
export function splitClaims(answer: string): ClaimSpan[] {
  const normalized = normalizeCitationMarkers(answer);
  const claims: ClaimSpan[] = [];
  for (const line of normalized.split(/\r?\n/)) {
    const stripped = line.replace(/^\s{0,3}(?:#{1,6}\s*|[-*\u2022]\s+|\d+[.)]\s+)/, "").trim();
    if (!stripped) continue;
    for (const sentence of splitSentences(stripped)) {
      if (!/[A-Za-z\u00C0-\u024F\u0600-\u06FF0-9]/.test(sentence)) continue;
      const citations: string[] = [];
      for (const match of sentence.matchAll(/\[E([0-9]{1,2})\]/g)) {
        const id = `E${match[1]}`;
        if (!citations.includes(id)) citations.push(id);
      }
      claims.push({ index: claims.length, text: sentence, citations });
    }
  }
  return claims;
}
