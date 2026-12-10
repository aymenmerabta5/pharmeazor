"use client";
import type * as React from "react";
import { Download, ExternalLink, FileText } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatRetrievalDate } from "@repo/contracts";
import type { SurfaceTranslate } from "@/lib/translations";
import type { AgentEvidenceDocument } from "../evidence";
import { isHttpUrl, sourceDocumentUrl } from "../document-viewer";

export function authorityVariant(
  level: number,
): "default" | "secondary" | "outline" | "destructive" {
  if (level === 1) return "default";
  if (level === 2) return "outline";
  if (level === 3) return "secondary";
  return "outline";
}

/**
 * Document-level controls, carried by the first passage of one source document.
 *
 * Retrieval returns several passages per document, so the viewer and download
 * actions are grouped by the artifact prefix of the chunk id instead of being
 * repeated on every passage.
 */
export interface AgentSourceDocumentActions {
  readonly chunkId: string;
  readonly sourceUrl: string | null;
  readonly onOpen: (chunkId: string) => void;
}

/**
 * One retrieved passage.
 *
 * The text is the chunk's exact content, never a model paraphrase, and the
 * citation state is computed from the finished answer. A passage the answer
 * did not cite stays visible and marked, so the panel shows what was available
 * as well as what was used.
 */
export function AgentSourceRow({
  document,
  index,
  t,
  documentActions,
}: {
  document: AgentEvidenceDocument;
  index: number;
  t: SurfaceTranslate<"agent">;
  documentActions: AgentSourceDocumentActions | null;
}): React.JSX.Element {
  const sourceUrl = documentActions ? documentActions.sourceUrl : document.sourceUrl;
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-secondary text-[0.6875rem] font-semibold text-secondary-foreground">
          {index + 1}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
          {document.sourceName}
        </span>
        <Badge variant={authorityVariant(document.authorityLevel)}>
          {t("sourceAuthority", {
            level: document.authorityLevel,
            label: document.authorityLabel,
          })}
        </Badge>
        <Badge variant={document.cited ? "default" : "outline"}>
          {document.cited ? t("sourceCited") : t("sourceUncited")}
        </Badge>
      </div>
      {document.title || document.sectionHeading ? (
        <p className="mt-1.5 truncate text-xs text-muted-foreground" dir="auto">
          {[document.title, document.sectionHeading].filter(Boolean).join(" · ")}
        </p>
      ) : null}
      <p className="mt-1 text-[0.6875rem] leading-4 text-muted-foreground">
        {t("sourcePublished", { date: formatRetrievalDate(document.publicationDate) })}
        {" · "}
        {t("sourceCollected", { date: formatRetrievalDate(document.collectedAt) })}
      </p>
      <p
        className={
          document.cited
            ? "mt-2 whitespace-pre-line text-xs leading-5 text-foreground/85"
            : "mt-2 whitespace-pre-line text-xs leading-5 text-muted-foreground"
        }
        dir="auto"
      >
        {document.excerpt}
      </p>
      {document.excerptTruncated ? (
        <details className="mt-1">
          <summary className="cursor-pointer text-[0.6875rem] font-medium text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
            {t("sourcePassage")}
          </summary>
          <p className="mt-1 whitespace-pre-line text-xs leading-5 text-foreground/85" dir="auto">
            {document.content}
          </p>
        </details>
      ) : null}
      {documentActions ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1">
          {isHttpUrl(sourceUrl) ? (
            <a
              href={sourceUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 text-[0.6875rem] font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              {t("openSource")}
              <ExternalLink className="size-3" aria-hidden />
            </a>
          ) : null}
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => documentActions.onOpen(documentActions.chunkId)}
            className="inline-flex items-center gap-1 text-[0.6875rem] font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <FileText className="size-3" aria-hidden />
            {t("sourceViewDocument")}
          </button>
          <a
            href={sourceDocumentUrl(documentActions.chunkId, true)}
            className="inline-flex items-center gap-1 text-[0.6875rem] font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <Download className="size-3" aria-hidden />
            {t("sourceDownload")}
          </a>
        </div>
      ) : isHttpUrl(sourceUrl) ? (
        <a
          href={sourceUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="mt-1.5 inline-flex items-center gap-1 text-[0.6875rem] font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {t("openSource")}
          <ExternalLink className="size-3" aria-hidden />
        </a>
      ) : null}
    </li>
  );
}
