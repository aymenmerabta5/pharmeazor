import { PASSAGE_ANCHOR_MAX_LENGTH, passageAnchorQuote, plainPassageText } from "./document-viewer";

/**
 * The passage-reveal fallback sequence, independent of EmbedPDF.
 *
 * A PDF's text layer rarely matches a Markdown chunk exactly, so the reveal
 * tries the plain-text passage first, then the raw quote, each at three prefix
 * lengths. The sequence stops at the first hit and reports what it tried, so a
 * miss is observable instead of silently leaving the viewer on page one.
 * `PassageSearch` is the two operations the real search capability provides.
 */
export interface PassageSearch {
  search(query: { readonly text: string }): Promise<unknown>;
  goToHit(index: number): unknown;
}

export interface PassageReveal {
  readonly revealed: boolean;
  /** The quote that produced the hit, or null when nothing matched. */
  readonly quote: string | null;
  /** Every quote tried, in order. */
  readonly attempts: readonly string[];
}

/** Longest first, plain text before the raw Markdown, duplicates removed. */
export function passageRevealQuotes(passage: string): string[] {
  const plain = plainPassageText(passage);
  const seen = new Set<string>();
  const quotes: string[] = [];
  for (const length of [PASSAGE_ANCHOR_MAX_LENGTH, 200, 100]) {
    for (const text of [passageAnchorQuote(plain, length), passageAnchorQuote(passage, length)]) {
      if (!text || seen.has(text)) continue;
      seen.add(text);
      quotes.push(text);
    }
  }
  return quotes;
}

/**
 * Run the fallback sequence against an injected search.
 *
 * Returns `revealed: false` with the full attempt list when no quote matches;
 * the caller can then tell the reader instead of pretending the document
 * opened at the passage.
 */
export async function revealPassageInSearch(
  search: PassageSearch | null,
  passage: string,
): Promise<PassageReveal> {
  if (!search) return { revealed: false, quote: null, attempts: [] };
  const attempts: string[] = [];
  for (const text of passageRevealQuotes(passage)) {
    attempts.push(text);
    await search.search({ text });
    if (search.goToHit(0)) return { revealed: true, quote: text, attempts };
  }
  return { revealed: false, quote: null, attempts };
}
