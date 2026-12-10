"use client";
import * as React from "react";
import dynamic from "next/dynamic";
import { FileWarning, RotateCw } from "lucide-react";
import type { Viewer } from "@embedpdf/viewer-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useSurfaceTranslations } from "@/lib/translations";
import type { SavedAnnotationBundle } from "../annotation-persistence";
import type { SourceDocumentState } from "../document-viewer";
import { DocumentText } from "./agent-document-text";

/**
 * EmbedPDF is a browser-only PDF engine with a worker and WebAssembly, so the
 * viewer module is loaded on demand and never during the server render.
 */
const AgentPdfViewer = dynamic(
  () => import("./agent-pdf-viewer").then((module) => module.AgentPdfViewer),
  { ssr: false, loading: () => <DocumentLoading /> },
);

function DocumentLoading(): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  return (
    <div className="flex h-full flex-col gap-3 p-5" role="status" aria-live="polite">
      <Skeleton className="h-5 w-2/3" />
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="min-h-40 flex-1" />
      <span className="sr-only">{t("sourceViewerLoading")}</span>
    </div>
  );
}

function DocumentError({
  httpStatus,
  onRetry,
}: {
  httpStatus: number | null;
  onRetry: () => void;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  return (
    <div className="p-5">
      <Alert variant="destructive">
        <FileWarning aria-hidden />
        <AlertTitle>{t("sourceViewerErrorTitle")}</AlertTitle>
        <AlertDescription>
          <p>
            {httpStatus === null
              ? t("sourceViewerError")
              : t("sourceViewerErrorStatus", { status: httpStatus })}
          </p>
          <Button type="button" variant="outline" size="sm" className="mt-3" onClick={onRetry}>
            <RotateCw aria-hidden />
            {t("sourceViewerRetry")}
          </Button>
        </AlertDescription>
      </Alert>
    </div>
  );
}

function DocumentUnsupported(): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  return (
    <div className="p-5">
      <Alert>
        <FileWarning aria-hidden />
        <AlertTitle>{t("sourceViewerUnsupportedTitle")}</AlertTitle>
        <AlertDescription>{t("sourceViewerUnsupported")}</AlertDescription>
      </Alert>
    </div>
  );
}

/** What the sheet shows below its header: a PDF, scrolled text, or an explicit state. */
export function AgentDocumentBody({
  open,
  chunkId,
  state,
  loading,
  onRetry,
  savedAnnotations,
  onViewerReady,
}: {
  open: boolean;
  chunkId: string | null;
  state: SourceDocumentState | null;
  loading: boolean;
  onRetry: () => void;
  savedAnnotations: SavedAnnotationBundle | null;
  onViewerReady: (viewer: Viewer | null) => void;
}): React.JSX.Element | null {
  if (!open || !chunkId) return null;
  if (loading) return <DocumentLoading />;
  if (state?.status === "error")
    return <DocumentError httpStatus={state.httpStatus} onRetry={onRetry} />;
  if (state?.status !== "ready") return null;
  if (state.kind === "pdf" && state.pdf)
    return (
      <AgentPdfViewer
        source={state.pdf}
        savedAnnotations={savedAnnotations}
        onViewerReady={onViewerReady}
      />
    );
  if (state.kind === "text" && state.text !== null) {
    return <DocumentText text={state.text} extracted={state.extracted} />;
  }
  return <DocumentUnsupported />;
}
