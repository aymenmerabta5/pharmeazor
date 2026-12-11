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
import { sourceDocumentPresentation, type SourceDocumentState } from "../document-viewer";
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

/**
 * The explicit fallback notice: the original bytes were unavailable, so the
 * clean Markdown is shown instead. It is never silent and never dressed as the
 * original file.
 */
function ExtractedBanner(): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  return (
    <p
      role="status"
      className="shrink-0 border-b border-warning/30 bg-warning/5 px-5 py-2 text-xs leading-5 text-warning"
    >
      {t("sourceViewerExtracted")}
    </p>
  );
}

/** What the sheet shows below its header: a PDF, scrolled text, or an explicit state. */
export function AgentDocumentBody({
  open,
  chunkId,
  passage,
  state,
  loading,
  onRetry,
  savedAnnotations,
  onViewerReady,
}: {
  open: boolean;
  chunkId: string | null;
  passage: string | null;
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
  const presentation = sourceDocumentPresentation({
    kind: state.kind,
    servedAs: state.servedAs,
  });
  return (
    <div className="flex h-full flex-col">
      {presentation.showOriginalUnavailable ? <ExtractedBanner /> : null}
      <div className="min-h-0 flex-1">
        {presentation.mode === "pdf" && state.pdf ? (
          <AgentPdfViewer
            source={state.pdf}
            passage={passage}
            savedAnnotations={savedAnnotations}
            onViewerReady={onViewerReady}
          />
        ) : presentation.mode === "text" && state.text !== null ? (
          <DocumentText text={state.text} passage={passage} />
        ) : (
          <DocumentUnsupported />
        )}
      </div>
    </div>
  );
}
