import { describe, expect, it } from "bun:test";
import type { AgentEvidenceDocument } from "../src/features/agent/evidence";
import {
  contentDispositionFileName,
  groupSourceDocuments,
  looksLikeExtractedText,
  sourceArtifactId,
  sourceDocumentActions,
  sourceDocumentFor,
  sourceDocumentKind,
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

describe("sourceDocumentUrl", () => {
  it("sends only the chunk id and asks for the attachment when downloading", () => {
    expect(sourceDocumentUrl(CHUNK_ID)).toBe(
      "/api/agent/documents?chunk=MED001__SRC_ANPP_RCP__DOC001__smpc%23dosage-0%230",
    );
    expect(sourceDocumentUrl(CHUNK_ID, true)).toContain("&download=1");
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
