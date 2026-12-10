import * as React from "react";
import { downloadSourceDocument } from "./source-document";

/** A document action that ended without a share sheet. */
export interface SourceDocumentNotice {
  readonly chunkId: string;
  readonly kind: "failed" | "sharing_unavailable";
}

export interface SourceDocumentState {
  readonly downloadingChunkId: string | null;
  readonly notice: SourceDocumentNotice | null;
  readonly download: (chunkId: string) => void;
}

/**
 * Owns the document download workflow: one transfer at a time, its pending
 * state and the failure it leaves behind.
 *
 * The share sheet is the feedback for success, so no success notice is kept.
 * Only an outcome that produced nothing is recorded, keyed by the document it
 * belongs to.
 */
export function useSourceDocument(): SourceDocumentState {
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

  const download = React.useCallback((chunkId: string): void => {
    if (busy.current) return;
    busy.current = true;
    setDownloadingChunkId(chunkId);
    setNotice(null);
    void downloadSourceDocument(chunkId)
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
