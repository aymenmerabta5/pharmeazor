"use client";
import * as React from "react";
import { ExternalLink, ShieldAlert } from "lucide-react";
import { useSurfaceTranslations } from "@/lib/translations";
import type { AgentEvidenceConflict, AgentEvidenceDocument } from "../evidence";
import type { AgentSource } from "../model";
import { isHttpUrl, sourceDocumentActions } from "../document-viewer";
import { useAgentDocumentActions } from "../agent-document-viewer";
import { AgentSourceConflicts } from "./agent-source-conflicts";
import { AgentSourceRow } from "./agent-source-row";

/**
 * The passages an answer was built from.
 *
 * Every row is a retrieved chunk, not a link the model typed: the exact text,
 * the source, its authority level, the publication date the regulator stated,
 * the collection date, and whether the finished answer actually cited it. A
 * measured overlap between sources is shown above the list with the rule that
 * resolved it, so a reader can see why one source led.
 *
 * Document actions (view the original, download it) are grouped by the artifact
 * prefix of the chunk id and carried by the first passage of each document, so
 * several passages of one document never repeat them.
 */
export function AgentSources({
  documents,
  conflicts,
  sources,
  graphBuildId,
  thesaurusEdition,
}: {
  documents: readonly AgentEvidenceDocument[];
  conflicts: readonly AgentEvidenceConflict[];
  sources: readonly AgentSource[];
  graphBuildId: string | null;
  thesaurusEdition: string | null;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  const documentViewer = useAgentDocumentActions();
  const actionGroups = React.useMemo(() => sourceDocumentActions(documents), [documents]);
  const citedCount = documents.filter((document) => document.cited).length;
  const documentUrls = new Set(
    documents.flatMap((document) => (document.sourceUrl ? [document.sourceUrl] : [])),
  );
  const extraLinks = sources.filter(
    (source) => isHttpUrl(source.url) && !documentUrls.has(source.url),
  );

  if (documents.length === 0 && extraLinks.length === 0) {
    return (
      <div className="mt-6 flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning/5 px-3.5 py-3 text-xs leading-5 text-muted-foreground">
        <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
        <p>{t("noSources")}</p>
      </div>
    );
  }

  return (
    <section className="mt-8" aria-label={t("sources")}>
      {conflicts.length > 0 ? <AgentSourceConflicts conflicts={conflicts} t={t} /> : null}
      <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {t("sources")} · {documents.length}
      </p>
      {documents.length > 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {t("evidenceCitedCount", { cited: citedCount, total: documents.length })}
        </p>
      ) : null}
      {graphBuildId || thesaurusEdition ? (
        <p className="mt-1 flex flex-wrap gap-x-3 text-[0.6875rem] leading-5 text-muted-foreground">
          {graphBuildId ? (
            <span title={graphBuildId}>
              {t("sourceGraphBuild", { id: `${graphBuildId.slice(0, 12)}…` })}
            </span>
          ) : null}
          {thesaurusEdition ? (
            <span>{t("sourceThesaurus", { edition: thesaurusEdition })}</span>
          ) : null}
        </p>
      ) : null}
      <ul className="mt-2 divide-y divide-border/70 border-y border-border/70">
        {documents.map((document, index) => {
          const group = actionGroups.get(document.chunkId);
          return (
            <AgentSourceRow
              key={document.chunkId}
              document={document}
              index={index}
              t={t}
              documentActions={
                group
                  ? {
                      chunkId: group.chunkId,
                      sourceUrl: group.sourceUrl,
                      onOpen: documentViewer.openDocument,
                    }
                  : null
              }
            />
          );
        })}
      </ul>
      {extraLinks.length > 0 ? (
        <ul className="mt-3 divide-y divide-border/70 border-y border-border/70">
          {extraLinks.map((source) => (
            <li key={source.key}>
              <a
                href={source.url}
                target="_blank"
                rel="noreferrer noopener"
                aria-label={t("openSource") + ": " + source.label}
                className="group flex items-center gap-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-foreground">
                    {source.label}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {source.host}
                  </span>
                </span>
                <ExternalLink
                  className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-primary"
                  aria-hidden
                />
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
