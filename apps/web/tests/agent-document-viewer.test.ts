import { describe, expect, it } from "bun:test";
import type { AgentEvidenceDocument } from "../src/features/agent/evidence";
import { passageRevealQuotes, revealPassageInSearch } from "../src/features/agent/passage-reveal";
import {
  PASSAGE_ANCHOR_MAX_LENGTH,
  contentDispositionFileName,
  findPassageAnchor,
  groupSourceDocuments,
  looksLikeExtractedText,
  parseServedAs,
  passageAnchorQuote,
  plainPassageText,
  servedAsFromResponse,
  sourceArtifactId,
  sourceDocumentActions,
  sourceDocumentFor,
  sourceDocumentIndex,
  sourceDocumentKind,
  sourceDocumentPresentation,
  sourceDocumentUrl,
} from "../src/features/agent/document-viewer";

const CHUNK_ID = "MED001__SRC_ANPP_RCP__DOC001__smpc#dosage-0#0";
const SECOND_CHUNK_ID = "MED001__SRC_ANPP_RCP__DOC001__smpc#dosage-0#1";

function document(overrides: Partial<AgentEvidenceDocument> = {}): AgentEvidenceDocument {
  return {
    chunkId: CHUNK_ID,
    title: "PARACETAMOL 500 mg comprimé",
    sectionHeading: "Posologie",
    sourceId: "ANPP_RCP",
    sourceName: "ANPP SmPC",
    sourceUrl: "https://example.test/anpp/paracetamol",
    authorityLevel: 1,
    authorityLabel: "Official Algerian",
    authorityOfficial: true,
    publicationDate: "2021-11-29",
    collectedAt: "2026-11-21",
    citationStamp: "ANPP SmPC · published 2021-11-29 · extracted 2026-11-21",
    excerpt: "Chez l'enfant de 18 kg, la dose est de 270 mg.",
    content: "Chez l'enfant de 18 kg, la dose est de 270 mg.",
    excerptTruncated: false,
    cited: true,
    searchIndex: 0,
    rank: 0,
    ...overrides,
  };
}

describe("source artifact identity", () => {
  it("uses the artifact prefix of a chunk id", () => {
    expect(sourceArtifactId(CHUNK_ID)).toBe("MED001__SRC_ANPP_RCP__DOC001__smpc");
    expect(sourceArtifactId("plain-chunk")).toBe("plain-chunk");
  });
});

describe("groupSourceDocuments", () => {
  it("folds every passage of one document into one entry", () => {
    const groups = groupSourceDocuments([
      document(),
      document({ chunkId: SECOND_CHUNK_ID, sectionHeading: "Contre-indications" }),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({
      artifactId: "MED001__SRC_ANPP_RCP__DOC001__smpc",
      chunkId: CHUNK_ID,
      passageCount: 2,
    });
  });

  it("keeps the first passage and fills what a later one supplies", () => {
    const groups = groupSourceDocuments([
      document({ sourceUrl: null, title: "" }),
      document({
        chunkId: SECOND_CHUNK_ID,
        sourceUrl: "https://later.test/document",
        title: "Later title",
      }),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]?.chunkId).toBe(CHUNK_ID);
    expect(groups[0]?.sourceUrl).toBe("https://later.test/document");
    expect(groups[0]?.title).toBe("Later title");
  });

  it("keeps documents in first-appearance order", () => {
    const groups = groupSourceDocuments([
      document(),
      document({ chunkId: "OTHER__DOC__x#0#0" }),
      document({ chunkId: SECOND_CHUNK_ID }),
    ]);

    expect(groups.map((group) => group.chunkId)).toEqual([CHUNK_ID, "OTHER__DOC__x#0#0"]);
  });

  it("never duplicates a document's actions", () => {
    const actions = sourceDocumentActions([document(), document({ chunkId: SECOND_CHUNK_ID })]);

    expect([...actions.keys()]).toEqual([CHUNK_ID]);
  });

  it("resolves any passage of the document to its group", () => {
    const documents = [document(), document({ chunkId: SECOND_CHUNK_ID })];

    expect(sourceDocumentFor(documents, SECOND_CHUNK_ID)?.chunkId).toBe(CHUNK_ID);
    expect(sourceDocumentFor(documents, "OTHER__DOC__x#0#0")).toBeNull();
  });
});

describe("sourceDocumentIndex", () => {
  it("reaches the grouped actions from every passage, not only the first", () => {
    const index = sourceDocumentIndex([document(), document({ chunkId: SECOND_CHUNK_ID })]);

    expect(index.get(CHUNK_ID)?.chunkId).toBe(CHUNK_ID);
    expect(index.get(SECOND_CHUNK_ID)?.chunkId).toBe(CHUNK_ID);
    expect(index.size).toBe(2);
  });
});

describe("passage anchors", () => {
  const text = "Posologie\nChez l'enfant de 18 kg, la dose est de 270 mg.\nContre-indications";

  it("keeps a short passage whole", () => {
    expect(passageAnchorQuote("  270 mg  ")).toBe("270 mg");
  });

  it("bounds a long passage at a word boundary and drops a trailing ellipsis", () => {
    const long = `${"mot ".repeat(200)}…`;
    const quote = passageAnchorQuote(long);
    expect(quote.length).toBeLessThanOrEqual(PASSAGE_ANCHOR_MAX_LENGTH);
    expect(quote.endsWith("mot")).toBe(true);
    expect(quote).not.toContain("…");
  });

  it("locates an exact passage", () => {
    const quote = "la dose est de 270 mg.";
    expect(findPassageAnchor(text, quote)).toEqual({
      start: text.indexOf(quote),
      end: text.indexOf(quote) + quote.length,
    });
  });

  it("locates a passage across collapsed whitespace and maps to original offsets", () => {
    const spaced = "Chez l'enfant de 18 kg,\n\n   la dose est de 270 mg.";
    const anchor = findPassageAnchor(text, spaced);
    expect(anchor).not.toBeNull();
    expect(text.slice(anchor!.start, anchor!.end)).toBe(
      "Chez l'enfant de 18 kg, la dose est de 270 mg.",
    );
  });

  it("never guesses when the passage is absent", () => {
    expect(findPassageAnchor(text, "une phrase absente")).toBeNull();
    expect(findPassageAnchor(text, "")).toBeNull();
    expect(findPassageAnchor("", "270 mg")).toBeNull();
  });

  it("strips Markdown markers before measuring a passage in a PDF", () => {
    expect(plainPassageText("## Posologie\n\n**500 mg** `x2` [ANPP](https://a.test)\n- item")).toBe(
      "Posologie 500 mg x2 ANPP item",
    );
  });
});

describe("passage reveal sequence", () => {
  function fakeSearch(matchOn: number | null) {
    const searched: string[] = [];
    let calls = 0;
    return {
      searched,
      search: async (query: { text: string }) => {
        searched.push(query.text);
      },
      goToHit: () => {
        calls += 1;
        return matchOn !== null && calls >= matchOn ? { page: 1 } : null;
      },
    };
  }

  it("tries one deduplicated quote for a short passage", () => {
    expect(passageRevealQuotes("270 mg")).toEqual(["270 mg"]);
  });

  it("tries the plain-text passage before the raw Markdown", () => {
    expect(passageRevealQuotes("## Posologie\n\n**500 mg** par jour")[0]).toBe(
      "Posologie 500 mg par jour",
    );
  });

  it("stops at the first quote that produces a hit", async () => {
    const search = fakeSearch(1);
    const result = await revealPassageInSearch(search, "Chez l'adulte, la dose est de 500 mg.");

    expect(result.revealed).toBe(true);
    expect(result.quote).toBe(passageRevealQuotes("Chez l'adulte, la dose est de 500 mg.")[0]);
    expect(result.attempts).toHaveLength(1);
    expect(search.searched).toHaveLength(1);
  });

  it("keeps trying after a miss and reports the quote that matched", async () => {
    const passage = "Chez l'adulte, la dose est de 500 mg par jour. ".repeat(20);
    const search = fakeSearch(2);
    const result = await revealPassageInSearch(search, passage);

    expect(result.revealed).toBe(true);
    expect(result.quote).toBe(passageRevealQuotes(passage)[1]);
    expect(result.attempts).toHaveLength(2);
    expect(search.searched).toEqual([...result.attempts]);
  });

  it("reports a miss after exhausting every fallback", async () => {
    const passage = "Chez l'adulte, la dose est de 500 mg par jour. ".repeat(20);
    const result = await revealPassageInSearch(fakeSearch(null), passage);

    expect(passageRevealQuotes(passage).length).toBeGreaterThan(1);
    expect(result.revealed).toBe(false);
    expect(result.quote).toBeNull();
    expect(result.attempts).toEqual(passageRevealQuotes(passage));
  });

  it("does nothing without a search capability", async () => {
    expect(await revealPassageInSearch(null, "500 mg")).toEqual({
      revealed: false,
      quote: null,
      attempts: [],
    });
  });
});

describe("sourceDocumentUrl", () => {
  it("sends only the chunk id and asks for the attachment when downloading", () => {
    expect(sourceDocumentUrl(CHUNK_ID)).toBe(
      "/api/agent/documents?chunk=MED001__SRC_ANPP_RCP__DOC001__smpc%23dosage-0%230",
    );
    expect(sourceDocumentUrl(CHUNK_ID, true)).toContain("&download=1");
  });

  it("names the requested form explicitly", () => {
    expect(sourceDocumentUrl(CHUNK_ID, true, "original")).toContain("&variant=original");
    expect(sourceDocumentUrl(CHUNK_ID, true, "extracted")).toContain("&variant=extracted");
    expect(sourceDocumentUrl(CHUNK_ID, false, "extracted")).not.toContain("download=1");
  });
});

describe("servedAsFromResponse", () => {
  it("trusts the route's explicit header", () => {
    expect(parseServedAs("original")).toBe("original");
    expect(parseServedAs(" Extracted ")).toBe("extracted");
    expect(parseServedAs("other")).toBeNull();
    expect(parseServedAs(null)).toBeNull();
    // A Markdown body under a PDF name is still the original when the route says so.
    expect(servedAsFromResponse("original", "text/markdown", "smpc.pdf")).toBe("original");
    expect(servedAsFromResponse("extracted", "text/markdown", "smpc.md")).toBe("extracted");
  });

  it("falls back to the file-name heuristic only without a header", () => {
    expect(servedAsFromResponse(null, "text/markdown", "smpc.pdf")).toBe("extracted");
    expect(servedAsFromResponse(null, "text/plain", "notice.html")).toBe("original");
    expect(servedAsFromResponse(null, "application/pdf", "smpc.pdf")).toBe("original");
  });

  it("says unknown rather than original when Markdown cannot be attributed", () => {
    // A `.md` body is equally the original Markdown or the extracted fallback.
    expect(servedAsFromResponse(null, "text/markdown; charset=utf-8", "smpc.md")).toBe("unknown");
    expect(servedAsFromResponse(null, "text/markdown; charset=utf-8", null)).toBe("unknown");
  });
});

describe("sourceDocumentPresentation", () => {
  it("renders a PDF original inline and offers both downloads", () => {
    expect(sourceDocumentPresentation({ kind: "pdf", servedAs: "original" })).toEqual({
      mode: "pdf",
      servedAs: "original",
      showOriginalUnavailable: false,
      primaryDownload: "original",
      secondaryDownload: "extracted",
    });
  });

  it("shows a text original without a redundant Markdown download", () => {
    expect(sourceDocumentPresentation({ kind: "text", servedAs: "original" })).toEqual({
      mode: "text",
      servedAs: "original",
      showOriginalUnavailable: false,
      primaryDownload: "original",
      secondaryDownload: null,
    });
  });

  it("is an explicit download state for an unsupported original", () => {
    const presentation = sourceDocumentPresentation({ kind: "unsupported", servedAs: "original" });
    expect(presentation.mode).toBe("download");
    expect(presentation.primaryDownload).toBe("original");
    expect(presentation.secondaryDownload).toBe("extracted");
  });

  it("flags the extracted fallback and never offers a fake original download", () => {
    const presentation = sourceDocumentPresentation({ kind: "text", servedAs: "extracted" });
    expect(presentation).toEqual({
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

describe("sourceDocumentKind", () => {
  it("classifies the served media type", () => {
    expect(sourceDocumentKind("application/pdf")).toBe("pdf");
    expect(sourceDocumentKind("text/markdown; charset=utf-8")).toBe("text");
    expect(sourceDocumentKind("text/plain")).toBe("text");
    expect(
      sourceDocumentKind("application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    ).toBe("unsupported");
    expect(sourceDocumentKind(null)).toBe("unsupported");
  });
});

describe("contentDispositionFileName", () => {
  it("reads quoted, bare and encoded names", () => {
    expect(contentDispositionFileName('inline; filename="smpc.pdf"')).toBe("smpc.pdf");
    expect(contentDispositionFileName("attachment; filename=notice.txt")).toBe("notice.txt");
    expect(contentDispositionFileName("inline; filename*=UTF-8''notice%20arabe.pdf")).toBe(
      "notice arabe.pdf",
    );
    expect(contentDispositionFileName(null)).toBeNull();
  });
});

describe("looksLikeExtractedText", () => {
  it("flags text served under a non-text original name", () => {
    expect(looksLikeExtractedText("text/markdown; charset=utf-8", "smpc.pdf")).toBe(true);
    expect(looksLikeExtractedText("text/markdown; charset=utf-8", "fiche.docx")).toBe(true);
  });

  it("does not flag real text documents or binary responses", () => {
    expect(looksLikeExtractedText("text/markdown; charset=utf-8", "smpc.md")).toBe(false);
    expect(looksLikeExtractedText("text/plain", "notice.txt")).toBe(false);
    expect(looksLikeExtractedText("text/plain", "page.html")).toBe(false);
    expect(looksLikeExtractedText("application/pdf", "smpc.pdf")).toBe(false);
    expect(looksLikeExtractedText("text/markdown", null)).toBe(false);
  });
});
