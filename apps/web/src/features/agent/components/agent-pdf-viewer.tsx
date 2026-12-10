"use client";
import * as React from "react";
import { PDFViewer, type Viewer } from "@embedpdf/viewer-react";
import { useTheme } from "next-themes";
import { useSurfaceLocale } from "@/lib/translations";
import { decodeAnnotationBundle, type SavedAnnotationBundle } from "../annotation-persistence";

function viewerTheme(resolvedTheme: string | undefined): "light" | "dark" | "system" {
  if (resolvedTheme === "light" || resolvedTheme === "dark") return resolvedTheme;
  return "system";
}

function annotationOf(
  viewer: Viewer,
): { import?: (bundle: unknown) => Promise<unknown> } | undefined {
  return (viewer as unknown as { get?: (name: string) => unknown }).get?.("annotation") as
    | { import?: (bundle: unknown) => Promise<unknown> }
    | undefined;
}

/**
 * The PDF surface of the document sheet.
 *
 * `PDFViewer` is the real `@embedpdf/viewer-react@3.5.0` component: it takes the
 * viewer config (`src` as bytes here, so the authenticated request is made once
 * by the sheet) plus the framework extras. Notes, highlights, markup, ink and
 * comments are explicitly on; they are persisted only through the sheet's save
 * action, never automatically. A saved layer for this user and document is
 * re-imported once the viewer is ready (and again if it arrives later), exactly
 * once per saved bundle. This module is loaded with `ssr: false` so the PDF
 * engine and its worker never enter the server render.
 */
export function AgentPdfViewer({
  source,
  savedAnnotations,
  onViewerReady,
}: {
  source: Blob;
  savedAnnotations: SavedAnnotationBundle | null;
  onViewerReady: (viewer: Viewer | null) => void;
}): React.JSX.Element {
  const locale = useSurfaceLocale();
  const { resolvedTheme } = useTheme();
  const viewerRef = React.useRef<Viewer | null>(null);
  const restoredRef = React.useRef<SavedAnnotationBundle | null>(null);

  const restore = React.useCallback((viewer: Viewer, saved: SavedAnnotationBundle) => {
    if (restoredRef.current === saved) return;
    restoredRef.current = saved;
    const decoded = decodeAnnotationBundle(saved);
    if (!decoded) {
      restoredRef.current = null;
      return;
    }
    // A failed restore leaves the viewer empty; the sheet says nothing was
    // loaded rather than pretending the layer is there.
    void annotationOf(viewer)
      ?.import?.(decoded)
      .catch(() => {
        restoredRef.current = null;
      });
  }, []);

  const handleReady = React.useCallback(
    (viewer: Viewer) => {
      viewerRef.current = viewer;
      onViewerReady(viewer);
      if (savedAnnotations) restore(viewer, savedAnnotations);
    },
    [onViewerReady, restore, savedAnnotations],
  );

  React.useEffect(() => {
    if (viewerRef.current && savedAnnotations) restore(viewerRef.current, savedAnnotations);
  }, [restore, savedAnnotations]);

  React.useEffect(
    () => () => {
      viewerRef.current = null;
      onViewerReady(null);
    },
    [onViewerReady],
  );

  return (
    <PDFViewer
      src={source}
      className="h-full"
      style={{ height: "100%" }}
      locale={locale}
      theme={viewerTheme(resolvedTheme)}
      features={{
        annotations: true,
        shapes: true,
        comments: true,
      }}
      onReady={handleReady}
    />
  );
}
