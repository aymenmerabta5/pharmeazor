"use client";
import * as React from "react";
import { ExternalLink, FileText } from "lucide-react";
import { formatRetrievalDate } from "@repo/contracts";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import type { AgentSourceDocument, SourceDocumentState } from "../document-viewer";
import { isHttpUrl, sourceDocumentPresentation } from "../document-viewer";
import { viewerCopy } from "../viewer-copy";
import { AgentDocumentDownload } from "./agent-document-download";
import { authorityVariant } from "./agent-source-row";

/**
 * The sheet's header: the validated evidence metadata, the served file and its
 * document actions.
 *
 * The external link is opened only when it is a real web URL. The downloads
 * name what they serve: the original file is the primary action, and the clean
 * Markdown is offered separately (never disguised as the original). When the
 * original was unavailable, the only download is the Markdown that is shown.
 */
export function AgentDocumentHeader({
  chunkId,
  document,
  state,
}: {
  chunkId: string | null;
  document: AgentSourceDocument | null;
  state: SourceDocumentState | null;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  const copy = viewerCopy(useSurfaceLocale());
  const title = document?.title.trim() || document?.sourceName.trim() || t("sourceViewerTitle");
  const sourceName = document?.sourceName.trim() || t("sourceViewerUnknownSource");
  const ready = state?.status === "ready" ? state : null;
  const fileName = ready?.fileName ?? null;
  const presentation = ready
    ? sourceDocumentPresentation({ kind: ready.kind, servedAs: ready.servedAs })
    : null;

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
        {document?.collectedAt ? (
          <span className="text-xs text-muted-foreground">
            {t("sourceCollected", { date: formatRetrievalDate(document.collectedAt) })}
          </span>
        ) : null}
      </div>
      {fileName ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <FileText className="size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 truncate" dir="auto">
            {fileName}
          </span>
          {ready ? (
            <Badge
              variant="outline"
              className={
                ready.servedAs === "extracted"
                  ? "border-warning/40 text-warning"
                  : ready.servedAs === "unknown"
                    ? "text-muted-foreground"
                    : undefined
              }
            >
              {ready.servedAs === "extracted"
                ? copy.extractedLabel
                : ready.servedAs === "unknown"
                  ? copy.unknownLabel
                  : copy.originalLabel}
            </Badge>
          ) : null}
        </div>
      ) : null}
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
        {chunkId ? (
          <>
            {presentation?.primaryDownload ? (
              <AgentDocumentDownload
                chunkId={chunkId}
                variant={presentation.primaryDownload}
                fileName={fileName}
                primary
              />
            ) : null}
            {presentation?.secondaryDownload ? (
              <AgentDocumentDownload
                chunkId={chunkId}
                variant={presentation.secondaryDownload}
                fileName={fileName}
                primary={false}
              />
            ) : null}
            {!presentation?.primaryDownload && !presentation?.secondaryDownload ? (
              <AgentDocumentDownload chunkId={chunkId} variant={null} fileName={fileName} primary />
            ) : null}
          </>
        ) : null}
      </div>
    </SheetHeader>
  );
}
