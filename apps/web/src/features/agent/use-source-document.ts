"use client";
import * as React from "react";
import type { SourceDocumentState } from "./document-viewer";
import { SourceDocumentRequestError, readSourceDocument } from "./queries";

export interface SourceDocumentController {
  readonly state: SourceDocumentState | null;
  readonly loading: boolean;
  readonly retry: () => void;
}

/**
 * Owns the viewer's document request: one chunk at a time, its pending state,
 * its failure and a retry.
 *
 * The request itself lives in `queries.ts`, the feature's remote owner. It is
 * aborted when the sheet closes or another document opens, so a slow response
 * can never replace the document the reader is looking at. No state is
 * synchronised in an effect: the loading flag is derived from whether the
 * retained result belongs to the requested chunk.
 */
export function useSourceDocument(chunkId: string | null): SourceDocumentController {
  const [attempt, setAttempt] = React.useState(0);
  const [state, setState] = React.useState<SourceDocumentState | null>(null);

  React.useEffect(() => {
    if (!chunkId) return;
    // A local copy: the effect's setters may not close over a prop that the
    // next render can change.
    const requestedChunkId = chunkId;
    const controller = new AbortController();
    void readSourceDocument(requestedChunkId, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) setState(next);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          chunkId: requestedChunkId,
          status: "error",
          httpStatus: error instanceof SourceDocumentRequestError ? error.httpStatus : null,
        });
      });
    return () => controller.abort();
  }, [chunkId, attempt]);

  const retry = React.useCallback(() => {
    setState(null);
    setAttempt((value) => value + 1);
  }, []);

  const loading = chunkId !== null && (state === null || state.chunkId !== chunkId);
  return { state, loading, retry };
}
