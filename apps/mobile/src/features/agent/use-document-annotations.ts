import * as React from "react";
import { usePlatformI18n } from "@/lib/i18n";
import {
  createMobileAnnotation,
  createMobileAnnotationId,
  updateMobileAnnotation,
  type MobileAnnotation,
} from "./document-viewer";
import {
  hydrateMobileAnnotations,
  mobileAnnotationsSnapshot,
  saveMobileAnnotations,
} from "./annotation-store";
import { viewerCopy } from "./viewer-copy";
import { useAnnotationEditor, type AnnotationEditor } from "./use-annotation-editor-form";

export type {
  AnnotationEditorForm,
  AnnotationEditorTarget,
  AnnotationEditorValues,
} from "./use-annotation-editor-form";

interface LocalRead {
  readonly chunkId: string;
  readonly scope: string;
  readonly items: readonly MobileAnnotation[];
  /** The AsyncStorage read settled, so the items may merge with the server. */
  readonly ready: boolean;
}

/**
 * This device's mobile annotations of the open document: the account-scoped
 * local items, their mutations, and (composed) the editor workflow.
 *
 * Writes land in `annotation-store` immediately; the caller is notified via
 * `onItemsChanged` so it can sync into the server envelope. `replaceItems`
 * is the merge direction (server items flowing down) and never syncs back.
 * The merge must wait for `itemsReady`: before hydration the in-memory
 * snapshot may miss stored items a relaunch has not read yet.
 */
export function useDocumentAnnotations(input: {
  readonly openChunkId: string | null;
  readonly scope: string;
  readonly onItemsChanged: (chunkId: string, items: readonly MobileAnnotation[]) => void;
}) {
  const { openChunkId, scope, onItemsChanged } = input;
  const { locale } = usePlatformI18n();
  const [localRead, setLocalRead] = React.useState<LocalRead | null>(null);

  const openChunkRef = React.useRef(openChunkId);
  openChunkRef.current = openChunkId;
  const scopeRef = React.useRef(scope);
  scopeRef.current = scope;
  const onChangedRef = React.useRef(onItemsChanged);
  onChangedRef.current = onItemsChanged;
  const itemsRef = React.useRef<readonly MobileAnnotation[]>([]);
  const editorRef = React.useRef<AnnotationEditor | null>(null);
  const copyRef = React.useRef(viewerCopy(locale));
  copyRef.current = viewerCopy(locale);

  const applyItems = React.useCallback(
    (chunkId: string, next: readonly MobileAnnotation[], sync: boolean): void => {
      saveMobileAnnotations(scopeRef.current, chunkId, next);
      setLocalRead((current) => ({
        chunkId,
        scope: scopeRef.current,
        items: next,
        ready:
          current?.chunkId === chunkId && current.scope === scopeRef.current
            ? current.ready
            : false,
      }));
      if (sync) onChangedRef.current(chunkId, next);
    },
    [],
  );

  /** Create or update the item the editor holds, then persist and sync it. */
  const submitEditor = React.useCallback((): void => {
    const chunkId = openChunkRef.current;
    const editor = editorRef.current;
    if (!chunkId || !editor?.editor) return;
    const target = editor.editor;
    const note = editor.form.state.values.note.trim();
    const kind = editor.form.state.values.highlight ? "highlight" : "note";
    const now = new Date().toISOString();
    const items = itemsRef.current.filter((item) => item.chunkId === chunkId);
    let next: MobileAnnotation[];
    if (target.mode === "edit") {
      const existing = items.find((item) => item.id === target.annotationId);
      if (!existing) return;
      next = items.map((item) =>
        item.id === existing.id
          ? updateMobileAnnotation(existing, { kind, note: note || undefined, now })
          : item,
      );
    } else {
      const created = createMobileAnnotation({
        id: createMobileAnnotationId(Date.now(), Math.random().toString(36).slice(2, 10)),
        chunkId,
        kind,
        quote: target.quote,
        note: note || undefined,
        now,
      });
      next = [...items, created];
      editor.focusAnnotation(created.id);
    }
    applyItems(chunkId, next, true);
    editor.closeEditor();
  }, [applyItems]);

  const editor = useAnnotationEditor({
    getItems: () => itemsRef.current,
    submit: submitEditor,
    invalidMessage: () => copyRef.current.annotationInvalid,
  });
  editorRef.current = editor;

  React.useEffect(() => {
    if (!openChunkId) return;
    const requested = openChunkId;
    const requestedScope = scope;
    setLocalRead({
      chunkId: requested,
      scope: requestedScope,
      items: mobileAnnotationsSnapshot(requestedScope, requested),
      ready: false,
    });
    let cancelled = false;
    void hydrateMobileAnnotations(requestedScope, requested).then((items) => {
      if (!cancelled) {
        setLocalRead({ chunkId: requested, scope: requestedScope, items, ready: true });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [openChunkId, scope]);

  const deleteAnnotation = React.useCallback(
    (annotationId: string): void => {
      const chunkId = openChunkRef.current;
      const currentEditor = editorRef.current;
      if (!chunkId || !currentEditor) return;
      applyItems(
        chunkId,
        itemsRef.current.filter((item) => item.id !== annotationId),
        true,
      );
      currentEditor.closeEditor();
    },
    [applyItems],
  );

  /** Replace the local set from a merge, without syncing it back up. */
  const replaceItems = React.useCallback(
    (chunkId: string, items: readonly MobileAnnotation[]): void => {
      applyItems(chunkId, items, false);
    },
    [applyItems],
  );

  const resetLocal = React.useCallback((): void => {
    setLocalRead(null);
    editorRef.current?.resetEditor();
  }, []);

  const items =
    openChunkId !== null && localRead?.chunkId === openChunkId && localRead?.scope === scope
      ? localRead.items
      : [];
  itemsRef.current = items;
  const itemsReady =
    openChunkId !== null &&
    localRead?.chunkId === openChunkId &&
    localRead?.scope === scope &&
    localRead.ready;

  return {
    items,
    itemsReady,
    annotateMode: editor.annotateMode,
    editor: editor.editor,
    form: editor.form,
    focusAnnotationId: editor.focusAnnotationId,
    toggleAnnotateMode: editor.toggleAnnotateMode,
    handleParagraphTap: editor.handleParagraphTap,
    openEdit: editor.openEdit,
    closeEditor: editor.closeEditor,
    deleteAnnotation,
    focusAnnotation: editor.focusAnnotation,
    replaceItems,
    resetLocal,
  };
}

export type DocumentAnnotations = ReturnType<typeof useDocumentAnnotations>;
