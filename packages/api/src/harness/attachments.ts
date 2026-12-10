import "server-only";
import { Buffer } from "node:buffer";

/**
 * Server-side attachment policy for the Eve facade.
 *
 * The composer checks files for a fast error message, but `File.type` and the
 * file name are caller-controlled. The facade repeats the same limits and
 * checks the decoded bytes before a file part is forwarded to Eve, where it is
 * staged in the sandbox and parsed.
 *
 * The limits mirror `apps/web/src/features/agent/use-agent-attachments.ts`.
 * They are defined here rather than imported because the server boundary must
 * not depend on the web app.
 */
export const AGENT_ATTACHMENT_LIMITS = Object.freeze({
  maxFiles: 8,
  maxFileBytes: 10 * 1024 * 1024,
  maxTotalBytes: 12 * 1024 * 1024,
});

/** Why the facade refused a message: HTTP status plus a stable machine code. */
export type AttachmentRejection = {
  readonly status: 400 | 413 | 415;
  readonly code: string;
  readonly message: string;
};

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const MS_WORD = "application/msword";
const MS_EXCEL = "application/vnd.ms-excel";
const PDF = "application/pdf";
const JSON_TYPE = "application/json";
const OCTET_STREAM = "application/octet-stream";

/**
 * Media types the sandbox parsers accept. The web composer offers the same
 * list, plus PPTX and JSON which the server understands even though the
 * composer does not offer them yet.
 */
const SUPPORTED_MEDIA_TYPES: ReadonlySet<string> = new Set([
  PDF,
  MS_WORD,
  DOCX,
  MS_EXCEL,
  XLSX,
  PPTX,
  "text/plain",
  "text/csv",
  "text/markdown",
  JSON_TYPE,
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);

const TEXT_MEDIA_TYPES: ReadonlySet<string> = new Set([
  "text/plain",
  "text/csv",
  "text/markdown",
  JSON_TYPE,
]);

/**
 * Extension to declared type. A known extension must agree with the declared
 * media type; an unknown extension is left to the byte check below.
 */
const MEDIA_TYPE_BY_EXTENSION: Readonly<Record<string, string>> = Object.freeze({
  pdf: PDF,
  doc: MS_WORD,
  docx: DOCX,
  xls: MS_EXCEL,
  xlsx: XLSX,
  pptx: PPTX,
  txt: "text/plain",
  csv: "text/csv",
  md: "text/markdown",
  json: JSON_TYPE,
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
});

type SniffedKind =
  | "pdf"
  | "zip-docx"
  | "zip-xlsx"
  | "zip-pptx"
  | "zip-office"
  | "ole-office"
  | "png"
  | "jpeg"
  | "gif"
  | "webp"
  | "text";

type DecodedData =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly rejection: AttachmentRejection };

const ZIP_LOCAL_HEADER = [0x50, 0x4b, 0x03, 0x04] as const;
const OLE_HEADER = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;
const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG_HEADER = [0xff, 0xd8, 0xff] as const;

function reject(
  status: AttachmentRejection["status"],
  code: string,
  message: string,
): AttachmentRejection {
  return { status, code, message };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeMediaType(value: string): string {
  return value.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

function extensionOf(filename: string): string {
  const basename = filename.replaceAll("\\", "/").split("/").pop() ?? "";
  const dot = basename.lastIndexOf(".");
  if (dot <= 0 || dot === basename.length - 1) return "";
  return basename.slice(dot + 1).toLowerCase();
}

function declaredTypeForFilename(filename: string): string | null {
  const extension = extensionOf(filename);
  return extension ? (MEDIA_TYPE_BY_EXTENSION[extension] ?? null) : null;
}

function startsWithBytes(bytes: Uint8Array, prefix: readonly number[]): boolean {
  if (bytes.byteLength < prefix.length) return false;
  return prefix.every((byte, index) => bytes[index] === byte);
}

function startsWithAscii(bytes: Uint8Array, prefix: string): boolean {
  if (bytes.byteLength < prefix.length) return false;
  for (let index = 0; index < prefix.length; index += 1) {
    if (bytes[index] !== prefix.charCodeAt(index)) return false;
  }
  return true;
}

function textOf(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function latin1Of(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
}

function zipOfficeKind(bytes: Uint8Array): SniffedKind {
  const archive = latin1Of(bytes);
  if (!archive.includes("[Content_Types].xml")) return "zip-office";
  if (archive.includes("word/document.xml")) return "zip-docx";
  if (archive.includes("xl/workbook.xml")) return "zip-xlsx";
  if (archive.includes("ppt/presentation.xml")) return "zip-pptx";
  return "zip-office";
}

function sniffKind(bytes: Uint8Array): SniffedKind | null {
  if (startsWithAscii(bytes, "%PDF-")) return "pdf";
  if (startsWithBytes(bytes, ZIP_LOCAL_HEADER)) return zipOfficeKind(bytes);
  if (startsWithBytes(bytes, OLE_HEADER)) return "ole-office";
  if (startsWithBytes(bytes, PNG_HEADER)) return "png";
  if (startsWithBytes(bytes, JPEG_HEADER)) return "jpeg";
  if (startsWithAscii(bytes, "GIF87a") || startsWithAscii(bytes, "GIF89a")) return "gif";
  if (startsWithAscii(bytes, "RIFF") && latin1Of(bytes.subarray(8, 12)) === "WEBP") return "webp";
  const text = textOf(bytes);
  return text !== null && !text.includes("\u0000") ? "text" : null;
}

function declaredMatchesSniffed(declared: string, kind: SniffedKind): boolean {
  switch (kind) {
    case "pdf":
      return declared === PDF;
    case "zip-docx":
      return declared === DOCX;
    case "zip-xlsx":
      return declared === XLSX;
    case "zip-pptx":
      return declared === PPTX;
    case "zip-office":
      return false;
    case "ole-office":
      return declared === MS_WORD || declared === MS_EXCEL;
    case "png":
      return declared === "image/png";
    case "jpeg":
      return declared === "image/jpeg";
    case "gif":
      return declared === "image/gif";
    case "webp":
      return declared === "image/webp";
    case "text":
      return TEXT_MEDIA_TYPES.has(declared);
  }
}

function isJsonText(bytes: Uint8Array): boolean {
  const text = textOf(bytes);
  if (text === null) return false;
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  try {
    JSON.parse(source);
    return true;
  } catch {
    return false;
  }
}

function oversizedRejection(): AttachmentRejection {
  return reject(
    413,
    "attachment_too_large",
    `Each attachment must be at most ${AGENT_ATTACHMENT_LIMITS.maxFileBytes} bytes.`,
  );
}

function tooLarge(): DecodedData {
  return { ok: false, rejection: oversizedRejection() };
}

function decodeBase64(value: string): DecodedData {
  const compact = value.replace(/[\t\n\f\r ]/gu, "");
  if (compact.length === 0) return { ok: true, bytes: new Uint8Array(0) };
  if (!/^[A-Za-z0-9+/]*={0,2}$/u.test(compact) || compact.length % 4 === 1) {
    return {
      ok: false,
      rejection: reject(400, "invalid_attachment", "Attachment data is not valid base64."),
    };
  }
  const padding = compact.endsWith("==") ? 2 : compact.endsWith("=") ? 1 : 0;
  const estimated = Math.floor((compact.length * 3) / 4) - padding;
  if (estimated > AGENT_ATTACHMENT_LIMITS.maxFileBytes) return tooLarge();
  const padded = compact.padEnd(compact.length + ((4 - (compact.length % 4)) % 4), "=");
  const bytes = new Uint8Array(Buffer.from(padded, "base64"));
  if (bytes.byteLength > AGENT_ATTACHMENT_LIMITS.maxFileBytes) return tooLarge();
  return { ok: true, bytes };
}

/**
 * Decode a file part's inline data. Eve also accepts remote URLs, but the
 * facade cannot inspect bytes it has not received, so anything that is not
 * inline is refused rather than staged unverified.
 */
function decodeAttachmentData(data: string, declared: string): DecodedData {
  if (data.startsWith("data:")) {
    const comma = data.indexOf(",");
    if (comma === -1) {
      return {
        ok: false,
        rejection: reject(400, "invalid_attachment", "Attachment data URL is malformed."),
      };
    }
    const metadata = data.slice(5, comma);
    const segments = metadata.split(";");
    const isBase64 = segments.at(-1)?.toLowerCase() === "base64";
    const headerType = normalizeMediaType(segments[0] ?? "");
    if (headerType && headerType !== OCTET_STREAM && headerType !== declared) {
      return {
        ok: false,
        rejection: reject(
          415,
          "attachment_type_mismatch",
          "The data URL media type does not match the declared attachment media type.",
        ),
      };
    }
    const payload = data.slice(comma + 1);
    if (isBase64) return decodeBase64(payload);
    try {
      const text = decodeURIComponent(payload);
      return { ok: true, bytes: new TextEncoder().encode(text) };
    } catch {
      return {
        ok: false,
        rejection: reject(400, "invalid_attachment", "Attachment data URL is not decodable."),
      };
    }
  }
  if (/^[a-z][a-z\d+.-]*:/iu.test(data)) {
    return {
      ok: false,
      rejection: reject(
        415,
        "unsupported_attachment_data",
        "Attachments must carry inline bytes so the facade can verify them.",
      ),
    };
  }
  return decodeBase64(data);
}

/** True when a forwarded attachment name is not a plain bounded leaf. */
function unsafeAttachmentName(name: string): boolean {
  if (name.length === 0 || name.length > 255) return true;
  // Staging receives an exact leaf: trailing dots or spaces and dot segments
  // are ambiguous on Windows and are refused rather than normalized.
  if (name.trimEnd() !== name || name.endsWith(".")) return true;
  if (name.split(".").some((segment) => segment === "" || segment === "." || segment === "..")) {
    return true;
  }
  for (const character of name) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return true;
    if (character === "/" || character === "\\") return true;
  }
  return false;
}

function validateFilePart(
  part: Record<string, unknown>,
): { readonly bytes: number } | { readonly rejection: AttachmentRejection } {
  const declared = typeof part.mediaType === "string" ? normalizeMediaType(part.mediaType) : "";
  if (!declared) {
    return {
      rejection: reject(400, "invalid_attachment", "File parts require a media type."),
    };
  }
  if (!SUPPORTED_MEDIA_TYPES.has(declared)) {
    return {
      rejection: reject(
        415,
        "unsupported_attachment_type",
        `Attachments of type "${declared}" are not supported.`,
      ),
    };
  }
  const filename = typeof part.filename === "string" ? part.filename : "";
  const extensionType = declaredTypeForFilename(filename);
  if (extensionType !== null && extensionType !== declared) {
    return {
      rejection: reject(
        415,
        "attachment_type_mismatch",
        "The file extension does not match the declared attachment media type.",
      ),
    };
  }
  // The name is forwarded to the sandbox staging step, so it must be a plain
  // bounded leaf: no separators, control characters or reserved device names.
  if (unsafeAttachmentName(filename)) {
    return {
      rejection: reject(
        400,
        "invalid_attachment_name",
        "The attachment file name is not a safe leaf name.",
      ),
    };
  }
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(filename.split(".")[0] ?? "")) {
    return {
      rejection: reject(400, "invalid_attachment_name", "The attachment file name is reserved."),
    };
  }
  if (typeof part.data !== "string") {
    return {
      rejection: reject(400, "invalid_attachment", "File parts require inline string data."),
    };
  }
  const decoded = decodeAttachmentData(part.data, declared);
  if (!decoded.ok) return { rejection: decoded.rejection };
  if (decoded.bytes.byteLength === 0) {
    return { rejection: reject(400, "empty_attachment", "Empty attachments are not accepted.") };
  }
  if (decoded.bytes.byteLength > AGENT_ATTACHMENT_LIMITS.maxFileBytes) {
    return { rejection: oversizedRejection() };
  }
  const kind = sniffKind(decoded.bytes);
  if (kind === null) {
    return {
      rejection: reject(
        415,
        "unsupported_attachment_content",
        "The attachment content is not a supported file type.",
      ),
    };
  }
  if (!declaredMatchesSniffed(declared, kind)) {
    return {
      rejection: reject(
        415,
        "attachment_type_mismatch",
        "The attachment content does not match its declared media type.",
      ),
    };
  }
  if (declared === JSON_TYPE && !isJsonText(decoded.bytes)) {
    return {
      rejection: reject(
        415,
        "attachment_type_mismatch",
        "The attachment is declared as JSON but is not valid JSON.",
      ),
    };
  }
  return { bytes: decoded.bytes.byteLength };
}

/**
 * Validate every inline file part of an Eve message against the size limits,
 * the declared media type, the file extension and the decoded bytes. Returns
 * the first rejection, or null when the message can be forwarded.
 */
export function validateEveMessageAttachments(message: unknown): AttachmentRejection | null {
  if (!Array.isArray(message)) return null;
  let fileCount = 0;
  let totalBytes = 0;
  for (const part of message) {
    if (!isRecord(part) || part.type !== "file") continue;
    fileCount += 1;
    if (fileCount > AGENT_ATTACHMENT_LIMITS.maxFiles) {
      return reject(
        400,
        "too_many_attachments",
        `At most ${AGENT_ATTACHMENT_LIMITS.maxFiles} attachments are accepted per message.`,
      );
    }
    const result = validateFilePart(part);
    if ("rejection" in result) return result.rejection;
    totalBytes += result.bytes;
    if (totalBytes > AGENT_ATTACHMENT_LIMITS.maxTotalBytes) {
      return reject(
        413,
        "attachment_total_too_large",
        `Attachments must total at most ${AGENT_ATTACHMENT_LIMITS.maxTotalBytes} bytes per message.`,
      );
    }
  }
  return null;
}

/** Validate the file parts of a parsed Eve request body before forwarding it. */
export function validateEveRequestAttachments(
  body: Record<string, unknown>,
): AttachmentRejection | null {
  return validateEveMessageAttachments(body.message);
}
