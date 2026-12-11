"use client";
import * as React from "react";
import type { Viewer } from "@embedpdf/viewer-react";
import type { AgentEvidenceDocument } from "./evidence";
import { sourceDocumentFor, type AgentSourceDocument } from "./document-viewer";
import {
  encodeAnnotationBundle,
  type SavedAnnotationBundle,
  type ViewerAnnotationBundle,
} from "./annotation-persistence";
import { saveAnnotationLayer } from "./mutations";
import { readAnnotationLayer } from "./queries";
import { useDocumentVersions, type DocumentVersionsController } from "./use-document-versions";
import { useSourceDocument, type SourceDocumentController } from "./use-source-document";

/** The save lifecycle of the annotation layer, never optimistic. */
export type AnnotationSaveState = "idle" | "saving" | "saved" | "error";
/** Whether the saved layer could be restored before annotating. */
export type AnnotationLoadState = "idle" | "loading" | "ready" | "error";

/** The document sheet's whole workflow: what is open, what was read, what was annotated. */
export interface AgentDocumentViewerState extends SourceDocumentController {
  readonly open: boolean;
  readonly chunkId: string | null;
  /** The passage the reader clicked, located and highlighted by the viewer. */
  readonly passage: string | null;
  /** The unique document behind the open chunk, from the answer's evidence. */
  readonly document: AgentSourceDocument | null;
  readonly openDocument: (chunkId: string, passage: string | null) => void;
  readonly closeDocument: () => void;
  /** The layer the viewer restores when it opens, if one was saved. */
  readonly savedAnnotations: SavedAnnotationBundle | null;
  readonly annotationLoadState: AnnotationLoadState;
  readonly annotationSaveState: AnnotationSaveState;
  /** The live viewer instance, registered by the PDF surface once it is ready. */
  readonly registerViewer: (viewer: Viewer | null) => void;
  readonly saveAnnotations: () => void;
  /** The archived versions of the open document, read-only. */
  readonly versions: DocumentVersionsController;
}

interface LayerState {
  readonly chunkId: string;
  readonly bundle: SavedAnnotationBundle | null;
  readonly status: "ready" | "error";
}

interface SaveState {
  readonly chunkId: string;
  readonly state: Exclude<AnnotationSaveState, "idle">;
}

/**
 * Owns the viewer sheet's lifecycle.
 *
 * The open chunk id is UI state; the document read and the annotation layer are
 * workflows. Both stay here so the provider below the composition boundary can
 * stay a declarative wrapper and the sheet stays a prop-driven view.
 *
 * The saved layer is loaded when a document opens and restored by the viewer.
 * A failed load disables saving: writing over a layer the reader never saw
 * would silently destroy their notes. Every result belongs to the chunk it was
 * requested for, so a slow response can never speak for another document.
 */
export function useAgentDocumentViewer(
  documents: readonly AgentEvidenceDocument[],
): AgentDocumentViewerState {
  const [openRequest, setOpenRequest] = React.useState<{
    readonly chunkId: string;
    readonly passage: string | null;
  } | null>(null);
  const openChunkId = openRequest?.chunkId ?? null;
  const sourceDocument = useSourceDocument(openChunkId);
  const versions = useDocumentVersions(openChunkId);
  const [layerState, setLayerState] = React.useState<LayerState | null>(null);
  const [saveState, setSaveState] = React.useState<SaveState | null>(null);
  const viewerRef = React.useRef<Viewer | null>(null);
  // Only the newest save may settle the visible state: an older failure must
  // never overwrite a newer success.
  const saveRequestRef = React.useRef(0);

  React.useEffect(() => {
    if (!openChunkId) return;
    const requested = openChunkId;
    const controller = new AbortController();
    void readAnnotationLayer(requested, controller.signal)
      .then((bundle) => {
        if (!controller.signal.aborted) {
          setLayerState({ chunkId: requested, bundle, status: "ready" });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setLayerState({ chunkId: requested, bundle: null, status: "error" });
        }
      });
    return () => controller.abort();
  }, [openChunkId]);

  const openDocument = React.useCallback((chunkId: string, passage: string | null) => {
    setOpenRequest({ chunkId, passage });
  }, []);
  const closeDocument = React.useCallback(() => {
    setOpenRequest(null);
  }, []);
  const registerViewer = React.useCallback((viewer: Viewer | null) => {
    viewerRef.current = viewer;
  }, []);
  const saveAnnotations = React.useCallback(() => {
    const viewer = viewerRef.current;
    const chunkId = openChunkId;
    if (!viewer || !chunkId) return;
    const annotation = (viewer as unknown as { get?: (name: string) => unknown }).get?.(
      "annotation",
    ) as { export?: () => Promise<unknown> } | undefined;
    if (!annotation?.export) {
      setSaveState({ chunkId, state: "error" });
      return;
    }
    const request = saveRequestRef.current + 1;
    saveRequestRef.current = request;
    const settle = (state: "saved" | "error"): void => {
      if (saveRequestRef.current === request) setSaveState({ chunkId, state });
    };
    setSaveState({ chunkId, state: "saving" });
    void annotation
      .export()
      .then((bundle) => encodeAnnotationBundle(bundle as ViewerAnnotationBundle))
      .then((encoded) => {
        if (!encoded) throw new Error("The annotation bundle cannot be restored.");
        return saveAnnotationLayer({ chunkId, bundle: encoded });
      })
      .then(() => settle("saved"))
      .catch(() => settle("error"));
  }, [openChunkId]);

  const layer = layerState?.chunkId === openChunkId ? layerState : null;
  const annotationLoadState: AnnotationLoadState = !openChunkId
    ? "idle"
    : layer
      ? layer.status
      : "loading";
  const annotationSaveState: AnnotationSaveState =
    saveState?.chunkId === openChunkId ? saveState.state : "idle";
  const document = openChunkId ? sourceDocumentFor(documents, openChunkId) : null;
  return {
    open: openChunkId !== null,
    chunkId: openChunkId,
    passage: openRequest?.passage ?? null,
    document,
    openDocument,
    closeDocument,
    savedAnnotations: layer?.bundle ?? null,
    annotationLoadState,
    annotationSaveState,
    registerViewer,
    saveAnnotations,
    versions,
    ...sourceDocument,
  };
}
