import { describe, expect, it } from "bun:test";
import {
  annotationItemCount,
  compareDocumentSides,
  diffDocumentLines,
  findPassageAnchor,
  isSavedAnnotationBundle,
  parseAnnotationLayer,
  parseDocumentVersions,
  parseServedAs,
  passageAnchorQuote,
  passageRevealQuotes,
  pdfInlineStrategy,
  plainPassageText,
  revealPassageInSearch,
  servedAsFromResponse,
  shortHash,
  sourceDocumentPresentation,
  type SavedAnnotationBundle,
} from "../src/features/agent/document-viewer";
import { documentActionGroups } from "../src/features/agent/source-groups";

function evidenceDocument(chunkId: string, sourceUrl: string | null = null) {
  return { chunkId, sourceUrl } as never;
}

describe("documentActionGroups", () => {
  it("maps every passage to its document group, mirroring the web index", () => {
    const groups = documentActionGroups([
      evidenceDocument("ART#0#0", "https://a.test"),
      evidenceDocument("ART#0#1"),
      evidenceDocument("OTHER#0#0"),
    ]);

    expect(groups.size).toBe(3);
    expect(groups.get("ART#0#0")?.chunkId).toBe("ART#0#0");
    expect(groups.get("ART#0#1")?.chunkId).toBe("ART#0#0");
    expect(groups.get("OTHER#0#0")?.chunkId).toBe("OTHER#0#0");
  });

  it("fills the external URL from a later passage and rejects non-http schemes", () => {
    const groups = documentActionGroups([
      evidenceDocument("ART#0#0"),
      evidenceDocument("ART#0#1", "https://later.test/doc"),
      evidenceDocument("OTHER#0#0", "javascript:alert(1)"),
    ]);

    expect(groups.get("ART#0#0")?.sourceUrl).toBe("https://later.test/doc");
    expect(groups.get("OTHER#0#0")?.sourceUrl).toBeNull();
  });
});

const TEXT = "Posologie\nChez l'enfant de 18 kg, la dose est de 270 mg.\nContre-indications";

describe("passage anchors", () => {
  it("bounds a long passage and drops a trailing ellipsis", () => {
    const quote = passageAnchorQuote(`${"mot ".repeat(200)}…`);
    expect(quote.length).toBeLessThanOrEqual(480);
    expect(quote.endsWith("mot")).toBe(true);
    expect(quote).not.toContain("…");
  });

  it("locates an exact passage", () => {
    const quote = "la dose est de 270 mg.";
    const anchor = findPassageAnchor(TEXT, quote);
    expect(anchor).toEqual({ start: TEXT.indexOf(quote), end: TEXT.indexOf(quote) + quote.length });
  });

  it("locates a passage across collapsed whitespace", () => {
    const anchor = findPassageAnchor(TEXT, "Chez l'enfant de 18 kg,\n\n  la dose est de 270 mg.");
    expect(anchor).not.toBeNull();
    expect(TEXT.slice(anchor!.start, anchor!.end)).toBe(
      "Chez l'enfant de 18 kg, la dose est de 270 mg.",
    );
  });

  it("returns null instead of guessing", () => {
    expect(findPassageAnchor(TEXT, "phrase absente")).toBeNull();
    expect(findPassageAnchor(TEXT, "")).toBeNull();
  });
});

function payload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ok: true,
    artifactId: "ARTIFACT",
    documentId: "DOC001",
    current: {
      contentSha256: "c".repeat(64),
      title: "Titre",
      updatedAt: "2026-11-21T10:00:00.000Z",
      contentMarkdown: "après",
      truncated: false,
    },
    versions: [
      {
        versionId: "v1",
        artifactId: "ARTIFACT",
        documentId: "DOC001",
        contentSha256: "a".repeat(64),
        supersededBySha256: "c".repeat(64),
        supersededAt: "2026-11-21T10:00:00.000Z",
        contentMarkdown: "avant",
        truncated: false,
      },
    ],
    total: 1,
    truncated: false,
    ...overrides,
  };
}

describe("parseDocumentVersions", () => {
  it("reads the current document and its history", () => {
    const parsed = parseDocumentVersions(payload());
    expect(parsed.artifactId).toBe("ARTIFACT");
    expect(parsed.current.contentMarkdown).toBe("après");
    expect(parsed.versions[0]?.contentMarkdown).toBe("avant");
  });

  it("throws on an error envelope and on a missing current document", () => {
    expect(() => parseDocumentVersions({ ok: false, error: "boom" })).toThrow(/boom/);
    const broken = payload();
    delete broken.current;
    expect(() => parseDocumentVersions(broken)).toThrow(/current/);
  });
});

describe("diffDocumentLines", () => {
  it("pairs a replacement and ignores line-ending differences", () => {
    const diff = diffDocumentLines("a\r\nb", "a\nc");
    expect(diff.lines.map((line) => line.kind)).toEqual(["same", "removed", "added"]);
    expect(diff.removed).toBe(1);
    expect(diff.added).toBe(1);
  });

  it("bounds the display and flags truncation", () => {
    const before = Array.from({ length: 10 }, (_, index) => `old-${index}`).join("\n");
    const after = Array.from({ length: 10 }, (_, index) => `new-${index}`).join("\n");
    const diff = diffDocumentLines(before, after, { maxLines: 4 });
    expect(diff.lines).toHaveLength(4);
    expect(diff.truncated).toBe(true);
  });

  it("reports a coarse diff when the middle is too large to align", () => {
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
  });

  it("bounds each side and says it truncated", () => {
    const left = Array.from({ length: 5 }, (_, index) => `old-${index}`).join("\n");
    const right = Array.from({ length: 5 }, (_, index) => `new-${index}`).join("\n");
    const comparison = compareDocumentSides(left, right, { maxLines: 2 });
    expect(comparison.leftLines).toHaveLength(2);
    expect(comparison.rightLines).toHaveLength(2);
    expect(comparison.truncated).toBe(true);
  });
});

describe("shortHash", () => {
  it("elides a long hash", () => {
    expect(shortHash("b".repeat(64))).toBe("b".repeat(12));
    expect(shortHash("short")).toBe("short");
  });
});

describe("servedAsFromResponse", () => {
  it("trusts the route's explicit header over the file name", () => {
    expect(parseServedAs("original")).toBe("original");
    expect(parseServedAs("Extracted")).toBe("extracted");
    expect(parseServedAs("other")).toBeNull();
    expect(servedAsFromResponse("original", "text/markdown", "smpc.pdf")).toBe("original");
    expect(servedAsFromResponse("extracted", "text/markdown", "smpc.md")).toBe("extracted");
  });

  it("falls back to the file-name heuristic only without a header", () => {
    expect(servedAsFromResponse(null, "text/markdown", "smpc.pdf")).toBe("extracted");
    expect(servedAsFromResponse(null, "text/plain", "notice.html")).toBe("original");
  });

  it("says unknown rather than original when Markdown cannot be attributed", () => {
    expect(servedAsFromResponse(null, "text/markdown; charset=utf-8", "smpc.md")).toBe("unknown");
    expect(servedAsFromResponse(null, "text/markdown; charset=utf-8", null)).toBe("unknown");
  });
});

describe("sourceDocumentPresentation", () => {
  it("shows text in place and offers the original download", () => {
    expect(sourceDocumentPresentation({ kind: "text", servedAs: "original" })).toEqual({
      mode: "text",
      servedAs: "original",
      showOriginalUnavailable: false,
      primaryDownload: "original",
      secondaryDownload: null,
    });
  });

  it("keeps a PDF original as an explicit download state on native", () => {
    const presentation = sourceDocumentPresentation({ kind: "pdf", servedAs: "original" });
    expect(presentation.mode).toBe("pdf");
    expect(presentation.primaryDownload).toBe("original");
    expect(presentation.secondaryDownload).toBe("extracted");
  });

  it("flags the extracted fallback and never offers a fake original download", () => {
    expect(sourceDocumentPresentation({ kind: "text", servedAs: "extracted" })).toEqual({
      mode: "text",
      servedAs: "extracted",
      showOriginalUnavailable: true,
      primaryDownload: "extracted",
      secondaryDownload: null,
    });
  });

  it("claims no form when it is unknown", () => {
    expect(sourceDocumentPresentation({ kind: "text", servedAs: "unknown" })).toEqual({
      mode: "text",
      servedAs: "unknown",
      showOriginalUnavailable: false,
      primaryDownload: null,
      secondaryDownload: null,
    });
  });
});

describe("plainPassageText and passageRevealQuotes", () => {
  it("strips Markdown structure and keeps the words", () => {
    expect(plainPassageText("# Titre\n\nLa **dose** est de `270 mg`.\n- Contre-indications")).toBe(
      "Titre La dose est de 270 mg. Contre-indications",
    );
    expect(plainPassageText("Voir [la notice](https://example.test/x) ici")).toBe(
      "Voir la notice ici",
    );
  });

  it("tries the plain quote before the raw one, longest first, without duplicates", () => {
    const quotes = passageRevealQuotes("**Dose** orale : 270 mg.");
    expect(quotes[0]).toBe("Dose orale : 270 mg.");
    expect(quotes).toContain("**Dose** orale : 270 mg.");
    expect(new Set(quotes).size).toBe(quotes.length);
  });

  it("cuts long passages at the shared lengths", () => {
    const passage = `${"mot ".repeat(300)}fin`;
    const quotes = passageRevealQuotes(passage);
    expect(quotes[0]?.length).toBeLessThanOrEqual(480);
    expect(quotes.some((quote) => quote.length <= 200)).toBe(true);
  });
});

describe("revealPassageInSearch", () => {
  it("stops at the first hit and reports the attempts", async () => {
    const searched: string[] = [];
    const result = await revealPassageInSearch(
      {
        search: ({ text }) => {
          searched.push(text);
          return Promise.resolve(null);
        },
        // Only the raw Markdown quote (the second attempt) "matches".
        goToHit: (index) => index === 0 && searched.some((text) => text.includes("**")),
      },
      "**Dose** orale : 270 mg.",
    );
    expect(result.revealed).toBe(true);
    expect(result.attempts).toEqual(searched);
    expect(result.attempts).toHaveLength(2);
    expect(result.quote).toContain("**");
  });

  it("reports every attempt when nothing matches, and nothing without a search", async () => {
    const miss = await revealPassageInSearch(
      { search: () => Promise.resolve(null), goToHit: () => false },
      "phrase absente du document",
    );
    expect(miss.revealed).toBe(false);
    expect(miss.quote).toBeNull();
    expect(miss.attempts.length).toBeGreaterThan(0);
    expect(await revealPassageInSearch(null, "texte")).toEqual({
      revealed: false,
      quote: null,
      attempts: [],
    });
  });
});

describe("pdfInlineStrategy", () => {
  it("renders the PDF in a WebView where the platform can, extracted text where it cannot", () => {
    expect(pdfInlineStrategy("ios")).toBe("webview");
    expect(pdfInlineStrategy("web")).toBe("webview");
    expect(pdfInlineStrategy("android")).toBe("extracted-text");
    expect(pdfInlineStrategy("windows")).toBe("extracted-text");
  });
});

const SAVED_BUNDLE: SavedAnnotationBundle = {
  format: "embedpdf/annotations",
  version: 1,
  pages: [{ id: "page-1" }],
  items: [{ id: "a" }, { id: "b" }],
  resources: { ink: "AQID" },
};

describe("annotation layer", () => {
  it("accepts a well-formed bundle and counts its items", () => {
    expect(isSavedAnnotationBundle(SAVED_BUNDLE)).toBe(true);
    expect(annotationItemCount(SAVED_BUNDLE)).toBe(2);
  });

  it("rejects wrong formats, non-array pages and non-base64 resources", () => {
    expect(isSavedAnnotationBundle({ ...SAVED_BUNDLE, format: "other" })).toBe(false);
    expect(isSavedAnnotationBundle({ ...SAVED_BUNDLE, version: 2 })).toBe(false);
    expect(isSavedAnnotationBundle({ ...SAVED_BUNDLE, items: null })).toBe(false);
    expect(isSavedAnnotationBundle({ ...SAVED_BUNDLE, resources: { ink: "not base64!" } })).toBe(
      false,
    );
    expect(isSavedAnnotationBundle(null)).toBe(false);
    expect(isSavedAnnotationBundle("bundle")).toBe(false);
  });

  it("reads the layer envelope and treats stale or missing layers as absent", () => {
    expect(parseAnnotationLayer({ layer: { bundle: SAVED_BUNDLE } })).toEqual(SAVED_BUNDLE);
    expect(parseAnnotationLayer({ layer: { stale: true, bundle: SAVED_BUNDLE } })).toBeNull();
    expect(parseAnnotationLayer({ layer: null })).toBeNull();
    expect(parseAnnotationLayer({})).toBeNull();
    expect(parseAnnotationLayer(null)).toBeNull();
    expect(
      parseAnnotationLayer({ layer: { bundle: { format: "embedpdf/annotations" } } }),
    ).toBeNull();
  });
});
