"use client";
import * as React from "react";
import { Download } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { useSurfaceLocale } from "@/lib/translations";
import { sourceDocumentUrl, type SourceServedAs } from "../document-viewer";
import { viewerCopy } from "../viewer-copy";

/**
 * One download action of the document sheet, labelled by what it really
 * serves: the collected original, the clean Markdown, or - when the response
 * does not say which - the generic route download, never a form it cannot
 * prove. The visible label is short; the accessible name carries the file name
 * when one is known.
 */
export function AgentDocumentDownload({
  chunkId,
  variant,
  fileName,
  primary,
}: {
  chunkId: string;
  variant: SourceServedAs | null;
  fileName: string | null;
  primary: boolean;
}): React.JSX.Element {
  const copy = viewerCopy(useSurfaceLocale());
  const label =
    variant === "original"
      ? copy.downloadOriginal
      : variant === "extracted"
        ? copy.downloadExtracted
        : copy.downloadGeneric;
  return (
    <a
      href={sourceDocumentUrl(chunkId, true, variant ?? undefined)}
      aria-label={fileName ? `${label}: ${fileName}` : label}
      className={buttonVariants({ variant: primary ? "default" : "outline", size: "sm" })}
    >
      {label}
      <Download aria-hidden />
    </a>
  );
}
