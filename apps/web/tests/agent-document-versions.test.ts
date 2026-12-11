import { describe, expect, it } from "bun:test";
import {
  compareDocumentSides,
  diffDocumentLines,
  parseDocumentVersions,
  shortHash,
} from "../src/features/agent/document-versions";

function payload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ok: true,
    artifactId: "MED001__SRC_ANPP_RCP__DOC001__smpc",
    documentId: "DOC001",
    current: {
      contentSha256: "c".repeat(64),
      title: "PARACETAMOL 500 mg",
      publicationDate: "2021-11-29T00:00:00.000Z",
      collectedAt: null,
      revisionDate: null,
      updatedAt: "2026-11-21T10:00:00.000Z",
      contentMarkdown: "# Posologie\n\n500 mg.",
      truncated: false,
    },
    versions: [
      {
        versionId: "artifact:hash",
        artifactId: "MED001__SRC_ANPP_RCP__DOC001__smpc",
        documentId: "DOC001",
        contentSha256: "a".repeat(64),
        supersededBySha256: "c".repeat(64),
        publicationDate: "2019-01-01T00:00:00.000Z",
        collectedAt: null,
        revisionDate: null,
        supersededAt: "2026-11-21T10:00:00.000Z",
        title: "PARACETAMOL 500 mg",
        contentMarkdown: "# Posologie\n\n250 mg.",
        truncated: false,
      },
    ],
    total: 1,
    truncated: false,
    ...overrides,
  };
}

describe("parseDocumentVersions", () => {
  it("reads the current document and every archived version", () => {
    const parsed = parseDocumentVersions(payload());

    expect(parsed.artifactId).toBe("MED001__SRC_ANPP_RCP__DOC001__smpc");
    expect(parsed.current.contentMarkdown).toContain("500 mg");
    expect(parsed.versions).toHaveLength(1);
    expect(parsed.versions[0]?.contentSha256).toBe("a".repeat(64));
    expect(parsed.versions[0]?.supersededBySha256).toBe("c".repeat(64));
    expect(parsed.total).toBe(1);
    expect(parsed.truncated).toBe(false);
  });

  it("throws on an error envelope instead of showing an empty history", () => {
    expect(() =>
      parseDocumentVersions({ ok: false, code: "document_not_found", error: "No document." }),
    ).toThrow(/document_not_found/);
  });

  it("throws when the current document is missing", () => {
    const broken = payload();
    delete broken.current;
    expect(() => parseDocumentVersions(broken)).toThrow(/current/);
  });

  it("drops a version that is not an object rather than inventing one", () => {
    const parsed = parseDocumentVersions(payload({ versions: [null, "x"] }));
    expect(parsed.versions).toEqual([]);
  });
});

describe("diffDocumentLines", () => {
  it("reports no change for identical text, including line-ending differences", () => {
    const same = diffDocumentLines("a\nb\r\nc", "a\nb\nc");
    expect(same.added).toBe(0);
    expect(same.removed).toBe(0);
    expect(same.lines.every((line) => line.kind === "same")).toBe(true);
  });

  it("pairs a replacement as one removal and one addition", () => {
    const diff = diffDocumentLines("dose: 500 mg", "dose: 1000 mg");
    expect(diff.removed).toBe(1);
    expect(diff.added).toBe(1);
    expect(diff.lines.map((line) => line.kind)).toEqual(["removed", "added"]);
    expect(diff.lines[0]?.text).toBe("dose: 500 mg");
    expect(diff.lines[1]?.text).toBe("dose: 1000 mg");
  });

  it("keeps an inserted line as a pure addition", () => {
    const diff = diffDocumentLines("a\nc", "a\nb\nc");
    expect(diff.removed).toBe(0);
    expect(diff.added).toBe(1);
    expect(diff.lines.filter((line) => line.kind === "added").map((line) => line.text)).toEqual([
      "b",
    ]);
  });

  it("bounds the displayed lines and says it truncated", () => {
    const before = Array.from({ length: 10 }, (_, index) => `old-${index}`).join("\n");
    const after = Array.from({ length: 10 }, (_, index) => `new-${index}`).join("\n");
    const diff = diffDocumentLines(before, after, { maxLines: 4 });

    expect(diff.lines).toHaveLength(4);
    expect(diff.truncated).toBe(true);
    expect(diff.added + diff.removed).toBe(20);
  });

  it("falls back to a coarse diff for documents too large for exact alignment", () => {
    const before = Array.from({ length: 600 }, (_, index) => `left ${index}`).join("\n");
    const after = Array.from({ length: 600 }, (_, index) => `right ${index}`).join("\n");
    const diff = diffDocumentLines(before, after, { maxLines: 2_000 });

    expect(diff.coarse).toBe(true);
    expect(diff.removed).toBe(600);
    expect(diff.added).toBe(600);
  });
});

describe("compareDocumentSides", () => {
  it("shows both archived texts and the measured line counts", () => {
    const comparison = compareDocumentSides(
      "dose: 500 mg\nroute: oral",
      "dose: 1000 mg\nroute: oral",
    );
    expect(comparison.leftLines).toEqual(["dose: 500 mg", "route: oral"]);
    expect(comparison.rightLines).toEqual(["dose: 1000 mg", "route: oral"]);
    expect(comparison.removed).toBe(1);
    expect(comparison.added).toBe(1);
    expect(comparison.truncated).toBe(false);
    expect(comparison.coarse).toBe(false);
  });

  it("normalises line endings so the two columns read alike", () => {
    const comparison = compareDocumentSides("a\r\nb", "a\nb");
    expect(comparison.leftLines).toEqual(["a", "b"]);
    expect(comparison.rightLines).toEqual(["a", "b"]);
    expect(comparison.added).toBe(0);
    expect(comparison.removed).toBe(0);
  });

  it("bounds each side and says it truncated", () => {
    const left = Array.from({ length: 5 }, (_, index) => `old-${index}`).join("\n");
    const right = Array.from({ length: 5 }, (_, index) => `new-${index}`).join("\n");
    const comparison = compareDocumentSides(left, right, { maxLines: 2 });
    expect(comparison.leftLines).toHaveLength(2);
    expect(comparison.rightLines).toHaveLength(2);
    expect(comparison.truncated).toBe(true);
    expect(comparison.added).toBe(5);
    expect(comparison.removed).toBe(5);
  });
});

describe("shortHash", () => {
  it("keeps a short value and elides a long one", () => {
    expect(shortHash("abc")).toBe("abc");
    expect(shortHash("a".repeat(64))).toBe("a".repeat(12));
  });
});
