/**
 * Deterministic medicine-name resolution and equivalence.
 *
 * The register spells the same medicine several ways: `PARACÉTAMOL` and
 * `PARACETAMOL`, `DOLIPRANE 100MG` and `doliprane 100 mg`, a brand and its DCI,
 * a salt and its base (`AMOXICILLINE TRIHYDRATE EXPRIME EN AMOXICILLINE`), a
 * legal suffix on a holder. This module turns a free-text name into a bounded
 * candidate list, keeps ambiguity visible, and groups products that are
 * equivalent on substance + dosage + form.
 *
 * It is deliberately **not** a similarity search. A nearest-neighbour matcher
 * happily returns `DOLIPRANE` for `DOLICRANE`; here an exact folded match always
 * wins, and a fuzzy match is only attempted when no exact candidate exists, is
 * bounded by edit distance, and is reported with its distance.
 *
 * Ranking orders a candidate list for display. It never collapses the list: a
 * query with more than one legitimate exact candidate returns
 * `verdict: "ambiguous"` and every candidate.
 */

import {
  DOSAGE_FORMS,
  INGREDIENT_SALT_SUFFIXES,
  foldKgText,
  normalizeDosageForm,
  normalizeIngredientKey,
  normalizeOrganizationKey,
  normalizeStrength,
  slugKey,
  splitSubstances,
  stripStrengthTokens,
} from "./normalize";

export const NAME_RESOLUTION_VERSION = "medicine-name-resolution-v1";

export type NameEntityKind = "product" | "substance" | "class" | "dossier" | "organization";

export interface NameIndexEntry {
  readonly id: string;
  readonly kind: NameEntityKind;
  /** Display label. For a class this is the ATC code, not the shared class name. */
  readonly label: string;
  readonly aliases: readonly string[];
  /** Product dose string, kept for strength filtering and equivalence. */
  readonly dosage?: string;
  /** Product pharmaceutical form, kept for form filtering and equivalence. */
  readonly form?: string;
  /** Base substance names of a product, after splitting a combination. */
  readonly substances?: readonly string[];
}

export type NameMatchBasis =
  | "exact_id"
  | "exact_label"
  | "exact_alias"
  | "brand_key"
  | "ingredient_key"
  | "organization_key"
  | "atc_code"
  | "registration"
  | "fuzzy";

export type NameVerdict = "resolved" | "ambiguous" | "not_found";

export interface NameResolutionCandidate {
  readonly id: string;
  readonly kind: NameEntityKind;
  readonly label: string;
  readonly matchBasis: NameMatchBasis;
  readonly matchedName: string | null;
  /** Damerau-Levenshtein distance for a fuzzy match; null otherwise. */
  readonly editDistance: number | null;
  /** Lower is better. Deterministic display rank. */
  readonly rank: number;
}

export interface ParsedNameQuery {
  /** The query with strength and form fragments removed. */
  readonly name: string;
  /** First detected dose, normalised, or null. */
  readonly strength: string | null;
  /** Every detected dose token in order, normalised. */
  readonly strengths: readonly string[];
  /** Canonical form key, or null when the query names no form. */
  readonly formKey: string | null;
  /** Upper-case ATC code when the query is exactly one. */
  readonly atcCode: string | null;
  /** Registration-number shape, when the query is exactly one. */
  readonly registration: string | null;
}

export interface NameResolutionResult {
  readonly query: string;
  readonly parsed: ParsedNameQuery;
  readonly verdict: NameVerdict;
  readonly candidates: readonly NameResolutionCandidate[];
  /**
   * Fuzzy rivals that are further than the winning edit distance but still
   * inside the edit-distance budget. They never change the verdict; they are a
   * risk signal for the caller, so a near miss (`XAMOXYL` -> `LAMOXYL` at 1,
   * `CLAMOXYL` at 2) is visible instead of silently discarded.
   */
  readonly nearMatches: readonly NameResolutionCandidate[];
  /** True when the bounded candidate limit dropped a match. */
  readonly truncated: boolean;
  readonly version: string;
}

export interface NameResolutionOptions {
  /** Maximum candidates returned. Defaults to 20. */
  readonly limit?: number;
  /** Restrict every stage to one or more entity kinds. */
  readonly kinds?: readonly NameEntityKind[];
  /** Set false to disable the fuzzy stage. Defaults to true. */
  readonly fuzzy?: boolean;
  /** Maximum Damerau-Levenshtein distance. Defaults to 2. */
  readonly maxEditDistance?: number;
}

export const DEFAULT_NAME_CANDIDATE_LIMIT = 20;
export const MAX_NAME_CANDIDATE_LIMIT = 50;
export const DEFAULT_NAME_MAX_EDIT_DISTANCE = 2;

const STRENGTH_PATTERN =
  /\d+(?:[.,]\d+)?\s*(?:mcg|mui|miu|mg|ml|cl|kg|ui|iu|µg|ug|g|l|%)(?:\s*\/\s*(?:\d+(?:[.,]\d+)?\s*)?(?:mcg|mui|miu|mg|ml|cl|kg|ui|iu|µg|ug|g|l|%))*/giu;
const ATC_PATTERN = /^[A-Z]\d{2}[A-Z]{2}\d{2}$/u;
const REGISTRATION_PATTERN = /\d{2,4}\s*\/\s*\d{2}\s*[A-Z]/u;

const LOCAL_FORM_PATTERNS = [
  {
    key: "comprime_secable",
    label: "Comprimé sécable",
    patterns: ["comp secable", "comp scable"],
  },
];

const DOSAGE_FORM_BY_PATTERN = [
  ...DOSAGE_FORMS.flatMap((definition) =>
    definition.patterns.map((pattern) => ({ definition, pattern })),
  ),
  ...LOCAL_FORM_PATTERNS.flatMap((definition) =>
    definition.patterns.map((pattern) => ({ definition, pattern })),
  ),
].sort((left, right) => right.pattern.length - left.pattern.length);

/**
 * Words that qualify a form or a route but are not part of the brand. They are
 * stripped from the tail of the parsed name, one at a time, so
 * `DICLOFAL ... GASTRO-RESISTANT` and `CLAMOXYPEN POUDRE POUR IV` reduce to
 * their brand. The brand itself is never stemmed.
 */
const TRAILING_FORM_QUALIFIERS = [
  "a liberation prolongee",
  "liberation prolongee",
  "gastro resistants",
  "gastro-resistant",
  "gastro resistant",
  "pour application locale",
  "quadri secables",
  "quadri-secables",
  "quadri secable",
  "quadri-secable",
  "a usage unique",
  "orodispersibles",
  "orodispersible",
  "effervescents",
  "effervescent",
  "solution dermique",
  "suspension buvable",
  "solution buvable",
  "solution injectable",
  "pellicules",
  "pellicule",
  "secables",
  "secable",
  "enrobes",
  "enrobe",
  "dermique",
  "auriculaire",
  "buvable",
  "injectable",
  "sterile",
  "poudre",
  "pdre",
  "solution",
  "suspension",
  "solv",
  "pour",
  "inj",
  "fl",
  "lp",
  "iv",
  "im",
  "vo",
  "sc",
  "de",
  "d",
  "en",
  "et",
  "sol",
  "p",
].sort((left, right) => right.length - left.length);

const TRAILING_QUALIFIER_PATTERN = new RegExp(
  `(?:^|[\\s.,;:()/+-]+)(?:${TRAILING_FORM_QUALIFIERS.map(escapePattern).join("|")})$`,
  "iu",
);

export function stripTrailingFormQualifiers(value: string): string {
  let current = value;
  for (;;) {
    const before = current;
    current = current
      .replace(TRAILING_QUALIFIER_PATTERN, "")
      .replace(/\s+/gu, " ")
      .replace(/^[\s.,;:()/+-]+|[\s.,;:()/+-]+$/gu, "");
    if (current === before) return current;
  }
}

/** Numeric strength tokens of a dosage string, in order. */
export function strengthSignature(value: string): readonly string[] {
  return [...value.matchAll(STRENGTH_PATTERN)].map((match) => normalizeStrength(match[0]));
}

/**
 * Every compact brand key a parsed name can reduce to, one element per
 * qualifier stripped. A brand that legitimately ends in a qualifier word
 * (`FLUMIDE LP`) keeps its full-key candidate, and a form description
 * (`DICLOFAL ... GASTRO-RESISTANT`) still reaches the bare brand.
 */
export function brandKeysFromName(name: string): ReadonlySet<string> {
  const keys = new Set<string>([compact(stripStrengthTokens(name))]);
  let current = name;
  for (;;) {
    const before = current;
    current = current
      .replace(TRAILING_QUALIFIER_PATTERN, "")
      .replace(/\s+/gu, " ")
      .replace(/^[\s.,;:()/+-]+|[\s.,;:()/+-]+$/gu, "");
    if (current === before) break;
    keys.add(compact(stripStrengthTokens(current)));
  }
  return keys;
}

function escapePattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

/** Detect a known pharmaceutical form inside a free-text name. */
export function detectDosageForm(value: string): { key: string; label: string } | null {
  const folded = foldKgText(value);
  for (const { definition, pattern } of DOSAGE_FORM_BY_PATTERN) {
    if (new RegExp(`(?:^|[^a-z0-9])${escapePattern(pattern)}(?:$|[^a-z0-9])`, "u").test(folded)) {
      return { key: definition.key, label: definition.label };
    }
  }
  return null;
}

/** Split a query into name, strength, form, ATC code and registration shape. */
export function parseNameQuery(value: string): ParsedNameQuery {
  const trimmed = value.trim();
  const atc = trimmed.toUpperCase();
  if (ATC_PATTERN.test(atc)) {
    return {
      name: atc,
      strength: null,
      strengths: [],
      formKey: null,
      atcCode: atc,
      registration: null,
    };
  }

  const registration = REGISTRATION_PATTERN.test(trimmed) ? trimmed : null;
  const fragments = [...trimmed.matchAll(STRENGTH_PATTERN)].map((match) => match[0]);
  const strengths = fragments.map(normalizeStrength);
  const strength = strengths[0] ?? null;

  let name = trimmed;
  for (const fragment of fragments) {
    name = name.replace(fragment, " ");
  }

  const form = detectDosageForm(name);
  if (form) {
    const foldedName = foldKgText(name);
    for (const { pattern } of DOSAGE_FORM_BY_PATTERN) {
      const occurrence = new RegExp(`(?:^|[^a-z0-9])${escapePattern(pattern)}(?=$|[^a-z0-9])`, "u");
      if (occurrence.test(foldedName)) {
        name = foldedName.replace(occurrence, " ");
        break;
      }
    }
  }

  return {
    name: name.replace(/\s+/gu, " ").trim() || trimmed,
    strength,
    strengths,
    formKey: form?.key ?? null,
    atcCode: null,
    registration,
  };
}

/**
 * Salts and hydrates the register writes after a base substance. The shared
 * normaliser covers the common ones; this list adds the spellings that only
 * appear in the Algerian register (`DIHYDRATEE`, `AXETIL`, `HEMIHYDRATE`,
 * `TER-BUTYLAMINE`, `MICRONISEE`) without changing the graph builder's keys.
 */
const EXTENDED_SALT_SUFFIXES: ReadonlySet<string> = new Set([
  ...INGREDIENT_SALT_SUFFIXES,
  "hemihydrate",
  "hemihydratee",
  "sesquihydrate",
  "sesquihydratee",
  "decahydrate",
  "monohydratee",
  "dihydratee",
  "trihydratee",
  "hydratee",
  "axetil",
  "besilate",
  "arginine",
  "erbumine",
  "butylamine",
  "tert",
  "ter",
  "trometamol",
  "tromethamine",
  "micronisee",
  "micronise",
  "micronized",
]);

const LEADING_SALT_PATTERN =
  /^(?:dichlorhydrate|chlorhydrate|bromhydrate|sulfate|sulphate|phosphate|maleate|tartrate|citrate|mesylate|besylate|fumarate|succinate)\s+(?:de\s+|d[' ]\s*)?/u;

const TRAILING_CONNECTOR = new Set(["de", "du", "des", "d", "e"]);

/**
 * One substance, two register spellings. The dossier uses the pharmacopoeial
 * phrase (`acide clavulanique`); several product rows use the salt name
 * (`clavulanate`). Equivalence must not split them.
 */
const SUBSTANCE_SYNONYMS: Readonly<Record<string, string>> = {
  clavulanate: "acide clavulanique",
  "clavulanate de potassium": "acide clavulanique",
  "clavulanate potassique": "acide clavulanique",
};

/**
 * Base substance key: cut a salt explanation, drop a parenthetical, strip a
 * leading or trailing salt/hydrate phrase, then normalise.
 *
 * `AMOXICILLINE TRIHYDRATE EXPRIME EN AMOXICILLINE`,
 * `AMOXICILLINE SODIQUE` and `AMOXICILLINE` all yield `amoxicilline`.
 */
export function substanceKey(value: string): string {
  let folded = foldKgText(value).replace(LEADING_SALT_PATTERN, "");
  folded = folded.split(/\b(?:exprime(?:e)? en|sous forme(?: de)?)\b/u)[0] ?? folded;
  const cleaned = folded
    .replace(/\([^)]*\)/gu, " ")
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  while (words.length > 1) {
    const last = words[words.length - 1]!;
    if (!EXTENDED_SALT_SUFFIXES.has(last) && !TRAILING_CONNECTOR.has(last)) break;
    words.pop();
  }
  const key = words.length > 0 ? words.join(" ") : normalizeIngredientKey(cleaned);
  return SUBSTANCE_SYNONYMS[key] ?? key;
}

/** Sorted, de-duplicated base-substance key set of a combination string. */
export function substanceKeys(value: string | readonly string[]): readonly string[] {
  const parts = (typeof value === "string" ? [value] : value).flatMap(splitSubstances);
  const keys = new Set<string>();
  for (const part of parts) {
    const key = substanceKey(part);
    if (key) keys.add(key);
  }
  return [...keys].sort();
}

function compact(value: string): string {
  return foldKgText(value).replace(/[^\p{L}\p{N}]+/gu, "");
}

/** Damerau-Levenshtein distance with an early exit above `max`. */
export function damerauLevenshtein(left: string, right: string, max = 2): number {
  if (left === right) return 0;
  if (Math.abs(left.length - right.length) > max) return max + 1;
  const rows = left.length + 1;
  const columns = right.length + 1;
  const matrix: number[][] = Array.from({ length: rows }, (_, index) => {
    const row = Array.from({ length: columns }, () => 0);
    row[0] = index;
    return row;
  });
  for (let column = 1; column < columns; column += 1) matrix[0]![column] = column;

  for (let row = 1; row < rows; row += 1) {
    let rowMinimum = Number.POSITIVE_INFINITY;
    for (let column = 1; column < columns; column += 1) {
      const cost = left[row - 1] === right[column - 1] ? 0 : 1;
      let distance = Math.min(
        matrix[row - 1]![column]! + 1,
        matrix[row]![column - 1]! + 1,
        matrix[row - 1]![column - 1]! + cost,
      );
      if (
        row > 1 &&
        column > 1 &&
        left[row - 1] === right[column - 2] &&
        left[row - 2] === right[column - 1]
      ) {
        distance = Math.min(distance, matrix[row - 2]![column - 2]! + 1);
      }
      matrix[row]![column] = distance;
      rowMinimum = Math.min(rowMinimum, distance);
    }
    if (rowMinimum > max) return max + 1;
  }
  return Math.min(matrix[left.length]![right.length]!, max + 1);
}

interface Match {
  readonly entry: NameIndexEntry;
  readonly basis: NameMatchBasis;
  readonly matchedName: string | null;
  readonly distance: number | null;
  readonly rank: number;
}

function candidateLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_NAME_CANDIDATE_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_NAME_CANDIDATE_LIMIT) {
    throw new Error(`Name candidate limit must be between 1 and ${MAX_NAME_CANDIDATE_LIMIT}`);
  }
  return limit;
}

function normalizeOptions(options: NameResolutionOptions): {
  readonly limit: number;
  readonly kinds: ReadonlySet<NameEntityKind> | null;
  readonly fuzzy: boolean;
  readonly maxEditDistance: number;
} {
  const maxEditDistance = options.maxEditDistance ?? DEFAULT_NAME_MAX_EDIT_DISTANCE;
  if (!Number.isInteger(maxEditDistance) || maxEditDistance < 1 || maxEditDistance > 3) {
    throw new Error("Name maxEditDistance must be an integer between 1 and 3");
  }
  return {
    limit: candidateLimit(options.limit),
    kinds: options.kinds && options.kinds.length > 0 ? new Set(options.kinds) : null,
    fuzzy: options.fuzzy ?? true,
    maxEditDistance,
  };
}

function allowed(entry: NameIndexEntry, kinds: ReadonlySet<NameEntityKind> | null): boolean {
  return kinds === null || kinds.has(entry.kind);
}

function toCandidate(match: Match): NameResolutionCandidate {
  return {
    id: match.entry.id,
    kind: match.entry.kind,
    label: match.entry.label,
    matchBasis: match.basis,
    matchedName: match.matchedName,
    editDistance: match.distance,
    rank: match.rank,
  };
}

function formKeyMatches(queryKey: string, entryKey: string): boolean {
  if (queryKey === entryKey) return true;
  const entryTokens = new Set(entryKey.split("_").filter(Boolean));
  const queryTokens = queryKey.split("_").filter(Boolean);
  return queryTokens.length > 0 && queryTokens.every((token) => entryTokens.has(token));
}

function productMatchesStrength(
  entry: NameIndexEntry,
  strengths: readonly string[],
  formKey: string | null,
): boolean {
  if (entry.kind !== "product") return true;
  if (strengths.length > 0) {
    const entryStrengths = strengthSignature(entry.dosage ?? "");
    if (entryStrengths.length < strengths.length) return false;
    for (const [index, strength] of strengths.entries()) {
      if (entryStrengths[index] !== strength) return false;
    }
  }
  if (formKey !== null && !formKeyMatches(formKey, normalizeDosageForm(entry.form ?? "").key)) {
    return false;
  }
  return true;
}

function tokenSet(value: string): Set<string> {
  return new Set(
    foldKgText(value)
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean),
  );
}

/** Tokens that identify a substance name, ignoring register decoration. */
function substanceTokenSet(value: string): ReadonlySet<string> {
  return tokenSet(value.replace(/\([^)]*\)/gu, " ").replace(/\*/gu, " "));
}

/**
 * Resolve a name against a caller-supplied index.
 *
 * Stages, in order: canonical id, ATC code, registration number, exact
 * label/alias, brand key, ingredient key, organisation key, bounded fuzzy. The
 * first stage that yields a match ends the search, so a typo never competes
 * with a real exact name.
 */
export function resolveMedicineName(
  query: string,
  entries: readonly NameIndexEntry[],
  options: NameResolutionOptions = {},
): NameResolutionResult {
  const { limit, kinds, fuzzy, maxEditDistance } = normalizeOptions(options);
  const parsed = parseNameQuery(query);
  const folded = foldKgText(query);
  const compacted = compact(query);
  const matches: Match[] = [];
  const seen = new Set<string>();

  const add = (
    entry: NameIndexEntry,
    basis: NameMatchBasis,
    matchedName: string | null,
    rank: number,
    distance: number | null = null,
  ): void => {
    if (!allowed(entry, kinds)) return;
    if (seen.has(entry.id)) return;
    if (!productMatchesStrength(entry, parsed.strengths, parsed.formKey)) return;
    seen.add(entry.id);
    matches.push({ entry, basis, matchedName, rank, distance });
  };

  // 1. Canonical id.
  for (const entry of entries) {
    if (foldKgText(entry.id) === folded) add(entry, "exact_id", null, 0);
  }

  // 2. ATC code.
  if (parsed.atcCode) {
    for (const entry of entries) {
      if (entry.kind !== "class") continue;
      const code = foldKgText(entry.label).toUpperCase();
      const alias = entry.aliases.some(
        (value) => foldKgText(value).toUpperCase() === parsed.atcCode,
      );
      if (code === parsed.atcCode || alias) add(entry, "atc_code", parsed.atcCode, 4);
    }
  }

  // 3. Registration number. A product carries the register identifier as an
  //    alias, and `parseNameQuery` only reports one when the whole query has
  //    the registration shape, so ordinary names cannot reach this stage.
  if (matches.length === 0 && parsed.registration) {
    const target = foldKgText(parsed.registration);
    for (const entry of entries) {
      if (entry.kind !== "product") continue;
      if (entry.aliases.some((value) => foldKgText(value) === target)) {
        add(entry, "registration", parsed.registration, 4);
      }
    }
  }

  // 4. Exact label or alias.
  if (matches.length === 0) {
    for (const entry of entries) {
      if (foldKgText(entry.label) === folded) {
        add(entry, "exact_label", entry.label, 1);
        continue;
      }
      if (entry.aliases.some((value) => foldKgText(value) === folded)) {
        add(entry, "exact_alias", entry.label, 2);
      }
    }
  }

  // 5. Spelling siblings of an exact substance label. Register rows repeat the
  //    same salt with a redundant parenthetical or asterisks
  //    (`PERINDOPRIL ARGININE` / `PERINDOPRIL ARGININE (PERINDOPRIL)`), and an
  //    exact name must return both rather than silently picking one row.
  if (matches.length > 0 && matches.every((match) => match.entry.kind === "substance")) {
    const queryTokens = substanceTokenSet(parsed.name);
    for (const entry of entries) {
      if (entry.kind !== "substance") continue;
      const entryTokens = substanceTokenSet(entry.label);
      if (entryTokens.size !== queryTokens.size) continue;
      let same = true;
      for (const token of queryTokens) {
        if (!entryTokens.has(token)) {
          same = false;
          break;
        }
      }
      if (same) add(entry, "exact_label", entry.label, 1);
    }
  }

  // 6. Compact / brand key: catches missing spaces, punctuation and strength
  //    suffixes that the exact stage did not. Two keys are tried: the name with
  //    its trailing form qualifiers and the name without them, so a brand that
  //    legitimately ends in `LP` still matches while `DICLOFAL ... GASTRO-
  //    RESISTANT` also reduces to `DICLOFAL`.
  if (matches.length === 0) {
    const brandKeys = brandKeysFromName(parsed.name);
    for (const entry of entries) {
      if (entry.kind !== "product") continue;
      if (brandKeys.has(compact(stripStrengthTokens(entry.label)))) {
        add(entry, "brand_key", entry.label, 3);
      }
    }
  }

  // 7. Ingredient key: a DCI, a salt of it, or a combination. A salt query
  //    ranks the salt it names above the plain base substance.
  if (matches.length === 0) {
    const queryKeys = substanceKeys(parsed.name);
    if (queryKeys.length > 0) {
      const queryTokens = tokenSet(parsed.name);
      for (const entry of entries) {
        if (entry.kind !== "substance") continue;
        const entryKey = substanceKey(entry.label);
        if (!queryKeys.includes(entryKey)) continue;
        const labelTokens = tokenSet(entry.label);
        let shared = 0;
        for (const token of queryTokens) {
          if (labelTokens.has(token)) shared += 1;
        }
        const rank = 5 + Math.max(0, queryTokens.size - shared);
        add(entry, "ingredient_key", entry.label, rank);
      }
    }
  }

  // 8. Organisation key: drop a legal prefix/suffix.
  if (matches.length === 0) {
    const orgKey = normalizeOrganizationKey(parsed.name);
    if (orgKey) {
      for (const entry of entries) {
        if (entry.kind !== "organization") continue;
        if (normalizeOrganizationKey(entry.label) === orgKey) {
          add(entry, "organization_key", entry.label, 5);
        }
      }
    }
  }

  // 9. Bounded fuzzy match, only when nothing exact survived. Rivals at the
  //    winning distance decide the verdict; rivals further away are reported
  //    as a risk signal but never override the nearest match.
  let nearMatches: readonly NameResolutionCandidate[] = [];
  if (matches.length === 0 && fuzzy && compacted.length >= 4) {
    const comparison = compact(parsed.name);
    const pool: Match[] = [];
    for (const entry of entries) {
      if (!allowed(entry, kinds)) continue;
      if (entry.kind === "dossier") continue;
      const target = compact(entry.label);
      if (target.length === 0) continue;
      const distance = damerauLevenshtein(comparison, target, maxEditDistance);
      if (distance > maxEditDistance) continue;
      if (!productMatchesStrength(entry, parsed.strengths, parsed.formKey)) continue;
      pool.push({
        entry,
        basis: "fuzzy",
        matchedName: entry.label,
        distance,
        rank: 10 + distance,
      });
    }
    pool.sort(
      (left, right) =>
        (left.distance ?? 0) - (right.distance ?? 0) ||
        left.entry.label.length - right.entry.label.length ||
        left.entry.kind.localeCompare(right.entry.kind) ||
        left.entry.id.localeCompare(right.entry.id),
    );
    const bestDistance = pool[0]?.distance ?? null;
    for (const match of pool) {
      if (match.distance !== bestDistance) break;
      add(match.entry, "fuzzy", match.matchedName, match.rank, match.distance);
    }
    const near = new Map<string, Match>();
    for (const match of pool) {
      if (match.distance === bestDistance) continue;
      if (!near.has(match.entry.id)) near.set(match.entry.id, match);
    }
    nearMatches = [...near.values()].slice(0, limit).map(toCandidate);
  }

  matches.sort(
    (left, right) =>
      left.rank - right.rank ||
      left.entry.label.length - right.entry.label.length ||
      left.entry.id.localeCompare(right.entry.id),
  );
  const candidates = matches.slice(0, limit).map(toCandidate);

  const verdict: NameVerdict =
    matches.length === 0 ? "not_found" : matches.length === 1 ? "resolved" : "ambiguous";

  return {
    query,
    parsed,
    verdict,
    candidates,
    nearMatches,
    truncated: matches.length > limit,
    version: NAME_RESOLUTION_VERSION,
  };
}

export interface NameEquivalenceGroup {
  readonly key: string;
  readonly substanceKeys: readonly string[];
  readonly strength: string;
  readonly formKey: string;
  readonly productIds: readonly string[];
}

function productGroupKey(entry: NameIndexEntry): string | null {
  if (entry.kind !== "product") return null;
  const keys = substanceKeys(entry.substances ?? []);
  if (keys.length === 0) return null;
  return [
    keys.join("+"),
    normalizeStrength(entry.dosage ?? ""),
    normalizeDosageForm(entry.form ?? "").key,
  ].join("|");
}

/**
 * Products equivalent to `entryId` on base substance + dosage + form.
 *
 * `same substance` means the salt and the `EXPRIME EN` explanation are removed,
 * so `AMOXICILLINE TRIHYDRATE EXPRIME EN AMOXICILLINE` and
 * `AMOXICILLINE SODIQUE` are the same substance. A different dose or a
 * different form is a different product, not an equivalent.
 */
export function findEquivalentProducts(
  entryId: string,
  entries: readonly NameIndexEntry[],
): NameEquivalenceGroup | null {
  const target = entries.find((entry) => entry.id === entryId && entry.kind === "product");
  if (!target) return null;
  const key = productGroupKey(target);
  if (!key) return null;

  const [substancesPart, strength, formKey] = key.split("|");
  const productIds = entries
    .filter((entry) => entry.kind === "product" && productGroupKey(entry) === key)
    .map((entry) => entry.id)
    .sort();

  return {
    key,
    substanceKeys: (substancesPart ?? "").split("+").filter(Boolean),
    strength: strength ?? "",
    formKey: formKey ?? "",
    productIds,
  };
}

/** Group every product by substance + dosage + form, for index diagnostics. */
export function groupEquivalentProducts(
  entries: readonly NameIndexEntry[],
): readonly NameEquivalenceGroup[] {
  const groups = new Map<string, NameIndexEntry[]>();
  for (const entry of entries) {
    const key = productGroupKey(entry);
    if (!key) continue;
    const current = groups.get(key) ?? [];
    current.push(entry);
    groups.set(key, current);
  }
  return [...groups.entries()]
    .map(([key, members]) => {
      const [substancesPart, strength, formKey] = key.split("|");
      return {
        key,
        substanceKeys: (substancesPart ?? "").split("+").filter(Boolean),
        strength: strength ?? "",
        formKey: formKey ?? "",
        productIds: members.map((entry) => entry.id).sort(),
      };
    })
    .sort((left, right) => left.key.localeCompare(right.key));
}

/** Export for diagnostics and tests; the slug helper keeps keys comparable. */
export function nameKey(value: string): string {
  return slugKey(value);
}
