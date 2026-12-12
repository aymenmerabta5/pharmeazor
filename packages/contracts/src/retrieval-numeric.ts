/**
 * Deterministic clinical-number extraction, shared by both answer paths.
 *
 * The graph reasoning path refuses an answer that introduces a number its
 * cited evidence does not contain. The conversational corpus path applies the
 * same rule: the harness checks the finished reply and the browser shows the
 * finding on the answer a reader is looking at. One implementation, one
 * definition of "significant".
 *
 * A number is significant when it is a count of two or more digits, carries a
 * decimal part, is followed by a clinical unit or frequency phrase, or is
 * spelled out (`deux fois`, `one tablet`) directly before such a unit. A lone
 * `3` in prose is not a clinical claim; `3 mg` is. Digits in Arabic-Indic,
 * Extended Arabic-Indic and fullwidth forms are normalized to ASCII before
 * comparison, so a passage in Arabic and an answer in French compare on the
 * same value.
 *
 * Comparison is unit-aware. Every claim carries a canonical `dimension` —
 * the folded unit expression that followed it (`mg`, `mcg`, `ml`, `mg/kg`,
 * `%`, `cp`, `h`, `/j`, ...), or `""` for a bare number — and the allowed set
 * is keyed by `value|dimension`. Synonyms fold onto one canonical unit
 * (`milligramme` -> `mg`, `µg`/`microgramme` -> `mcg`, `millilitre` -> `ml`,
 * `comprimé` -> `cp`), but units are never converted into one another: no
 * scaling is applied, so `500 mg` is not grounded by `500 ml` (different
 * dimension: volume, not mass) nor by `500 mcg` (same mass family, different
 * canonical unit). A bare answer number is grounded by any allowed number of
 * the same value, unit unknown or not; a bare allowed number (a passage that
 * states the value without a unit) grounds a unit answer, but an allowed
 * number carrying a *different* unit never does.
 *
 * `numericClaimSet` returns a dual set for compatibility: each claim adds
 * both its plain normalized value and its `value|dimension` key. Older
 * consumers that only ask `set.has(value)` (the reasoning validator copies
 * the set) keep working, while `unsupportedNumericClaims` reads the keyed
 * entries and lets a mismatched dimension dominate the plain entry. Callers
 * that hand-build an allowed list of plain values (`["500"]`) keep the
 * value-only behaviour; callers that pass keyed entries (`["500|ml"]`) get
 * the unit-aware behaviour.
 *
 * This module is pure: it parses text and compares values. It does not decide
 * what an unsupported number means for the answer; the caller does. Whether
 * the check runs at all is also the caller's decision — the harness guard and
 * the evidence projection run it on every answer, searched or not.
 */

/**
 * One numeric token: digits, optionally grouped by thousands (`4 000`), with
 * an optional decimal part. Grouping needs exactly three digits per group so
 * `500 mg 2 fois` never merges two claims into one.
 */
const NUMBER = /\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?|\d+(?:[.,]\d+)?/gu;

/**
 * Characters that can continue a reference token.
 *
 * Corpus ids (`MED009__SRC_ANPP_RCP__DOC002__smpc#indications-0#1`), ATC codes
 * (`N02BE01`) and document numbers (`DOC002`) carry digits that are not
 * clinical quantities. A number inside such a token is a reference, not a
 * claim; a quantity starts with a digit, so `500mg` and `2.4%` stay claims.
 */
const IDENTIFIER_BODY = /[A-Za-z0-9_:#-]/u;
const IDENTIFIER_HEAD = /[A-Za-z_]/u;

/**
 * A zero-padded integer is a reference, not a quantity — unless a unit
 * follows it.
 *
 * Document numbers, section ordinals and date parts are written `002`, `05`,
 * `007`; a clinical quantity is normally never zero-padded (`0,5 g`, not
 * `05 g`). But `05 mg` with its unit *is* a quantity, so the exclusion only
 * applies to a bare zero-padded token: `05` alone stays a reference even
 * when the answer writes it without its `DOC` prefix, while `05 mg` is a
 * claim comparable to `5 mg`.
 */
const ZERO_PADDED = /^0\d+$/u;

function startsInsideIdentifier(text: string, index: number): boolean {
  let start = index;
  while (start > 0 && IDENTIFIER_BODY.test(text[start - 1] ?? "")) start -= 1;
  return IDENTIFIER_HEAD.test(text[start] ?? "");
}

/** Comparable form of a written token: `1,5`/`1.5` -> `1.5`, `05` -> `5`, `4 000` -> `4000`. */
function canonicalNormalized(value: string): string {
  return value
    .replace(/[ \u00a0\u202f]/gu, "")
    .replace(",", ".")
    .replace(/^0+(?=\d)/u, "");
}

/**
 * Canonical unit tokens, longest and most specific first. Each pattern is
 * anchored and refuses a following letter, so `g` never eats the head of
 * `gélule` and `min` never eats `minimum`. Synonym folding lives here:
 * French and English spellings, abbreviations and the Arabic unit words the
 * corpus carries all fold onto one canonical unit per dimension.
 */
const UNIT_TOKEN_ENTRIES: readonly (readonly [canonical: string, pattern: RegExp])[] = [
  ["mcg", /^(?:microgrammes?|micrograms?|mcg|µg|μg|ug)(?!\p{L})/iu],
  ["mg", /^(?:milligrammes?|milligrams?|mg|ملليغرام(?:ات)?|ميليغرام(?:ات)?|ملغ|مغ)(?!\p{L})/iu],
  ["ng", /^(?:nanogrammes?|nanograms?|ng)(?!\p{L})/iu],
  ["kg", /^(?:kilogrammes?|kilograms?|kg|كيلوغرام(?:ات)?)(?!\p{L})/iu],
  ["g", /^(?:grammes?|grams?|غرام(?:ات|ا)?|غ|g)(?!\p{L})/iu],
  ["ml", /^(?:millilitres?|milliliters?|مليلتر|ملليلتر|مل|ml)(?!\p{L})/iu],
  ["cl", /^(?:centilitres?|centiliters?|cl)(?!\p{L})/iu],
  ["l", /^(?:litres?|liters?|لتر|l)(?!\p{L})/iu],
  ["min", /^(?:minutes?|mins?|min)(?!\p{L})/iu],
  ["h", /^(?:heures?|hours?|hrs?|h)(?!\p{L})/iu],
  ["j", /^(?:jours?|days?|j)(?!\p{L})/iu],
  ["sem", /^(?:semaines?|weeks?|sem)(?!\p{L})/iu],
  ["mois", /^(?:mois|months?)(?!\p{L})/iu],
  ["an", /^(?:ans?|years?|yrs?)(?!\p{L})/iu],
  ["s", /^(?:secondes?|seconds?|secs?|s)(?!\p{L})/iu],
  ["cp", /^(?:comprim[ée]s?|tablets?|cp)(?!\p{L})/iu],
  ["gelule", /^(?:g[éeê]lules?|capsules?)(?!\p{L})/iu],
  ["fois", /^(?:fois|times?)(?!\p{L})/iu],
  // Plural only: singular `dose` is the common noun in `une dose de 500 mg`,
  // where counting the article would manufacture a claim.
  ["prise", /^(?:prises|doses)(?!\p{L})/iu],
  ["ui", /^(?:unités?|unites?|units?|ui|iu)(?!\p{L})/iu],
];
const UNIT_TOKENS: readonly { readonly canonical: string; readonly pattern: RegExp }[] =
  UNIT_TOKEN_ENTRIES.map(([canonical, pattern]) => ({ canonical, pattern }));

/** Standalone frequency phrases a regimen uses in place of a unit symbol. */
const FREQUENCY_PHRASE =
  /^(?:par\s+(?:jours?|j|semaines?|sem)|per\s+(?:days?|weeks?)|daily|weekly)(?!\p{L})/iu;
const WEEKLY_PHRASE = /semaine|week|sem/iu;
const PERCENT_PHRASE = /^(?:pour\s+cent|per\s+cent|percent|pourcent)(?!\p{L})/iu;

function matchUnitToken(
  text: string,
): { readonly canonical: string; readonly length: number } | null {
  for (const token of UNIT_TOKENS) {
    const match = token.pattern.exec(text);
    if (match) return { canonical: token.canonical, length: match[0].length };
  }
  return null;
}

/**
 * The canonical dimension immediately after a number, or `""` for none.
 *
 * Compound units join with `/` and compare as one string after folding:
 * `12,5 mg/kg`, `500 µg/kg/min` and `10 ml/h` keep their whole expression,
 * so milligrams per kilogram never matches plain milligrams. A leading `/`
 * is a rate (`3/j`, `3 par jour` -> `/j`), kept distinct from a bare
 * duration (`3 jours` -> `j`). `×` is kept as its own dimension so
 * `2 × 500 mg` reads as a claim about the multiplier as well as the dose.
 */
export function numericDimensionAfter(after: string): string {
  const rest = after.replace(/^\s+/u, "");
  if (rest.length === 0) return "";
  if (rest.startsWith("%") || rest.startsWith("٪")) return "%";
  if (PERCENT_PHRASE.test(rest)) return "%";
  if (rest.startsWith("/")) {
    const token = matchUnitToken(rest.slice(1).replace(/^\s+/u, ""));
    return token ? `/${token.canonical}` : "";
  }
  if (rest.startsWith("×")) return "×";
  const phrase = FREQUENCY_PHRASE.exec(rest);
  if (phrase) return WEEKLY_PHRASE.test(phrase[0]) ? "/sem" : "/j";

  const parts: string[] = [];
  let remaining = rest;
  for (;;) {
    const token = matchUnitToken(remaining);
    if (!token) break;
    parts.push(token.canonical);
    remaining = remaining.slice(token.length).replace(/^\s+/u, "");
    if (!remaining.startsWith("/")) break;
    const afterSlash = remaining.slice(1).replace(/^\s+/u, "");
    if (!matchUnitToken(afterSlash)) break;
    remaining = afterSlash;
  }
  return parts.join("/");
}

/** One numeric token, as written and as compared. */
export interface NumericClaim {
  /** The token exactly as written, with digits normalized to ASCII. */
  readonly value: string;
  /** The comparable value: `1,5` and `1.5` both become `1.5`. */
  readonly normalized: string;
  /**
   * The canonical unit expression after the number, folded across synonyms
   * (`milligramme` -> `mg`, `µg` -> `mcg`, `comprimé` -> `cp`), compounds
   * kept whole (`mg/kg`), or `""` when no unit follows. Dimensions are
   * categories by family — mass (`mg`, `mcg`, `g`, `kg`), volume (`ml`,
   * `l`), time (`h`, `min`, `j`), frequency (`/j`, `fois`), count (`cp`,
   * `gelule`) and percent (`%`) — and they are never converted into one
   * another.
   */
  readonly dimension: string;
  /** Character offset in the normalized text. */
  readonly index: number;
}

/** Map Arabic-Indic, Extended Arabic-Indic and fullwidth digits onto ASCII. */
export function normalizeNumericDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]/gu, (character) => {
    const code = character.charCodeAt(0);
    const base = code >= 0xff10 ? 0xff10 : code >= 0x06f0 ? 0x06f0 : 0x0660;
    return String(code - base);
  });
}

/**
 * Spelled-out numbers (French and English), significant only directly
 * before a unit or frequency word. The bare word is an article as often as
 * a quantity (`un médicament`, `one moment`), so a spelled claim requires
 * the unit that follows it; `un comprimé` and `deux fois par jour` are
 * clinical claims and do count.
 */
const SPELLED_NUMBERS: ReadonlyMap<string, string> = new Map([
  // French
  ["un", "1"],
  ["une", "1"],
  ["deux", "2"],
  ["trois", "3"],
  ["quatre", "4"],
  ["cinq", "5"],
  ["six", "6"],
  ["sept", "7"],
  ["huit", "8"],
  ["neuf", "9"],
  ["dix", "10"],
  ["onze", "11"],
  ["douze", "12"],
  ["treize", "13"],
  ["quatorze", "14"],
  ["quinze", "15"],
  ["seize", "16"],
  ["vingt", "20"],
  ["trente", "30"],
  ["quarante", "40"],
  ["cinquante", "50"],
  ["cent", "100"],
  // English
  ["one", "1"],
  ["two", "2"],
  ["three", "3"],
  ["four", "4"],
  ["five", "5"],
  ["seven", "7"],
  ["eight", "8"],
  ["nine", "9"],
  ["ten", "10"],
  ["eleven", "11"],
  ["twelve", "12"],
  ["thirteen", "13"],
  ["fourteen", "14"],
  ["fifteen", "15"],
  ["sixteen", "16"],
  ["seventeen", "17"],
  ["eighteen", "18"],
  ["nineteen", "19"],
  ["twenty", "20"],
  ["thirty", "30"],
  ["forty", "40"],
  ["fifty", "50"],
  ["hundred", "100"],
]);
const SPELLED_PATTERN = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:${[...SPELLED_NUMBERS.keys()].join("|")})(?![\\p{L}\\p{N}])`,
  "giu",
);

/** True when a token reads as a clinical quantity rather than a bare digit. */
export function isSignificantNumericClaim(value: string, after: string): boolean {
  return /^\d{2,}$/u.test(value) || /[.,]/u.test(value) || numericDimensionAfter(after) !== "";
}

function digitClaimsOfNormalized(normalized: string): NumericClaim[] {
  const claims: NumericClaim[] = [];
  for (const match of normalized.matchAll(NUMBER)) {
    const value = match[0];
    const index = match.index ?? 0;
    claims.push({
      value,
      normalized: canonicalNormalized(value),
      dimension: numericDimensionAfter(normalized.slice(index + value.length)),
      index,
    });
  }
  return claims;
}

function spelledClaimsOfNormalized(normalized: string): NumericClaim[] {
  const claims: NumericClaim[] = [];
  for (const match of normalized.matchAll(SPELLED_PATTERN)) {
    const word = match[0];
    const digit = SPELLED_NUMBERS.get(word.toLowerCase());
    if (digit === undefined) continue;
    const index = match.index ?? 0;
    const dimension = numericDimensionAfter(normalized.slice(index + word.length));
    if (dimension === "") continue;
    claims.push({ value: word, normalized: digit, dimension, index });
  }
  return claims;
}

function isReferenceClaim(normalized: string, claim: NumericClaim): boolean {
  if (startsInsideIdentifier(normalized, claim.index)) return true;
  // A bare zero-padded token is a document/section reference, never a
  // quantity; with a unit it is a quantity (`05 mg`).
  return ZERO_PADDED.test(claim.value) && claim.dimension === "";
}

/** Every numeric token in `text`, significant or not. */
export function numericClaims(text: string): NumericClaim[] {
  const normalized = normalizeNumericDigits(text);
  return [...digitClaimsOfNormalized(normalized), ...spelledClaimsOfNormalized(normalized)].sort(
    (left, right) => left.index - right.index,
  );
}

/** Only the numeric tokens that carry a clinical claim. */
export function significantNumericClaims(text: string): NumericClaim[] {
  const normalized = normalizeNumericDigits(text);
  const claims: NumericClaim[] = [];
  for (const claim of digitClaimsOfNormalized(normalized)) {
    if (isReferenceClaim(normalized, claim)) continue;
    const after = normalized.slice(claim.index + claim.value.length);
    if (!isSignificantNumericClaim(claim.value, after)) continue;
    claims.push(claim);
  }
  claims.push(...spelledClaimsOfNormalized(normalized));
  return claims.sort((left, right) => left.index - right.index);
}

/**
 * The comparable numbers an evidence set contains, dual-represented.
 *
 * Each claim contributes its plain normalized value and its
 * `value|dimension` key (see the module note): the plain entry keeps
 * value-only consumers working, the key keeps the comparison unit-aware.
 * Every token is collected, not only the significant ones: a passage that
 * states `5 mg` grounds an answer's `5`, and a passage year in `2021-11-29`
 * grounds a citation stamp copied verbatim.
 */
export function numericClaimSet(texts: Iterable<string | null | undefined>): Set<string> {
  const numbers = new Set<string>();
  const add = (claim: NumericClaim): void => {
    numbers.add(claim.normalized);
    numbers.add(`${claim.normalized}|${claim.dimension}`);
  };
  for (const text of texts) {
    if (!text) continue;
    const normalized = normalizeNumericDigits(text);
    for (const claim of digitClaimsOfNormalized(normalized)) {
      // A reference token grounds a reference, never a clinical quantity.
      if (isReferenceClaim(normalized, claim)) continue;
      add(claim);
    }
    for (const claim of spelledClaimsOfNormalized(normalized)) add(claim);
  }
  return numbers;
}

/**
 * Numbers in `text` that `allowed` does not contain.
 *
 * `allowed` may mix plain values (`"500"`) and `value|dimension` keys
 * (`"500|mg"`), which is exactly what `numericClaimSet` returns. A claim
 * with a unit is supported by the same value in the same canonical
 * dimension, by the same value stated bare, or — for hand-built plain
 * lists — by the plain value; an allowed entry carrying a different unit
 * for the same value (`500|ml` against a `500 mg` claim) never supports it,
 * whatever plain entries sit beside it. A bare claim is supported by any
 * allowed entry of the same value.
 *
 * Returns the token as written, deduplicated by comparable value and
 * dimension, in first-appearance order, so a banner can list what the
 * reader should not trust.
 */
export function unsupportedNumericClaims(text: string, allowed: Iterable<string>): string[] {
  const plainValues = new Set<string>();
  const keyedByValue = new Map<string, Set<string>>();
  for (const entry of allowed) {
    const separator = entry.indexOf("|");
    if (separator < 0) {
      plainValues.add(canonicalNormalized(entry));
      continue;
    }
    const value = canonicalNormalized(entry.slice(0, separator));
    const dimensions = keyedByValue.get(value) ?? new Set<string>();
    dimensions.add(entry.slice(separator + 1));
    keyedByValue.set(value, dimensions);
  }

  const unsupported: string[] = [];
  const reported = new Set<string>();
  for (const claim of significantNumericClaims(text)) {
    const dimensions = keyedByValue.get(claim.normalized);
    let supported: boolean;
    if (claim.dimension === "") {
      supported = plainValues.has(claim.normalized) || dimensions !== undefined;
    } else if (dimensions?.has(claim.dimension)) {
      supported = true;
    } else if (dimensions && [...dimensions].some((dimension) => dimension !== "")) {
      // The evidence states this value in a different unit: that mismatch
      // dominates any plain or bare entry of the same value.
      supported = false;
    } else {
      supported = dimensions?.has("") === true || plainValues.has(claim.normalized);
    }
    if (supported) continue;
    const dedupeKey = `${claim.normalized}|${claim.dimension}`;
    if (reported.has(dedupeKey)) continue;
    reported.add(dedupeKey);
    unsupported.push(claim.value);
  }
  return unsupported;
}
