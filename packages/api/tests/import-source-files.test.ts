import { describe, expect, it } from "bun:test";
import { resolve } from "node:path";

import {
  parseCsv,
  parseImportSourceFilesArgs,
  sourceFileRecords,
} from "../src/workers/retrieval/import-source-files";

describe("collection metadata CSV", () => {
  it("parses quoted fields, escaped quotes and CRLF rows", () => {
    expect(parseCsv('a,b\r\n"x, y","he said ""hi"""\r\n')).toEqual([
      ["a", "b"],
      ["x, y", 'he said "hi"'],
    ]);
  });

  it("rejects an unterminated quote instead of guessing", () => {
    expect(() => parseCsv('a,"b')).toThrow();
  });

  const HEADER = [
    "document_id",
    "medicine_id",
    "source_id",
    "source_url",
    "final_url",
    "file_path",
    "content_type",
    "file_size",
    "sha256",
    "collected_at",
  ];

  it("maps documents.csv rows and keeps one record per document id", () => {
    const row = [
      "MED001__SRC_ANPP_RCP__DOC001",
      "MED001",
      "SRC_ANPP_RCP",
      "https://example.test/1",
      "https://example.test/final",
      "data/raw/paracetamol/1.pdf",
      "application/pdf",
      "10",
      "abc",
      "2026-01-02T03:04:05.000Z",
    ];
    const records = sourceFileRecords([HEADER, row, [...row]], new Date("2026-12-10T00:00:00Z"));

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      documentId: "MED001__SRC_ANPP_RCP__DOC001",
      medicineId: "MED001",
      sourceId: "SRC_ANPP_RCP",
      finalUrl: "https://example.test/final",
      filePath: "data/raw/paracetamol/1.pdf",
      contentType: "application/pdf",
      fileSize: 10,
      sha256: "abc",
    });
    expect(records[0]?.collectedAt?.toISOString()).toBe("2026-01-02T03:04:05.000Z");
  });

  it("requires the identity columns", () => {
    expect(() => sourceFileRecords([["document_id"]])).toThrow();
  });

  it("parses the CLI options", () => {
    const options = parseImportSourceFilesArgs(
      ["--file", "metadata.csv", "--limit", "5", "--dry-run"],
      {},
    );

    expect(options).toMatchObject({ file: resolve("metadata.csv"), limit: 5, dryRun: true });
    expect(() => parseImportSourceFilesArgs(["--limit", "0"], {})).toThrow();
  });
});
