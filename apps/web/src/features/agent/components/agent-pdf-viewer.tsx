"use client";
import * as React from "react";
import { PDFViewer } from "@embedpdf/viewer-react";
import { useTheme } from "next-themes";
import { useSurfaceLocale } from "@/lib/translations";

function viewerTheme(resolvedTheme: string | undefined): "light" | "dark" | "system" {
  if (resolvedTheme === "light" || resolvedTheme === "dark") return resolvedTheme;
  return "system";
}

/**
 * The PDF surface of the document sheet.
 *
 * `PDFViewer` is the real `@embedpdf/viewer-react@3.5.0` component: it takes the
 * viewer config (`src` as bytes here, so the authenticated request is made once
 * by the sheet) plus the framework extras (`className`, `style`). Annotations,
 * shapes and comments are explicitly on; they live in this session only (see
 * `annotation-persistence.ts`). This module is loaded with `ssr: false` so the
 * PDF engine and its worker never enter the server render.
 */
export function AgentPdfViewer({ source }: { source: Blob }): React.JSX.Element {
  const locale = useSurfaceLocale();
  const { resolvedTheme } = useTheme();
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
    />
  );
}
