import { describe, expect, it } from "bun:test";
import { Buffer } from "node:buffer";

import {
  AGENT_ATTACHMENT_LIMITS,
  validateEveMessageAttachments,
  validateEveRequestAttachments,
} from "../src/harness/attachments";

/**
 * The facade is the only server boundary that sees an inline attachment
 * before Eve stages it in the sandbox, so these tests pin the byte-level
 * checks and the mirrored composer limits.
 */

const PDF = "application/pdf";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PNG = "image/png";

const PDF_BYTES = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
// A Windows executable: "MZ" followed by bytes that are not UTF-8 text.
const EXE_BYTES = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00]);

function dataUrl(mediaType: string, bytes: Uint8Array): string {
  return `data:${mediaType};base64,${Buffer.from(bytes).toString("base64")}`;
}

function filePart(mediaType: string, filename: string, bytes: Uint8Array) {
  return { type: "file", mediaType, filename, data: dataUrl(mediaType, bytes) };
}

/** A zip-shaped Office package: the sniffer reads the uncompressed entry names. */
function officeZip(entries: readonly string[]): Uint8Array {
  return Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(entries.join("\n"))]);
}

function pdfOfSize(bytes: number): Buffer {
  const buffer = Buffer.alloc(bytes);
  PDF_BYTES.copy(buffer, 0, 0, Math.min(PDF_BYTES.length, bytes));
  return buffer;
}

describe("Eve facade attachment validation", () => {
  it("accepts a PDF whose bytes match its declared type", () => {
    expect(validateEveMessageAttachments([filePart(PDF, "notice.pdf", PDF_BYTES)])).toBeNull();
  });

  it("accepts zip-based Office files by their package entries", () => {
    const docx = officeZip(["[Content_Types].xml", "word/document.xml"]);
    const xlsx = officeZip(["[Content_Types].xml", "xl/workbook.xml"]);
    expect(validateEveMessageAttachments([filePart(DOCX, "letter.docx", docx)])).toBeNull();
    expect(validateEveMessageAttachments([filePart(XLSX, "sheet.xlsx", xlsx)])).toBeNull();
  });

  it("accepts plain text, markdown, CSV and JSON", () => {
    const text = Buffer.from("# Title\n\nA paragraph.\n");
    expect(validateEveMessageAttachments([filePart("text/markdown", "notes.md", text)])).toBeNull();
    expect(validateEveMessageAttachments([filePart("text/plain", "notes.txt", text)])).toBeNull();
    expect(
      validateEveMessageAttachments([filePart("text/csv", "rows.csv", Buffer.from("a,b\n1,2\n"))]),
    ).toBeNull();
    expect(
      validateEveMessageAttachments([
        filePart("application/json", "payload.json", Buffer.from('{"ok":true}')),
      ]),
    ).toBeNull();
  });

  it("accepts a PNG whose bytes match its declared type", () => {
    expect(validateEveMessageAttachments([filePart(PNG, "logo.png", PNG_BYTES)])).toBeNull();
  });

  it("rejects executable bytes declared as a PDF", () => {
    const rejection = validateEveMessageAttachments([filePart(PDF, "invoice.pdf", EXE_BYTES)]);
    expect(rejection?.status).toBe(415);
    expect(rejection?.code).toBe("unsupported_attachment_content");
  });

  it("rejects a file whose bytes contradict its declared type", () => {
    const rejection = validateEveMessageAttachments([filePart(PDF, "image.pdf", PNG_BYTES)]);
    expect(rejection?.status).toBe(415);
    expect(rejection?.code).toBe("attachment_type_mismatch");
  });

  it("rejects an Office package whose subtype differs from the declared type", () => {
    const xlsx = officeZip(["[Content_Types].xml", "xl/workbook.xml"]);
    const rejection = validateEveMessageAttachments([filePart(DOCX, "sheet.docx", xlsx)]);
    expect(rejection?.status).toBe(415);
    expect(rejection?.code).toBe("attachment_type_mismatch");
  });

  it("rejects a known extension that contradicts the declared media type", () => {
    const rejection = validateEveMessageAttachments([filePart(PDF, "notice.txt", PDF_BYTES)]);
    expect(rejection?.status).toBe(415);
    expect(rejection?.code).toBe("attachment_type_mismatch");
  });

  it("rejects an unknown media type", () => {
    const rejection = validateEveMessageAttachments([
      filePart("application/x-msdownload", "tool.bin", EXE_BYTES),
    ]);
    expect(rejection?.status).toBe(415);
    expect(rejection?.code).toBe("unsupported_attachment_type");
  });

  it("rejects a file over the per-file limit before sniffing it", () => {
    const oversized = pdfOfSize(AGENT_ATTACHMENT_LIMITS.maxFileBytes + 1);
    const rejection = validateEveMessageAttachments([filePart(PDF, "huge.pdf", oversized)]);
    expect(rejection?.status).toBe(413);
    expect(rejection?.code).toBe("attachment_too_large");
  });

  it("rejects a message over the total attachment limit", () => {
    const first = pdfOfSize(AGENT_ATTACHMENT_LIMITS.maxFileBytes);
    const second = pdfOfSize(AGENT_ATTACHMENT_LIMITS.maxTotalBytes - first.length + 1);
    const rejection = validateEveMessageAttachments([
      filePart(PDF, "first.pdf", first),
      filePart(PDF, "second.pdf", second),
    ]);
    expect(rejection?.status).toBe(413);
    expect(rejection?.code).toBe("attachment_total_too_large");
  });

  it("rejects more files than the per-message count", () => {
    const parts = Array.from({ length: AGENT_ATTACHMENT_LIMITS.maxFiles + 1 }, (_, index) =>
      filePart(PDF, `file-${index}.pdf`, PDF_BYTES),
    );
    const rejection = validateEveMessageAttachments(parts);
    expect(rejection?.status).toBe(400);
    expect(rejection?.code).toBe("too_many_attachments");
  });

  it("rejects empty attachments", () => {
    const rejection = validateEveMessageAttachments([filePart(PDF, "empty.pdf", Buffer.alloc(0))]);
    expect(rejection?.status).toBe(400);
    expect(rejection?.code).toBe("empty_attachment");
  });

  it("rejects text declared as JSON when it is not JSON", () => {
    const rejection = validateEveMessageAttachments([
      filePart("application/json", "payload.json", Buffer.from("not json")),
    ]);
    expect(rejection?.status).toBe(415);
    expect(rejection?.code).toBe("attachment_type_mismatch");
  });

  it("rejects binary text declared as plain text", () => {
    const rejection = validateEveMessageAttachments([
      filePart("text/plain", "notes.txt", Buffer.from([0x68, 0x00, 0x69])),
    ]);
    expect(rejection?.status).toBe(415);
  });

  it("rejects a data URL whose header contradicts the declared media type", () => {
    const rejection = validateEveMessageAttachments([
      {
        type: "file",
        mediaType: PDF,
        filename: "notice.pdf",
        data: dataUrl("text/plain", PDF_BYTES),
      },
    ]);
    expect(rejection?.status).toBe(415);
    expect(rejection?.code).toBe("attachment_type_mismatch");
  });

  it("rejects remote URLs because the facade cannot verify their bytes", () => {
    const rejection = validateEveMessageAttachments([
      { type: "file", mediaType: PDF, filename: "notice.pdf", data: "https://example.com/a.pdf" },
    ]);
    expect(rejection?.status).toBe(415);
    expect(rejection?.code).toBe("unsupported_attachment_data");
  });

  it("validates the message field of a request body and ignores text-only messages", () => {
    expect(validateEveRequestAttachments({ message: "hello" })).toBeNull();
    expect(
      validateEveRequestAttachments({ message: [filePart(PDF, "notice.pdf", PDF_BYTES)] }),
    ).toBeNull();
    expect(
      validateEveRequestAttachments({ message: [filePart(PDF, "invoice.pdf", EXE_BYTES)] }),
    ).not.toBeNull();
  });
});
