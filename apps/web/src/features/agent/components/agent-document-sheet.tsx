"use client";
import * as React from "react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { useSurfaceTranslations } from "@/lib/translations";
import type { AgentSourceDocument, SourceDocumentState } from "../document-viewer";
import { AgentDocumentBody } from "./agent-document-body";
import { AgentDocumentHeader } from "./agent-document-header";

/**
 * The side sheet that shows one source document.
 *
 * It is a pure view: the open chunk, the read result and the retry come from
 * the composition boundary, which owns the workflow. A PDF goes to EmbedPDF,
 * text is scrolled as text, and any other type is an explicit download state.
 * Annotations the viewer allows stay in this session: no save is attempted or
 * claimed.
 */
export function AgentDocumentSheet({
  open,
  chunkId,
  document,
  state,
  loading,
  onRetry,
  onClose,
}: {
  open: boolean;
  chunkId: string | null;
  document: AgentSourceDocument | null;
  state: SourceDocumentState | null;
  loading: boolean;
  onRetry: () => void;
  onClose: () => void;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  return (
    <Sheet
      open={open}
      onOpenChange={(next: boolean) => {
        if (!next) onClose();
      }}
    >
      <SheetContent side="end" className="flex w-full flex-col gap-0 p-0 sm:max-w-3xl">
        <AgentDocumentHeader chunkId={chunkId} document={document} />
        <div className="min-h-0 flex-1">
          <AgentDocumentBody
            open={open}
            chunkId={chunkId}
            state={state}
            loading={loading}
            onRetry={onRetry}
          />
        </div>
        {state?.status === "ready" && state.kind === "pdf" ? (
          <p className="shrink-0 border-t border-border/70 px-5 py-2 text-[0.6875rem] leading-4 text-muted-foreground">
            {t("sourceViewerAnnotationsNote")}
          </p>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
