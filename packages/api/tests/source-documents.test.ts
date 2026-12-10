import { describe, expect, it } from "bun:test";

import {
  corpusRelativePath,
  isInlineType,
  r2KeyForRawPath,
  safeFileName,
  servableContentType,
} from "../src/adapters/retrieval/source-documents";

describe("source document paths", () => {
  it("maps a collection file path to the corpus-relative path", () => {
    expect(corpusRelativePath("data/raw/paracetamol/x.pdf")).toBe("paracetamol/x.pdf");
    expect(corpusRelativePath("data\\raw\\paracetamol\\x.pdf")).toBe("paracetamol/x.pdf");
    expect(corpusRelativePath("./data/raw/x.pdf")).toBe("x.pdf");
    expect(corpusRelativePath("raw/x.pdf")).toBe("x.pdf");
  });

  it("rejects traversal and empty paths", () => {
    expect(corpusRelativePath("../secret")).toBeNull();
    expect(corpusRelativePath("data/raw/../../secret")).toBeNull();
    expect(corpusRelativePath("")).toBeNull();
    expect(corpusRelativePath("data/raw/")).toBeNull();
  });

  it("builds the canonical R2 key and refuses an unsafe one", () => {
    expect(r2KeyForRawPath("data/raw/paracetamol/x.pdf")).toBe(
      "collection-lab/raw/paracetamol/x.pdf",
    );
    expect(r2KeyForRawPath("../x.pdf")).toBeNull();
  });
});

describe("servable source content", () => {
  it("serves active formats as plain text and PDF as PDF", () => {
    expect(servableContentType("text/html", "page.html")).toBe("text/plain");
    expect(servableContentType("application/xhtml+xml", "page.xhtml")).toBe("text/plain");
    expect(servableContentType("application/json", "data.json")).toBe("text/plain");
    expect(servableContentType("application/pdf", "rcp.pdf")).toBe("application/pdf");
  });

  it("falls back to the file extension", () => {
    expect(servableContentType(null, "notice.htm")).toBe("text/plain");
    expect(servableContentType("", "rcp.pdf")).toBe("application/pdf");
  });

  it("refuses unknown and scriptable image types", () => {
    expect(servableContentType("application/octet-stream", "blob.bin")).toBeNull();
    expect(servableContentType("image/svg+xml", "logo.svg")).toBeNull();
    expect(servableContentType(null, "archive.zip")).toBeNull();
  });

  it("renders only passive types inline", () => {
    expect(isInlineType("application/pdf")).toBe(true);
    expect(isInlineType("text/plain")).toBe(true);
    expect(isInlineType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")).toBe(
      false,
    );
  });

  it("sanitizes an attachment name", () => {
    expect(safeFileName("a/b\\c:d?.pdf")).toBe("c_d_.pdf");
    expect(safeFileName("   ")).toBe("document");
  });
});
