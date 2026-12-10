import { describe, expect, it } from "bun:test";

import {
  decodeAnnotationBundle,
  encodeAnnotationBundle,
  isSavedAnnotationBundle,
} from "../src/features/agent/annotation-persistence";

describe("annotation bundle envelope", () => {
  it("round-trips binary resources through base64", () => {
    const resources = { stamp: new Uint8Array([0, 1, 2, 250, 255]) };
    const encoded = encodeAnnotationBundle({
      format: "embedpdf/annotations",
      version: 1,
      pages: [{ page: 1 }],
      items: [{ kind: "ink" }],
      resources,
    });

    expect(encoded).not.toBeNull();
    expect(encoded?.resources.stamp).toBe(btoa(String.fromCharCode(0, 1, 2, 250, 255)));
    expect(isSavedAnnotationBundle(encoded)).toBe(true);
    expect([...decodeAnnotationBundle(encoded!)!.resources.stamp!]).toEqual([0, 1, 2, 250, 255]);
  });

  it("refuses a bundle it cannot restore losslessly", () => {
    expect(
      encodeAnnotationBundle({ format: "other", version: 1, pages: [], items: [] }),
    ).toBeNull();
    expect(encodeAnnotationBundle({ format: "embedpdf/annotations", version: 2 })).toBeNull();
    expect(
      encodeAnnotationBundle({
        format: "embedpdf/annotations",
        version: 1,
        pages: [],
        items: [],
        resources: { stamp: "not-bytes" },
      }),
    ).toBeNull();
  });

  it("only recognizes the saved envelope", () => {
    expect(isSavedAnnotationBundle(null)).toBe(false);
    expect(isSavedAnnotationBundle({ format: "embedpdf/annotations", version: 1 })).toBe(false);
    expect(
      isSavedAnnotationBundle({
        format: "embedpdf/annotations",
        version: 1,
        pages: [],
        items: [],
        resources: {},
      }),
    ).toBe(true);
  });
});
