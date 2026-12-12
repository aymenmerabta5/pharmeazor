import * as React from "react";
import { useForm } from "@tanstack/react-form";
import { resolveParagraphTap, type MobileAnnotation } from "./document-viewer";

/** What the editor is editing: a fresh paragraph target, or a saved item. */
export type AnnotationEditorTarget =
  | { readonly mode: "create"; readonly quote: string }
  | { readonly mode: "edit"; readonly annotationId: string };

/** The editor form: the note text and whether the quote is highlighted. */
export interface AnnotationEditorValues {
  readonly note: string;
  readonly highlight: boolean;
}

/**
 * The annotation editor workflow: the form (owned by the form library, views
 * only bind fields), the editor target, annotate mode and the list-focus id.
 *
 * Item lookup and submit stay with the local-items hook, which passes them
 * in (`getItems`, `submit`); both are read through refs so the stable
 * callbacks below always see the latest render's values.
 */
export function useAnnotationEditor(input: {
  readonly getItems: () => readonly MobileAnnotation[];
  readonly submit: () => void;
  readonly invalidMessage: () => string;
}) {
  const [annotateMode, setAnnotateMode] = React.useState(false);
  const [editor, setEditor] = React.useState<AnnotationEditorTarget | null>(null);
  const [focusAnnotationId, setFocusAnnotationId] = React.useState<string | null>(null);

  const getItemsRef = React.useRef(input.getItems);
  getItemsRef.current = input.getItems;
  const submitRef = React.useRef(input.submit);
  submitRef.current = input.submit;
  const invalidRef = React.useRef(input.invalidMessage);
  invalidRef.current = input.invalidMessage;

  const defaultValues: AnnotationEditorValues = { note: "", highlight: true };
  const form = useForm({
    defaultValues,
    validators: {
      onSubmit: ({ value }) =>
        value.highlight || value.note.trim().length > 0 ? undefined : invalidRef.current(),
    },
    onSubmit: async () => {
      submitRef.current();
    },
  });

  const toggleAnnotateMode = React.useCallback((): void => {
    setAnnotateMode((value) => !value);
  }, []);

  const openCreate = React.useCallback(
    (quote: string): void => {
      form.reset({ note: "", highlight: true });
      setEditor({ mode: "create", quote });
    },
    [form],
  );

  const openEdit = React.useCallback(
    (annotationId: string): void => {
      const existing = getItemsRef.current().find((item) => item.id === annotationId);
      if (!existing) return;
      form.reset({ note: existing.note ?? "", highlight: existing.kind === "highlight" });
      setEditor({ mode: "edit", annotationId });
    },
    [form],
  );

  const handleParagraphTap = React.useCallback(
    (paragraphText: string): void => {
      const target = resolveParagraphTap(paragraphText, getItemsRef.current(), annotateMode);
      if (!target) return;
      if (target.mode === "edit") {
        openEdit(target.annotationId);
      } else {
        openCreate(target.quote);
      }
    },
    [annotateMode, openCreate, openEdit],
  );

  const closeEditor = React.useCallback((): void => {
    setEditor(null);
  }, []);

  const focusAnnotation = React.useCallback((annotationId: string): void => {
    setFocusAnnotationId(annotationId);
  }, []);

  const resetEditor = React.useCallback((): void => {
    setAnnotateMode(false);
    setEditor(null);
    setFocusAnnotationId(null);
  }, []);

  return {
    annotateMode,
    editor,
    form,
    focusAnnotationId,
    toggleAnnotateMode,
    handleParagraphTap,
    openEdit,
    closeEditor,
    focusAnnotation,
    resetEditor,
  };
}

export type AnnotationEditor = ReturnType<typeof useAnnotationEditor>;
export type AnnotationEditorForm = AnnotationEditor["form"];
