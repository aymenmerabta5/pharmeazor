"use client";
import * as React from "react";
import type { AgentEvidenceDocument } from "./evidence";
import { sourceDocumentFor, type AgentSourceDocument } from "./document-viewer";
import { useSourceDocument, type SourceDocumentController } from "./use-source-document";

/** The document sheet's whole workflow: what is open, what was read, how to retry. */
export interface AgentDocumentViewerState extends SourceDocumentController {
  readonly open: boolean;
  readonly chunkId: string | null;
  /** The unique document behind the open chunk, from the answer's evidence. */
  readonly document: AgentSourceDocument | null;
  readonly openDocument: (chunkId: string) => void;
  readonly closeDocument: () => void;
}

/**
 * Owns the viewer sheet's lifecycle.
 *
 * The open chunk id is UI state; the document read is the `useSourceDocument`
 * workflow. Both stay here so the provider below the composition boundary can
 * stay a declarative wrapper and the sheet stays a prop-driven view.
 */
export function useAgentDocumentViewer(
  documents: readonly AgentEvidenceDocument[],
): AgentDocumentViewerState {
  const [openChunkId, setOpenChunkId] = React.useState<string | null>(null);
  const sourceDocument = useSourceDocument(openChunkId);
  const openDocument = React.useCallback((chunkId: string) => {
    setOpenChunkId(chunkId);
  }, []);
  const closeDocument = React.useCallback(() => {
    setOpenChunkId(null);
  }, []);
  const document = openChunkId ? sourceDocumentFor(documents, openChunkId) : null;
  return {
    open: openChunkId !== null,
    chunkId: openChunkId,
    document,
    openDocument,
    closeDocument,
    ...sourceDocument,
  };
}
