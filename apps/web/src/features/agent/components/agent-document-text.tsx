"use client";
import * as React from "react";
import { useSurfaceTranslations } from "@/lib/translations";

/** A text/markdown source document, scrolled as text, never interpreted as layout. */
export function DocumentText({
  text,
  extracted,
}: {
  text: string;
  extracted: boolean;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  return (
    <div className="flex h-full flex-col">
      {extracted ? (
        <p
          className="shrink-0 border-b border-warning/30 bg-warning/5 px-5 py-2 text-xs leading-5 text-warning"
          role="status"
        >
          {t("sourceViewerExtracted")}
        </p>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        <pre
          className="whitespace-pre-wrap font-sans text-sm leading-6 text-foreground/90 [overflow-wrap:anywhere]"
          dir="auto"
        >
          {text}
        </pre>
      </div>
    </div>
  );
}
