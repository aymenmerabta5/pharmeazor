"use client";
import * as React from "react";
import type { DocumentVersionsView } from "./document-versions";
import { SourceDocumentRequestError, readDocumentVersions } from "./queries";

export type DocumentVersionsState = "idle" | "loading" | "ready" | "error";

export interface DocumentVersionsController {
  readonly state: DocumentVersionsState;
  readonly versions: DocumentVersionsView | null;
  readonly httpStatus: number | null;
  readonly retry: () => void;
}

interface VersionsRead {
  readonly chunkId: string;
  readonly outcome:
    | { readonly status: "ready"; readonly versions: DocumentVersionsView }
    | { readonly status: "error"; readonly httpStatus: number | null };
}

/**
 * Owns the versions panel's request for the open document.
 *
 * The read is aborted when the sheet closes or another document opens, and the
 * retained result is keyed by chunk id, so a slow response can never describe a
 * document the reader is no longer looking at. The request itself lives in
 * `queries.ts`, the feature's remote owner.
 */
export function useDocumentVersions(chunkId: string | null): DocumentVersionsController {
  const [attempt, setAttempt] = React.useState(0);
  const [read, setRead] = React.useState<VersionsRead | null>(null);

  React.useEffect(() => {
    if (!chunkId) return;
    const requested = chunkId;
    const controller = new AbortController();
    void readDocumentVersions(requested, controller.signal)
      .then((versions) => {
        if (!controller.signal.aborted) {
          setRead({ chunkId: requested, outcome: { status: "ready", versions } });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setRead({
          chunkId: requested,
          outcome: {
            status: "error",
            httpStatus: error instanceof SourceDocumentRequestError ? error.httpStatus : null,
          },
        });
      });
    return () => controller.abort();
  }, [chunkId, attempt]);

  const retry = React.useCallback(() => {
    setRead(null);
    setAttempt((value) => value + 1);
  }, []);

  const current = chunkId !== null && read?.chunkId === chunkId ? read.outcome : null;
  return {
    state: chunkId === null ? "idle" : current === null ? "loading" : current.status,
    versions: current?.status === "ready" ? current.versions : null,
    httpStatus: current?.status === "error" ? current.httpStatus : null,
    retry,
  };
}
