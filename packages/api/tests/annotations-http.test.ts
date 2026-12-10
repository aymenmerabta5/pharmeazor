import { describe, expect, it } from "bun:test";

import { validateAnnotationEnvelope } from "../src/harness/annotations-http";

function bundle(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: "embedpdf/annotations",
    version: 1,
    pages: [{ page: 1 }],
    items: [{ kind: "highlight" }],
    resources: { stamp: "aGVsbG8=" },
    ...overrides,
  };
}

describe("annotation envelope validation", () => {
  it("accepts a bounded, well-formed bundle", () => {
    const result = validateAnnotationEnvelope(bundle());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.bundle.items).toHaveLength(1);
  });

  it("rejects another format or version", () => {
    expect(validateAnnotationEnvelope(bundle({ format: "other" })).ok).toBe(false);
    expect(validateAnnotationEnvelope(bundle({ version: 2 })).ok).toBe(false);
  });

  it("rejects non-JSON resource values", () => {
    expect(validateAnnotationEnvelope(bundle({ resources: { stamp: 5 } })).ok).toBe(false);
    expect(validateAnnotationEnvelope(bundle({ resources: { stamp: "not base64!" } })).ok).toBe(
      false,
    );
    expect(
      validateAnnotationEnvelope(bundle({ resources: { stamp: "x".repeat(204_801) } })).ok,
    ).toBe(false);
  });

  it("bounds the item and page counts", () => {
    expect(
      validateAnnotationEnvelope(bundle({ items: Array.from({ length: 501 }, () => ({})) })).ok,
    ).toBe(false);
    expect(
      validateAnnotationEnvelope(bundle({ pages: Array.from({ length: 501 }, () => ({})) })).ok,
    ).toBe(false);
  });

  it("rejects a non-object", () => {
    expect(validateAnnotationEnvelope(null).ok).toBe(false);
    expect(validateAnnotationEnvelope([]).ok).toBe(false);
  });
});
