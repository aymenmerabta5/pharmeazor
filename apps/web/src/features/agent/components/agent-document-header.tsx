"use client";
import * as React from "react";
import { Download, ExternalLink } from "lucide-react";
import { formatRetrievalDate } from "@repo/contracts";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useSurfaceTranslations } from "@/lib/translations";
import type { AgentSourceDocument } from "../document-viewer";
import { isHttpUrl, sourceDocumentUrl } from "../document-viewer";
import { authorityVariant } from "./agent-source-row";

/**
 * The sheet's header: the validated evidence metadata and the document
 * actions. The external link is opened only when it is a real web URL, and the
 * download is the same authenticated route with `download=1`.
 */
export function AgentDocumentHeader({
  chunkId,
  document,
}: {
  chunkId: string | null;
  document: AgentSourceDocument | null;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  const title = document?.title.trim() || document?.sourceName.trim() || t("sourceViewerTitle");
  const sourceName = document?.sourceName.trim() || t("sourceViewerUnknownSource");
  const downloadUrl = chunkId ? sourceDocumentUrl(chunkId, true) : null;

  return (
    <SheetHeader className="shrink-0 gap-3 border-b border-border/70 p-5 pe-12">
      <SheetTitle className="text-base leading-snug" dir="auto">
        {title}
      </SheetTitle>
      <SheetDescription className="truncate">{sourceName}</SheetDescription>
      <div className="flex flex-wrap items-center gap-2">
        {document ? (
          <Badge variant={authorityVariant(document.authorityLevel)}>
            {t("sourceAuthority", {
              level: document.authorityLevel,
              label: document.authorityLabel,
            })}
          </Badge>
        ) : null}
        {document?.publicationDate ? (
          <span className="text-xs text-muted-foreground">
            {t("sourcePublished", { date: formatRetrievalDate(document.publicationDate) })}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {isHttpUrl(document?.sourceUrl) ? (
          <a
            href={document.sourceUrl}
            target="_blank"
            rel="noreferrer noopener"
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            {t("openSource")}
            <ExternalLink aria-hidden />
          </a>
        ) : null}
        {downloadUrl ? (
          <a href={downloadUrl} className={buttonVariants({ variant: "outline", size: "sm" })}>
            {t("sourceDownload")}
            <Download aria-hidden />
          </a>
        ) : null}
      </div>
    </SheetHeader>
  );
}
