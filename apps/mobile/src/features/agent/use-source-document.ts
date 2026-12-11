import * as React from "react";
import { downloadSourceDocument } from "./source-document";
import {
  SourceDocumentRequestError,
  readDocumentVersions,
  readSourceDocument,
  type MobileSourceDocumentView,
} from "./queries";
import type { DocumentVersionsView, SourceServedAs } from "./document-viewer";

/** A document action that ended without a share sheet. */
export interface SourceDocumentNotice {
  readonly chunkId: string;
  readonly kind: "failed" | "sharing_unavailable";
}

/** The passage the reader opened the viewer from, with the evidence it came from. */
export interface SourceDocumentOpenRequest {
  readonly chunkId: string;
  readonly passage: string | null;
  readonly title: string;
  readonly sourceName: string;
  readonly authorityLevel: number;
  readonly authorityLabel: string;
  readonly publicationDate: string | null;
  readonly collectedAt: string | null;
}

export type SourceDocumentReadState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly document: MobileSourceDocumentView }
  | { readonly status: "error"; readonly httpStatus: number | null };

export interface DocumentVersionsState {
  readonly state: "idle" | "loading" | "ready" | "error";
  readonly versions: DocumentVersionsView | null;
  readonly httpStatus: number | null;
  readonly retry: () => void;
}

export interface SourceDocumentState {
  readonly downloadingChunkId: string | null;
  readonly notice: SourceDocumentNotice | null;
  /** Download one form of the document; the variant defaults to what the route can read. */
  readonly download: (chunkId: string, variant?: SourceServedAs) => void;
  readonly openRequest: SourceDocumentOpenRequest | null;
  readonly documentState: SourceDocumentReadState | null;
  readonly versions: DocumentVersionsState;
  readonly open: (request: SourceDocumentOpenRequest) => void;
  readonly close: () => void;
  readonly retryDocument: () => void;
}

interface Read {
  readonly chunkId: string;
  readonly state: SourceDocumentReadState;
}

interface VersionsRead {
  readonly chunkId: string;
  readonly state: Exclude<DocumentVersionsState["state"], "idle">;
  readonly versions: DocumentVersionsView | null;
  readonly httpStatus: number | null;
}

/**
 * Owns the source viewer workflow: which passage is open, the document read,
 * its version history, and the download transfer.
 *
 * One chunk at a time. Every read is aborted when the viewer closes or another
 * passage opens, and every result is keyed by the chunk it was requested for,
 * so a slow response can never describe a document the reader left. The remote
 * calls themselves live in `queries.ts` and `source-document.ts`.
 */
export function useSourceDocument(): SourceDocumentState {
  const [downloadingChunkId, setDownloadingChunkId] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<SourceDocumentNotice | null>(null);
  const [openRequest, setOpenRequest] = React.useState<SourceDocumentOpenRequest | null>(null);
  const [read, setRead] = React.useState<Read | null>(null);
  const [versionsRead, setVersionsRead] = React.useState<VersionsRead | null>(null);
  const [documentAttempt, setDocumentAttempt] = React.useState(0);
  const [versionsAttempt, setVersionsAttempt] = React.useState(0);
  const busy = React.useRef(false);
  const mounted = React.useRef(true);
  const openChunkId = openRequest?.chunkId ?? null;

  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  React.useEffect(() => {
    if (!openChunkId) return;
    const requested = openChunkId;
    const controller = new AbortController();
    void readSourceDocument(requested, controller.signal)
      .then((document) => {
        if (!controller.signal.aborted) {
          setRead({ chunkId: requested, state: { status: "ready", document } });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setRead({
          chunkId: requested,
          state: {
            status: "error",
            httpStatus: error instanceof SourceDocumentRequestError ? error.httpStatus : null,
          },
        });
      });
    return () => controller.abort();
  }, [openChunkId, documentAttempt]);

  React.useEffect(() => {
    if (!openChunkId) return;
    const requested = openChunkId;
    const controller = new AbortController();
    void readDocumentVersions(requested, controller.signal)
      .then((versions) => {
        if (!controller.signal.aborted) {
          setVersionsRead({ chunkId: requested, state: "ready", versions, httpStatus: null });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setVersionsRead({
          chunkId: requested,
          state: "error",
          versions: null,
          httpStatus: error instanceof SourceDocumentRequestError ? error.httpStatus : null,
        });
      });
    return () => controller.abort();
  }, [openChunkId, versionsAttempt]);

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

  const open = React.useCallback((request: SourceDocumentOpenRequest): void => {
    setRead(null);
    setVersionsRead(null);
    setOpenRequest(request);
  }, []);
  const close = React.useCallback((): void => {
    setOpenRequest(null);
  }, []);
  const retryDocument = React.useCallback((): void => {
    setRead(null);
    setDocumentAttempt((value) => value + 1);
  }, []);
  const retryVersions = React.useCallback((): void => {
    setVersionsRead(null);
    setVersionsAttempt((value) => value + 1);
  }, []);

  const documentState: SourceDocumentReadState | null = !openChunkId
    ? null
    : read?.chunkId === openChunkId
      ? read.state
      : { status: "loading" };
  const versions: DocumentVersionsState = {
    state: !openChunkId
      ? "idle"
      : versionsRead?.chunkId === openChunkId
        ? versionsRead.state
        : "loading",
    versions:
      versionsRead?.chunkId === openChunkId && versionsRead.state === "ready"
        ? versionsRead.versions
        : null,
    httpStatus:
      versionsRead?.chunkId === openChunkId && versionsRead.state === "error"
        ? versionsRead.httpStatus
        : null,
    retry: retryVersions,
  };

  return {
    downloadingChunkId,
    notice,
    download,
    openRequest,
    documentState,
    versions,
    open,
    close,
    retryDocument,
  };
}
