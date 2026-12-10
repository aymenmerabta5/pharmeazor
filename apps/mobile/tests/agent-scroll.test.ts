import { describe, expect, it } from "bun:test";

import { isPinnedToEnd } from "../src/features/agent/use-scroll-to-end";

describe("isPinnedToEnd", () => {
  it("keeps following when the reader is at the end", () => {
    expect(isPinnedToEnd(1000, 900, 100)).toBe(true);
  });

  it("stops following after the reader scrolls up", () => {
    expect(isPinnedToEnd(1000, 400, 100)).toBe(false);
  });

  it("treats content shorter than the viewport as pinned", () => {
    expect(isPinnedToEnd(50, 0, 100)).toBe(true);
  });

  it("absorbs the list's bottom padding and fractional offsets", () => {
    expect(isPinnedToEnd(1000, 860, 100)).toBe(true);
    expect(isPinnedToEnd(1000, 851, 100)).toBe(false);
  });
});
