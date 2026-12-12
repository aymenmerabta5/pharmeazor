import * as React from "react";
import { downloadSourceDocument } from "./source-document";
import type { SourceServedAs } from "./document-viewer";

/** A document action that ended without a share sheet. */
export interface SourceDocumentNotice {
  readonly chunkId: string;
  readonly kind: "failed" | "sharing_unavailable";
}

/**
 * The download transfer of the source viewer: one download at a time, its
 * busy chunk and the notice for a transfer that ended without a share sheet.
 *
 * The bytes themselves are fetched by `downloadSourceDocument` in
 * `source-document.ts`; this hook owns only the transfer's lifecycle in the
 * viewer. An unmounted viewer never reports an outcome.
 */
export function useSourceDocumentDownload() {
  const [downloadingChunkId, setDownloadingChunkId] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<SourceDocumentNotice | null>(null);
  const busy = React.useRef(false);
  const mounted = React.useRef(true);

  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const download = React.useCallback((chunkId: string, variant?: SourceServedAs): void => {
    if (busy.current) return;
    busy.current = true;
    setDownloadingChunkId(chunkId);
    setNotice(null);
    void downloadSourceDocument(chunkId, variant)
      .then((outcome) => {
        if (outcome === "sharing_unavailable" && mounted.current) {
          setNotice({ chunkId, kind: "sharing_unavailable" });
        }
      })
      .catch(() => {
        if (mounted.current) setNotice({ chunkId, kind: "failed" });
      })
      .finally(() => {
        busy.current = false;
        if (mounted.current) setDownloadingChunkId(null);
      });
  }, []);

  return { downloadingChunkId, notice, download };
}

export type SourceDocumentDownload = ReturnType<typeof useSourceDocumentDownload>;
