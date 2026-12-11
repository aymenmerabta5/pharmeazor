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
 * decimal part, or is followed by a clinical unit. A lone `3` in prose is not a
 * clinical claim; `3 mg` is. Digits in Arabic-Indic, Extended Arabic-Indic and
 * fullwidth forms are normalized to ASCII before comparison, so a passage in
 * Arabic and an answer in French compare on the same value.
 *
 * This module is pure: it parses text and compares values. It does not decide
 * what an unsupported number means for the answer; the caller does.
 */

const NUMBER = /\d+(?:[.,]\d+)?/gu;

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
 * A zero-padded integer is a reference, not a quantity.
 *
 * Document numbers, section ordinals and date parts are written `002`, `05`,
 * `007`; a clinical quantity is never zero-padded (`0,5 g`, not `05 g`). The
 * rule is independent of the surrounding token, so a bare `002` stays a
 * reference even when the answer writes it without its `DOC` prefix.
 */
const ZERO_PADDED = /^0\d+$/u;

function startsInsideIdentifier(text: string, index: number): boolean {
  let start = index;
  while (start > 0 && IDENTIFIER_BODY.test(text[start - 1] ?? "")) start -= 1;
  return IDENTIFIER_HEAD.test(text[start] ?? "");
}

/**
 * A unit immediately after the number, in the languages the corpus carries.
 *
 * Mass and volume units are joined by the duration and frequency words a
 * regimen uses (`4 heures`, `3 jours`, `2 fois par jour`): a single-digit
 * duration is a clinical claim, unlike a bare `3` in prose. `heures?` and
 * `jours?` already cover the singular. Kept in sync with the reasoning
 * validator's original pattern.
 */
const UNIT_AFTER =
  /^\s*(?:milligrammes?|grammes?|millilitres?|litres?|comprimes?|comprimés?|heures?|jours?|fois|mg|mcg|µg|g|kg|ml|cl|l|%|ui|iu|ملليغرام(?:ات)?|ميليغرام(?:ات)?|مليلتر|ملليلتر|لتر|كيلوغرام(?:ات)?|غرام(?:ات)?|غراما|ملغ|مل|غرام|غ|مغ|٪)(?!\p{L})/iu;

/** One numeric token, as written and as compared. */
export interface NumericClaim {
  /** The token exactly as written, with digits normalized to ASCII. */
  readonly value: string;
  /** The comparable value: `1,5` and `1.5` both become `1.5`. */
  readonly normalized: string;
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

/** True when a token reads as a clinical quantity rather than a bare digit. */
export function isSignificantNumericClaim(value: string, after: string): boolean {
  return /^\d{2,}$/u.test(value) || /[.,]/u.test(value) || UNIT_AFTER.test(after);
}

/** Every numeric token in `text`, significant or not. */
export function numericClaims(text: string): NumericClaim[] {
  return claimsOfNormalized(normalizeNumericDigits(text));
}

function claimsOfNormalized(normalized: string): NumericClaim[] {
  const claims: NumericClaim[] = [];
  for (const match of normalized.matchAll(NUMBER)) {
    const value = match[0];
    const index = match.index ?? 0;
    claims.push({
      value,
      normalized: value.replace(",", "."),
      index,
    });
  }
  return claims;
}

/** Only the numeric tokens that carry a clinical claim. */
export function significantNumericClaims(text: string): NumericClaim[] {
  const normalized = normalizeNumericDigits(text);
  const claims: NumericClaim[] = [];
  for (const claim of claimsOfNormalized(normalized)) {
    if (startsInsideIdentifier(normalized, claim.index)) continue;
    if (ZERO_PADDED.test(claim.value)) continue;
    const after = normalized.slice(claim.index + claim.value.length);
    if (!isSignificantNumericClaim(claim.value, after)) continue;
    claims.push(claim);
  }
  return claims;
}

/**
 * The comparable numbers an evidence set contains.
 *
 * Every token is collected, not only the significant ones: a passage that
 * states `5 mg` grounds an answer's `5`, and a passage year in `2021-11-29`
 * grounds a citation stamp copied verbatim.
 */
export function numericClaimSet(texts: Iterable<string | null | undefined>): Set<string> {
  const numbers = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    const normalized = normalizeNumericDigits(text);
    for (const claim of claimsOfNormalized(normalized)) {
      // A reference token grounds a reference, never a clinical quantity.
      if (startsInsideIdentifier(normalized, claim.index)) continue;
      if (ZERO_PADDED.test(claim.value)) continue;
      numbers.add(claim.normalized);
    }
  }
  return numbers;
}

/**
 * Numbers in `text` that `allowed` does not contain.
 *
 * Returns the token as written, deduplicated, in first-appearance order, so a
 * banner can list what the reader should not trust.
 */
export function unsupportedNumericClaims(text: string, allowed: Iterable<string>): string[] {
  const allowedSet = allowed instanceof Set ? (allowed as ReadonlySet<string>) : new Set(allowed);
  const unsupported: string[] = [];
  for (const claim of significantNumericClaims(text)) {
    if (allowedSet.has(claim.normalized)) continue;
    if (unsupported.includes(claim.value)) continue;
    unsupported.push(claim.value);
  }
  return unsupported;
}
