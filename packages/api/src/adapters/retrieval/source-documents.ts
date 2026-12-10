import "server-only";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve } from "node:path";
import { eq, or } from "drizzle-orm";

import { env } from "@repo/config/server";
import { db } from "@repo/database";
import {
  retrievalChunks,
  retrievalDocuments,
  retrievalSourceFiles,
} from "@repo/database/retrieval";

/**
 * Resolve a cited chunk to the original collected document.
 *
 * The chain is authoritative and server-side: chunk id -> artifact -> document
 * row -> source document id -> the collection metadata row. The client never
 * supplies a path or a URL that is trusted; it only names a chunk id, and every
 * step below is a database lookup.
 *
 * Bytes come from the local corpus when it is mounted, otherwise from the R2
 * bucket under the canonical `collection-lab/raw/` prefix. Only a bounded set
 * of types is servable, and text formats are always served as plain text so a
 * regulator's HTML can never execute on this origin.
 */

const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
const R2_PREFIX = "collection-lab/raw/";
const RAW_MARKER = "data/raw/";

const INLINE_TYPES = new Set(["application/pdf", "text/plain", "text/markdown", "text/csv"]);

/** Types an authenticated user may download, mapped to a safe served type. */
const SERVABLE_TYPES: Readonly<Record<string, string>> = {
  "application/pdf": "application/pdf",
  "text/plain": "text/plain",
  "text/markdown": "text/markdown",
  "text/csv": "text/csv",
  "text/html": "text/plain",
  "application/xhtml+xml": "text/plain",
  "text/xml": "text/plain",
  "application/xml": "text/plain",
  "application/json": "text/plain",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

const EXTENSION_TYPES: Readonly<Record<string, string>> = {
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  html: "text/plain",
  htm: "text/plain",
  xml: "text/plain",
  json: "text/plain",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};

export interface SourceDocumentDescriptor {
  readonly chunkId: string;
  readonly artifactId: string;
  readonly documentId: string | null;
  readonly title: string;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly authorityLevel: number;
  /** The true regulator link, only when it is an http(s) URL. */
  readonly externalUrl: string | null;
  readonly rawPath: string | null;
  readonly fileName: string;
  readonly contentType: string;
  readonly contentMarkdown: string;
}

export interface SourceDocument extends SourceDocumentDescriptor {
  readonly bytes: Uint8Array | null;
  /** `original` when the collected file was read, `extracted` for the clean text. */
  readonly servedAs: "original" | "extracted";
}

/** The corpus-relative path of a collection metadata `file_path`. */
export function corpusRelativePath(filePath: string): string | null {
  const normalized = filePath.replaceAll("\\", "/").replace(/^\.\//, "");
  const markerIndex = normalized.indexOf(RAW_MARKER);
  const raw =
    markerIndex >= 0
      ? normalized.slice(markerIndex + RAW_MARKER.length)
      : normalized.startsWith("raw/")
        ? normalized.slice("raw/".length)
        : normalized;
  const segments = raw.split("/").filter((segment) => segment.length > 0);
  if (segments.length === 0) return null;
  if (segments.some((segment) => segment === "." || segment === "..")) return null;
  return segments.join("/");
}

/** The canonical R2 object key for one raw corpus file. */
export function r2KeyForRawPath(filePath: string): string | null {
  const relativePath = corpusRelativePath(filePath);
  return relativePath ? R2_PREFIX + relativePath : null;
}

/** The safe type a document is served as, or null when it is not servable. */
export function servableContentType(declared: string | null, fileName: string): string | null {
  const normalized = declared?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  const byDeclared = SERVABLE_TYPES[normalized];
  if (byDeclared) return byDeclared;
  const extension = fileName.split(".").pop()?.toLowerCase() ?? "";
  return EXTENSION_TYPES[extension] ?? null;
}

/** True when the served type may be rendered inline instead of downloaded. */
export function isInlineType(contentType: string): boolean {
  return INLINE_TYPES.has(contentType);
}

function httpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function sourceDocumentIds(metadata: unknown): string[] {
  if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) return [];
  const value = (metadata as Record<string, unknown>).source_document_ids;
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function localRawRoot(): string {
  return env.SOURCE_CORPUS_RAW_ROOT?.trim() || "tooling/collection-lab/data/raw";
}

async function readLocal(relativePath: string): Promise<Uint8Array | null> {
  const root = resolve(localRawRoot());
  const candidate = resolve(root, relativePath);
  const rel = relative(root, candidate);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
  if (!existsSync(candidate)) return null;
  const info = await stat(candidate);
  if (!info.isFile() || info.size > MAX_SOURCE_BYTES) return null;
  return new Uint8Array(await readFile(candidate));
}

async function readRemote(relativePath: string): Promise<Uint8Array | null> {
  const bucket = env.STORAGE_BUCKET;
  if (!bucket || bucket.startsWith("REPLACE_WITH")) return null;
  const key = R2_PREFIX + relativePath;
  const { S3Client, GetObjectCommand } = await import("@aws-sdk/client-s3");
  const endpoint = env.S3_ENDPOINT?.trim();
  const client = new S3Client({
    region: env.S3_REGION || "auto",
    ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
    ...(env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
      ? {
          credentials: {
            accessKeyId: env.S3_ACCESS_KEY_ID,
            secretAccessKey: env.S3_SECRET_ACCESS_KEY,
          },
        }
      : {}),
  });
  const output = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (typeof output.ContentLength === "number" && output.ContentLength > MAX_SOURCE_BYTES) {
    throw new Error("Source document exceeds the size limit");
  }
  if (!output.Body) return null;
  const bytes = await output.Body.transformToByteArray();
  return bytes.byteLength > MAX_SOURCE_BYTES ? null : bytes;
}

async function readBytes(relativePath: string): Promise<Uint8Array | null> {
  try {
    return (await readLocal(relativePath)) ?? (await readRemote(relativePath));
  } catch {
    return null;
  }
}

/**
 * Resolve one chunk id to its original document, or null when the chunk is not
 * in the index.
 */
export async function resolveSourceDocument(chunkId: string): Promise<SourceDocument | null> {
  if (!chunkId || chunkId.length > 400) return null;
  const [chunk] = await db
    .select({ artifactId: retrievalChunks.artifactId })
    .from(retrievalChunks)
    .where(or(eq(retrievalChunks.chunkId, chunkId), eq(retrievalChunks.chunkUid, chunkId)))
    .limit(1);
  if (!chunk) return null;

  const [document] = await db
    .select({
      title: retrievalDocuments.title,
      sourceId: retrievalDocuments.sourceId,
      sourceName: retrievalDocuments.sourceName,
      authorityLevel: retrievalDocuments.authorityLevel,
      sourceUrls: retrievalDocuments.sourceUrls,
      contentMarkdown: retrievalDocuments.contentMarkdown,
      metadata: retrievalDocuments.metadata,
    })
    .from(retrievalDocuments)
    .where(eq(retrievalDocuments.artifactId, chunk.artifactId))
    .limit(1);
  if (!document) return null;

  const sourceDocumentId = sourceDocumentIds(document.metadata)[0] ?? null;
  const [file] = sourceDocumentId
    ? await db
        .select()
        .from(retrievalSourceFiles)
        .where(eq(retrievalSourceFiles.documentId, sourceDocumentId))
        .limit(1)
    : [];

  const externalUrl =
    httpUrl(file?.finalUrl) ?? httpUrl(file?.sourceUrl) ?? httpUrl(document.sourceUrls[0]);
  const rawPath = file?.filePath ?? null;
  const relativePath = rawPath ? corpusRelativePath(rawPath) : null;
  const fileName = relativePath
    ? basename(relativePath)
    : `${sourceDocumentId ?? chunk.artifactId}.txt`;
  const contentType = servableContentType(file?.contentType ?? null, fileName) ?? "text/plain";
  const bytes = relativePath ? await readBytes(relativePath) : null;

  return {
    chunkId,
    artifactId: chunk.artifactId,
    documentId: sourceDocumentId,
    title: document.title,
    sourceId: document.sourceId,
    sourceName: document.sourceName,
    authorityLevel: document.authorityLevel,
    externalUrl,
    rawPath,
    fileName,
    contentType,
    contentMarkdown: document.contentMarkdown,
    bytes,
    servedAs: bytes ? "original" : "extracted",
  };
}

/** A filesystem-safe attachment name for the served document. */
export function safeFileName(name: string): string {
  const leaf = name.replaceAll("\\", "/").split("/").pop() ?? "document";
  const cleaned = Array.from(leaf, (character) => {
    const code = character.codePointAt(0) ?? 0;
    return code < 0x20 || code === 0x7f || '"/:<>|?*'.includes(character) ? "_" : character;
  }).join("");
  return cleaned.trim() || "document";
}
