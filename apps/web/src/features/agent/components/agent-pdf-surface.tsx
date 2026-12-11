"use client";
import * as React from "react";
import { PDFViewer, type Viewer } from "@embedpdf/viewer-react";
import { useTheme } from "next-themes";
import { useSurfaceLocale } from "@/lib/translations";
import { viewerCopy } from "../viewer-copy";

function viewerTheme(resolvedTheme: string | undefined): "light" | "dark" | "system" {
  if (resolvedTheme === "light" || resolvedTheme === "dark") return resolvedTheme;
  return "system";
}

/**
 * The PDF canvas and the deep-link miss notice.
 *
 * Presentation only: the viewer config (`src` as bytes, so the authenticated
 * request is made once by the sheet), the framework extras, the locale and the
 * theme live here. Notes, highlights, markup, ink and comments are explicitly
 * on; they are persisted only through the sheet's save action, never
 * automatically. A passage that could not be found is shown, never silent.
 */
export function AgentPdfSurface({
  source,
  passageMissed,
  onReady,
}: {
  source: Blob;
  passageMissed: boolean;
  onReady: (viewer: Viewer) => void;
}): React.JSX.Element {
  const locale = useSurfaceLocale();
  const copy = viewerCopy(locale);
  const { resolvedTheme } = useTheme();

  return (
    <div className="relative h-full">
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
        onReady={onReady}
      />
      {passageMissed ? (
        <p
          role="status"
          className="absolute inset-x-4 bottom-4 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-xs leading-5 text-warning"
        >
          {copy.passageNotFound}
        </p>
      ) : null}
    </div>
  );
}
