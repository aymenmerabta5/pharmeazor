"use client";
import * as React from "react";
import type { Viewer } from "@embedpdf/viewer-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { useSurfaceTranslations } from "@/lib/translations";
import type { SavedAnnotationBundle } from "../annotation-persistence";
import type { AnnotationSaveState } from "../use-agent-document-viewer";
import type { DocumentVersionsController } from "../use-document-versions";
import type { AgentSourceDocument, SourceDocumentState } from "../document-viewer";
import { AgentDocumentBody } from "./agent-document-body";
import { AgentDocumentHeader } from "./agent-document-header";
import { AgentVersionsPanel } from "./agent-versions-panel";

/**
 * The side sheet that shows one source document.
 *
 * It is a pure view: the open chunk, the read result, the saved annotation
 * layer and the save action come from the composition boundary, which owns the
 * workflows. A PDF goes to EmbedPDF, text is scrolled as text, and any other
 * type is an explicit download state. The save button appears only for a PDF
 * whose layer could be loaded; a save is reported as saved or failed, never
 * optimistically.
 */
export function AgentDocumentSheet({
  open,
  chunkId,
  passage,
  document,
  state,
  loading,
  onRetry,
  onClose,
  savedAnnotations,
  onViewerReady,
  onSaveAnnotations,
  annotationSaveState,
  annotationSaveDisabled,
  versions,
}: {
  open: boolean;
  chunkId: string | null;
  passage: string | null;
  document: AgentSourceDocument | null;
  state: SourceDocumentState | null;
  loading: boolean;
  onRetry: () => void;
  onClose: () => void;
  savedAnnotations: SavedAnnotationBundle | null;
  onViewerReady: (viewer: Viewer | null) => void;
  onSaveAnnotations: () => void;
  annotationSaveState: AnnotationSaveState;
  annotationSaveDisabled: boolean;
  versions: DocumentVersionsController;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  const isPdf = state?.status === "ready" && state.kind === "pdf";
  return (
    <Sheet
      open={open}
      onOpenChange={(next: boolean) => {
        if (!next) onClose();
      }}
    >
      <SheetContent side="end" className="flex w-full flex-col gap-0 p-0 sm:max-w-3xl">
        <AgentDocumentHeader chunkId={chunkId} document={document} state={state} />
        <div className="min-h-0 flex-1">
          <AgentDocumentBody
            open={open}
            chunkId={chunkId}
            passage={passage}
            state={state}
            loading={loading}
            onRetry={onRetry}
            savedAnnotations={savedAnnotations}
            onViewerReady={onViewerReady}
          />
        </div>
        <AgentVersionsPanel controller={versions} />
        {isPdf ? (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border/70 px-5 py-2">
            <p className="text-[0.6875rem] leading-4 text-muted-foreground">
              {annotationSaveState === "saved"
                ? t("sourceAnnotationsSaved")
                : annotationSaveState === "error"
                  ? t("sourceAnnotationsSaveFailed")
                  : annotationSaveState === "saving"
                    ? t("sourceAnnotationsSaving")
                    : t("sourceViewerAnnotationsNote")}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={annotationSaveDisabled || annotationSaveState === "saving"}
              onClick={onSaveAnnotations}
            >
              {t("sourceAnnotationsSave")}
            </Button>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
