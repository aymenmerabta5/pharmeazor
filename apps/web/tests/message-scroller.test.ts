import { describe, expect, it } from "bun:test";

import { isPinnedToBottom } from "../src/components/ui/chat/scroller-model";

function viewport(scrollTop: number, scrollHeight: number, clientHeight: number) {
  return { scrollTop, scrollHeight, clientHeight };
}

describe("isPinnedToBottom", () => {
  it("keeps following when the reader is at the bottom", () => {
    expect(isPinnedToBottom(viewport(900, 1000, 100))).toBe(true);
  });

  it("stops following after the reader scrolls up", () => {
    expect(isPinnedToBottom(viewport(400, 1000, 100))).toBe(false);
  });

  it("treats content shorter than the viewport as pinned", () => {
    expect(isPinnedToBottom(viewport(0, 50, 100))).toBe(true);
  });

  it("absorbs the last line's margin and sub-pixel rounding", () => {
    expect(isPinnedToBottom(viewport(880, 1000, 100))).toBe(true);
    expect(isPinnedToBottom(viewport(867, 1000, 100))).toBe(false);
  });
});
