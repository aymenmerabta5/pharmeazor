import { numericClaims, significantNumericClaims } from "@repo/contracts";

/**
 * Text primitives for the counseling sheet.
 *
 * They are deliberately syntactic: a span is found by exact or
 * whitespace-normalized comparison, and a number is supported when the same
 * written token occurs in the span. No model, no similarity threshold, and no
 * stemming decide that a sentence was copied.
 */

const WORDISH = /[\p{L}\p{N}]/u;

/** One proven span: where it is, its text, and whether it was exact. */
export interface SpanMatch {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly exact: boolean;
}

/** Collapse every whitespace run to one space and trim. */
export function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

/**
 * The same normalization, keeping a map from each normalized character back to
 * its index in the original string. A collapsed space maps to the first
 * character of its run.
 */
function normalizedWithMap(text: string): {
  readonly text: string;
  readonly map: readonly number[];
} {
  const characters: string[] = [];
  const map: number[] = [];
  let index = 0;
  while (index < text.length) {
    const character = text[index] ?? "";
    if (/\s/u.test(character)) {
      let end = index;
      while (end < text.length && /\s/u.test(text[end] ?? "")) end += 1;
      if (characters.length > 0 && end < text.length) {
        characters.push(" ");
        map.push(index);
      }
      index = end;
      continue;
    }
    characters.push(character);
    map.push(index);
    index += 1;
  }
  return { text: characters.join(""), map };
}

/**
 * A match must not start or end inside a longer word or number.
 *
 * Without this, the slot `4` would map inside `40` and the slot `dose` inside
 * `surdose`; both would be reported as proven copies.
 */
function keepsWordBoundaries(content: string, start: number, end: number, needle: string): boolean {
  const first = needle[0];
  const last = needle[needle.length - 1];
  const before = content[start - 1];
  const after = content[end];
  if (first !== undefined && WORDISH.test(first) && before !== undefined && WORDISH.test(before)) {
    return false;
  }
  if (last !== undefined && WORDISH.test(last) && after !== undefined && WORDISH.test(after)) {
    return false;
  }
  return true;
}

/**
 * Find `needle` in `content`, exactly first, then whitespace-normalized.
 *
 * The returned span is always a slice of the original content, so its numbers
 * can be compared verbatim. `null` means the text is not a contiguous span of
 * the content.
 */
export function findVerbatimSpan(content: string, needle: string): SpanMatch | null {
  const text = needle.trim();
  if (content.length === 0 || text.length === 0) return null;

  for (let at = content.indexOf(text); at >= 0; at = content.indexOf(text, at + 1)) {
    if (!keepsWordBoundaries(content, at, at + text.length, text)) continue;
    return {
      start: at,
      end: at + text.length,
      text: content.slice(at, at + text.length),
      exact: true,
    };
  }

  const haystack = normalizedWithMap(content);
  const normalized = normalizeWhitespace(text);
  if (normalized.length === 0) return null;
  for (
    let at = haystack.text.indexOf(normalized);
    at >= 0;
    at = haystack.text.indexOf(normalized, at + 1)
  ) {
    const start = haystack.map[at];
    const lastIndex = haystack.map[at + normalized.length - 1];
    if (start === undefined || lastIndex === undefined) continue;
    const end = lastIndex + 1;
    if (!keepsWordBoundaries(content, start, end, normalized)) continue;
    return { start, end, text: content.slice(start, end), exact: false };
  }
  return null;
}

/**
 * Numbers of `sentenceText` that do not occur verbatim in `spanText`.
 *
 * A number is compared as the written token, after the shared digit
 * normalization (Arabic-Indic and fullwidth digits become ASCII). `1,5` and
 * `1.5` are therefore different tokens, and `4` is not supported by `40`.
 * The known limit is space-separated thousands: `4 000` tokenizes as `4` and
 * `000`, and `000` is dropped as a zero-padded reference, so only `4` is
 * compared.
 */
export function unsupportedNumbersInSpan(spanText: string, sentenceText: string): string[] {
  const spanTokens = new Set(numericClaims(spanText).map((claim) => claim.value));
  const unsupported: string[] = [];
  for (const claim of significantNumericClaims(sentenceText)) {
    if (spanTokens.has(claim.value)) continue;
    if (!unsupported.includes(claim.value)) unsupported.push(claim.value);
  }
  return unsupported;
}

/**
 * Sentence-sized units of a passage.
 *
 * Splits on sentence punctuation and line breaks, strips a leading bullet or
 * list ordinal (the remainder is still a verbatim slice), and never rewrites
 * the words. Selection and filtering are the builder's job.
 */
export function sentenceUnits(content: string): string[] {
  const units: string[] = [];
  for (const match of content.matchAll(/[^.!?\n]+[.!?]?/gu)) {
    const text = (match[0] ?? "")
      .replace(/^[\s>*•·-]+/u, "")
      .replace(/^\d{1,3}[.)]\s+/u, "")
      .trim();
    if (text.length > 0) units.push(text);
  }
  return units;
}
