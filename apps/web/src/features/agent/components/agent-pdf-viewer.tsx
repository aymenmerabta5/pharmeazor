"use client";
import * as React from "react";
import type { Viewer } from "@embedpdf/viewer-react";
import { decodeAnnotationBundle, type SavedAnnotationBundle } from "../annotation-persistence";
import { passageRevealQuotes } from "../passage-reveal";
import { AgentPdfSurface } from "./agent-pdf-surface";
import { annotationOf, revealPassage } from "./pdf-viewer-bindings";

/**
 * The PDF surface of the document sheet.
 *
 * Owns the viewer lifecycle: the ready viewer, re-importing a saved annotation
 * layer exactly once per saved bundle, and the deep-link passage reveal. The
 * canvas itself is `AgentPdfSurface`; the vendor adapters are in
 * `pdf-viewer-bindings.ts`. This module is loaded with `ssr: false` so the PDF
 * engine and its worker never enter the server render.
 */
export function AgentPdfViewer({
  source,
  passage,
  savedAnnotations,
  onViewerReady,
}: {
  source: Blob;
  passage: string | null;
  savedAnnotations: SavedAnnotationBundle | null;
  onViewerReady: (viewer: Viewer | null) => void;
}): React.JSX.Element {
  const viewerRef = React.useRef<Viewer | null>(null);
  const restoredRef = React.useRef<SavedAnnotationBundle | null>(null);
  const [readyViewer, setReadyViewer] = React.useState<Viewer | null>(null);
  const [passageMissed, setPassageMissed] = React.useState(false);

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
      setReadyViewer(viewer);
      onViewerReady(viewer);
      if (savedAnnotations) restore(viewer, savedAnnotations);
    },
    [onViewerReady, restore, savedAnnotations],
  );

  React.useEffect(() => {
    if (viewerRef.current && savedAnnotations) restore(viewerRef.current, savedAnnotations);
  }, [restore, savedAnnotations]);

  // Deep link: once the viewer is ready, find the clicked passage and reveal
  // it. Keyed by the passage so reopening another one moves again, and a
  // re-render never repeats a scan. A miss is shown, never silent.
  const revealedRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!readyViewer || !passage) {
      setPassageMissed(false);
      return;
    }
    const quote = passageRevealQuotes(passage)[0];
    if (!quote || revealedRef.current === quote) return;
    revealedRef.current = quote;
    let cancelled = false;
    void revealPassage(readyViewer, passage)
      .then((revealed) => {
        if (!cancelled) setPassageMissed(!revealed);
      })
      .catch(() => {
        if (!cancelled) setPassageMissed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [passage, readyViewer]);

  React.useEffect(
    () => () => {
      viewerRef.current = null;
      setReadyViewer(null);
      onViewerReady(null);
    },
    [onViewerReady],
  );

  return <AgentPdfSurface source={source} passageMissed={passageMissed} onReady={handleReady} />;
}
