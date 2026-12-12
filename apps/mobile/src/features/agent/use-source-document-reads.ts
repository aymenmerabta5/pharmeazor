import * as React from "react";
import {
  SourceDocumentRequestError,
  readDocumentVersions,
  readSourceDocument,
  type MobileSourceDocumentView,
} from "./queries";
import type { DocumentVersionsView } from "./document-viewer";

/** The read state of the document behind the open passage. */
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
 * The document and version-history reads of the open passage.
 *
 * One chunk at a time. Every read is aborted when the viewer closes or another
 * passage opens, and every result is keyed by the chunk it was requested for,
 * so a slow response can never describe a document the reader left. The remote
 * calls themselves live in `queries.ts`.
 */
export function useSourceDocumentReads(openChunkId: string | null) {
  const [read, setRead] = React.useState<Read | null>(null);
  const [versionsRead, setVersionsRead] = React.useState<VersionsRead | null>(null);
  const [documentAttempt, setDocumentAttempt] = React.useState(0);
  const [versionsAttempt, setVersionsAttempt] = React.useState(0);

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

  const retryDocument = React.useCallback((): void => {
    setRead(null);
    setDocumentAttempt((value) => value + 1);
  }, []);
  const retryVersions = React.useCallback((): void => {
    setVersionsRead(null);
    setVersionsAttempt((value) => value + 1);
  }, []);
  const resetReads = React.useCallback((): void => {
    setRead(null);
    setVersionsRead(null);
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

  return { documentState, versions, retryDocument, resetReads };
}

export type SourceDocumentReads = ReturnType<typeof useSourceDocumentReads>;
