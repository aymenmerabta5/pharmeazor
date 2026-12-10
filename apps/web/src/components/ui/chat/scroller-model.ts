/**
 * Whether the message viewport should keep following new content.
 *
 * A reader who has scrolled up is reading history, and a streaming answer must
 * not pull them back to the bottom. The threshold absorbs sub-pixel rounding,
 * the last line's margin, and the browser's own scroll anchoring.
 */
export const SCROLL_PIN_THRESHOLD = 32;

export interface ScrollMetrics {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

export function isPinnedToBottom(metrics: ScrollMetrics): boolean {
  const distance = metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight;
  return distance <= SCROLL_PIN_THRESHOLD;
}
