"use client";
/**
 * Files staged in the assistant composer.
 *
 * Eve stages attachments in the sandbox when a message carries a `file` part,
 * so the bytes travel inline with the prompt. Staging keeps the picker, the
 * drop target and the send path on one list: the composer only renders what is
 * here, and `takeParts` hands the bytes to the conversation hook at send time.
 */

import * as React from "react";

/** Why a staged file cannot be sent. The composer maps each code to localized copy. */
export type AgentAttachmentError =
  | "empty"
  | "tooLarge"
  | "unsupported"
  | "tooMany"
  | "totalTooLarge";

export interface AgentAttachment {
  readonly id: string;
  readonly file: File;
  readonly name: string;
  readonly mediaType: string;
  readonly size: number;
  /** Local preview for an image, revoked when the item leaves the list. */
  readonly previewUrl?: string;
  readonly error?: AgentAttachmentError;
}

/** The inline file part Eve stages in its sandbox. */
export interface AgentAttachmentPart {
  readonly type: "file";
  readonly mediaType: string;
  readonly filename: string;
  readonly data: string;
}

export interface AgentAttachmentStore {
  readonly attachments: readonly AgentAttachment[];
  /** Files that can be sent; an item with an error stays visible but is skipped. */
  readonly readyCount: number;
  addFiles(files: FileList | readonly File[]): void;
  remove(id: string): void;
  clear(): void;
  takeParts(): Promise<AgentAttachmentPart[]>;
}

const MAX_FILES = 8;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
// Base64 adds a third to the payload and the facade accepts 25 MB of JSON.
const MAX_TOTAL_BYTES = 12 * 1024 * 1024;
const ALLOWED_MEDIA_TYPES: ReadonlySet<string> = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain",
  "text/csv",
  "text/markdown",
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);
// Some desktop browsers report an empty type for these extensions; the name is
// the only signal, and Eve needs a media type to stage the file.
const MEDIA_TYPE_BY_EXTENSION: Readonly<Record<string, string>> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  txt: "text/plain",
  csv: "text/csv",
  md: "text/markdown",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
};

/**
 * TODO(server-side attachment validation): `File.type` and the extension are
 * client-controlled, so everything below is a UX check only. apps/web has no
 * upload/staging boundary of its own: `takeParts` sends the inline `file` parts
 * to Eve through the `/api/agent/*` facade, and Eve stages them in the sandbox.
 * The harness must therefore validate, before staging, that the decoded bytes
 * match the declared media type using magic bytes:
 * - application/pdf: `%PDF-`
 * - image/png: 89 50 4E 47 0D 0A 1A 0A; image/jpeg: FF D8 FF; image/gif: `GIF87a`/`GIF89a`;
 *   image/webp: `RIFF....WEBP`
 * - application/msword and application/vnd.ms-excel: OLE header D0 CF 11 E0 A1 B1 1A E1
 * - the two OOXML types: `PK\x03\x04` with `[Content_Types].xml` in the archive
 * - text/plain, text/csv, text/markdown: valid UTF-8 without NUL bytes
 * It must also enforce the same per-file, per-message and count limits on the
 * server, and reject a mismatch with a 4xx before the bytes reach the sandbox.
 */

let sequence = 0;

function nextId(): string {
  sequence += 1;
  return `agent-file-${Date.now()}-${sequence}`;
}

function resolvedMediaType(file: File): string {
  if (file.type) return file.type.toLowerCase();
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return MEDIA_TYPE_BY_EXTENSION[extension] ?? "";
}

function isImage(mediaType: string): boolean {
  return mediaType.startsWith("image/");
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(reader.error ?? new Error("The file could not be read."));
    reader.readAsDataURL(file);
  });
}

export function useAgentAttachments(): AgentAttachmentStore {
  const [attachments, setAttachments] = React.useState<AgentAttachment[]>([]);
  // The latest list for callbacks that must read synchronously: staging twice
  // in one tick, or taking the parts before React has re-rendered.
  const attachmentsRef = React.useRef<AgentAttachment[]>([]);
  attachmentsRef.current = attachments;

  const publish = React.useCallback((next: AgentAttachment[]) => {
    attachmentsRef.current = next;
    setAttachments(next);
  }, []);

  React.useEffect(() => {
    return () => {
      for (const item of attachmentsRef.current) {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      }
      attachmentsRef.current = [];
    };
  }, []);

  const addFiles = React.useCallback(
    (files: FileList | readonly File[]) => {
      const current = attachmentsRef.current;
      const next = [...current];
      let ready = current.filter((item) => !item.error).length;
      let total = current.reduce((sum, item) => (item.error ? sum : sum + item.size), 0);
      for (const file of Array.from(files)) {
        const mediaType = resolvedMediaType(file);
        const id = nextId();
        const base = { id, file, name: file.name, mediaType, size: file.size };
        if (ready >= MAX_FILES) {
          next.push({ ...base, error: "tooMany" });
          continue;
        }
        if (file.size <= 0) {
          next.push({ ...base, error: "empty" });
          continue;
        }
        if (!ALLOWED_MEDIA_TYPES.has(mediaType)) {
          next.push({ ...base, error: "unsupported" });
          continue;
        }
        if (file.size > MAX_FILE_BYTES) {
          next.push({ ...base, error: "tooLarge" });
          continue;
        }
        if (total + file.size > MAX_TOTAL_BYTES) {
          next.push({ ...base, error: "totalTooLarge" });
          continue;
        }
        ready += 1;
        total += file.size;
        next.push({
          ...base,
          ...(isImage(mediaType) ? { previewUrl: URL.createObjectURL(file) } : {}),
        });
      }
      publish(next);
    },
    [publish],
  );

  const remove = React.useCallback(
    (id: string) => {
      const item = attachmentsRef.current.find((entry) => entry.id === id);
      if (item?.previewUrl) URL.revokeObjectURL(item.previewUrl);
      publish(attachmentsRef.current.filter((entry) => entry.id !== id));
    },
    [publish],
  );

  const clear = React.useCallback(() => {
    for (const item of attachmentsRef.current) {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    }
    publish([]);
  }, [publish]);

  const takeParts = React.useCallback(async (): Promise<AgentAttachmentPart[]> => {
    const ready = attachmentsRef.current.filter((item) => !item.error);
    if (ready.length === 0) return [];
    const parts = await Promise.all(
      ready.map(async (item) => {
        try {
          const data = await readDataUrl(item.file);
          if (!data) return null;
          return {
            type: "file" as const,
            mediaType: item.mediaType || "application/octet-stream",
            filename: item.name,
            data,
          };
        } catch {
          return null;
        }
      }),
    );
    for (const item of ready) {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    }
    // Only the rejected items remain, so the reader keeps the reason on screen.
    publish(attachmentsRef.current.filter((item) => item.error));
    return parts.filter((part): part is AgentAttachmentPart => part !== null);
  }, [publish]);

  return {
    attachments,
    readyCount: attachments.filter((item) => !item.error).length,
    addFiles,
    remove,
    clear,
    takeParts,
  };
}
