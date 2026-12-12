import * as React from "react";
import { useAuth } from "@/hooks/use-auth";
import { readAnnotationLayer, saveAnnotationLayer } from "./queries";
import {
  extractMobileAnnotations,
  isSavedAnnotationBundle,
  mergeMobileAnnotationSets,
  mergeMobileAnnotationsIntoBundle,
  mobileAnnotationSetsEqual,
  type MobileAnnotation,
  type SavedAnnotationBundle,
} from "./document-viewer";
import {
  useDocumentAnnotations,
  type AnnotationEditorForm,
  type AnnotationEditorTarget,
} from "./use-document-annotations";

export type {
  AnnotationEditorForm,
  AnnotationEditorTarget,
  AnnotationEditorValues,
} from "./use-document-annotations";

/** The save lifecycle of the server sync, never optimistic about the server. */
export type AnnotationSaveState = "idle" | "saving" | "saved" | "error";
/** Whether the saved annotation layer could be loaded for the open document. */
export type AnnotationLoadState = "idle" | "loading" | "ready" | "error";

/**
 * The annotation layer of the open source document.
 *
 * Two layers, kept distinct: the server bundle (`bundle`, loaded and counted
 * exactly as before — web EmbedPDF items included) and this device's
 * mobile-native items (`items`, owned by `useDocumentAnnotations`). Mobile
 * items merge into the server envelope by replacing only `mobile:` items, so
 * web-created marks are preserved untouched; a failed load or sync never
 * loses the local items and is reported through `loadState`/`saveState`.
 */
export interface SourceDocumentAnnotations {
  readonly loadState: AnnotationLoadState;
  readonly bundle: SavedAnnotationBundle | null;
  /** Saved marks in the effective layer: web items plus local mobile items. */
  readonly count: number;
  readonly saveState: AnnotationSaveState;
  /** This device's mobile annotations of the open document. */
  readonly items: readonly MobileAnnotation[];
  /** Local items not yet confirmed in the server envelope. */
  readonly pendingSync: boolean;
  /** Paragraph taps target a new annotation while this is on. */
  readonly annotateMode: boolean;
  readonly editor: AnnotationEditorTarget | null;
  readonly form: AnnotationEditorForm;
  /** The annotation the text surface should scroll to, when set by the list. */
  readonly focusAnnotationId: string | null;
  /** Re-sync the local items into the server envelope. */
  readonly saveAnnotations: () => void;
  readonly toggleAnnotateMode: () => void;
  /** A paragraph tap: edit its annotation, or target a new one in annotate mode. */
  readonly handleParagraphTap: (quote: string) => void;
  readonly openEdit: (annotationId: string) => void;
  readonly closeEditor: () => void;
  readonly deleteAnnotation: (annotationId: string) => void;
  readonly focusAnnotation: (annotationId: string) => void;
}

interface AnnotationRead {
  readonly chunkId: string;
  readonly bundle: SavedAnnotationBundle | null;
  readonly status: "ready" | "error";
}

interface AnnotationSave {
  readonly chunkId: string;
  readonly state: Exclude<AnnotationSaveState, "idle">;
}

/**
 * The server side of the open document's annotations: the layer load keyed by
 * chunk, the sync of local items into its envelope, and the one-time merge
 * of device and server mobile sets. The local items and editor workflow live
 * in `useDocumentAnnotations`; the remote calls live in `queries.ts`.
 */
export function useSourceDocumentAnnotations(input: { readonly openChunkId: string | null }) {
  const { openChunkId } = input;
  // The conversation store scopes by account id; annotations do the same, so
  // one account never restores another's device annotations.
  const auth = useAuth();
  const scope = auth.user?.id ?? "anonymous";

  const [annotationRead, setAnnotationRead] = React.useState<AnnotationRead | null>(null);
  const [annotationSave, setAnnotationSave] = React.useState<AnnotationSave | null>(null);
  const mounted = React.useRef(true);
  // Only the newest annotation save may settle the visible state.
  const saveRequestRef = React.useRef(0);
  // The chunk+scope whose server/local merge already ran for this load.
  const mergedKeyRef = React.useRef<string | null>(null);
  const serverReadRef = React.useRef<AnnotationRead | null>(null);
  serverReadRef.current = annotationRead;

  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /**
   * Fold the items into the loaded server envelope and POST it.
   *
   * Only runs against a successfully loaded layer: saving against an unseen
   * bundle could drop web-created marks. The merged envelope is validated
   * before it is sent, and the reported state comes from the server answer.
   */
  const syncItems = React.useCallback(
    (chunkId: string, items: readonly MobileAnnotation[]): void => {
      const read = serverReadRef.current;
      if (!read || read.chunkId !== chunkId || read.status !== "ready") return;
      const envelope = mergeMobileAnnotationsIntoBundle(
        read.bundle,
        items.filter((item) => item.chunkId === chunkId),
      );
      if (!isSavedAnnotationBundle(envelope)) {
        if (mounted.current) setAnnotationSave({ chunkId, state: "error" });
        return;
      }
      const request = saveRequestRef.current + 1;
      saveRequestRef.current = request;
      const settle = (state: "saved" | "error"): void => {
        if (mounted.current && saveRequestRef.current === request) {
          setAnnotationSave({ chunkId, state });
        }
      };
      setAnnotationSave({ chunkId, state: "saving" });
      void saveAnnotationLayer({ chunkId, bundle: envelope })
        .then(() => {
          if (mounted.current && saveRequestRef.current === request) {
            setAnnotationRead({ chunkId, bundle: envelope, status: "ready" });
          }
          settle("saved");
        })
        .catch(() => settle("error"));
    },
    [],
  );

  const local = useDocumentAnnotations({ openChunkId, scope, onItemsChanged: syncItems });
  const itemsRef = React.useRef(local.items);
  itemsRef.current = local.items;

  React.useEffect(() => {
    if (!openChunkId) return;
    const requested = openChunkId;
    const controller = new AbortController();
    void readAnnotationLayer(requested, controller.signal)
      .then((bundle) => {
        if (!controller.signal.aborted) {
          setAnnotationRead({ chunkId: requested, bundle, status: "ready" });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setAnnotationRead({ chunkId: requested, bundle: null, status: "error" });
        }
      });
    return () => controller.abort();
  }, [openChunkId]);

  // Merge the device items with the mobile items the server already holds,
  // once per load and only after local hydration settled: newer wins per id,
  // and a difference is synced back up.
  React.useEffect(() => {
    if (!openChunkId || !local.itemsReady) return;
    if (annotationRead?.chunkId !== openChunkId || annotationRead.status !== "ready") return;
    const mergeKey = `${scope}:${openChunkId}`;
    if (mergedKeyRef.current === mergeKey) return;
    mergedKeyRef.current = mergeKey;
    const serverItems = extractMobileAnnotations(annotationRead.bundle).filter(
      (item) => item.chunkId === openChunkId,
    );
    const merged = mergeMobileAnnotationSets(local.items, serverItems);
    if (!mobileAnnotationSetsEqual(merged, local.items)) {
      local.replaceItems(openChunkId, merged);
    }
    if (!mobileAnnotationSetsEqual(merged, serverItems)) {
      syncItems(openChunkId, merged);
    }
  }, [annotationRead, local, openChunkId, scope, syncItems]);

  const saveAnnotations = React.useCallback((): void => {
    const read = serverReadRef.current;
    if (!read || read.status !== "ready") return;
    syncItems(
      read.chunkId,
      itemsRef.current.filter((item) => item.chunkId === read.chunkId),
    );
  }, [syncItems]);

  const resetAnnotations = React.useCallback((): void => {
    setAnnotationRead(null);
    setAnnotationSave(null);
    mergedKeyRef.current = null;
    local.resetLocal();
  }, [local.resetLocal]);

  const annotationLayer =
    openChunkId !== null && annotationRead?.chunkId === openChunkId ? annotationRead : null;
  const serverItems =
    annotationLayer?.status === "ready"
      ? extractMobileAnnotations(annotationLayer.bundle).filter(
          (item) => item.chunkId === openChunkId,
        )
      : [];
  const pendingSync =
    openChunkId !== null &&
    (annotationLayer?.status !== "ready"
      ? local.items.length > 0
      : !mobileAnnotationSetsEqual(local.items, serverItems));
  const webCount =
    annotationLayer?.status === "ready" && annotationLayer.bundle
      ? annotationLayer.bundle.items.length - serverItems.length
      : 0;

  const annotations: SourceDocumentAnnotations = {
    loadState: !openChunkId ? "idle" : annotationLayer ? annotationLayer.status : "loading",
    bundle: annotationLayer?.status === "ready" ? annotationLayer.bundle : null,
    count: annotationLayer?.status === "ready" ? webCount + local.items.length : 0,
    saveState: annotationSave?.chunkId === openChunkId ? annotationSave.state : "idle",
    items: local.items,
    pendingSync,
    annotateMode: local.annotateMode,
    editor: local.editor,
    form: local.form,
    focusAnnotationId: local.focusAnnotationId,
    saveAnnotations,
    toggleAnnotateMode: local.toggleAnnotateMode,
    handleParagraphTap: local.handleParagraphTap,
    openEdit: local.openEdit,
    closeEditor: local.closeEditor,
    deleteAnnotation: local.deleteAnnotation,
    focusAnnotation: local.focusAnnotation,
  };

  return { annotations, saveAnnotations, resetAnnotations };
}

export type SourceDocumentAnnotationsWorkflow = ReturnType<typeof useSourceDocumentAnnotations>;
