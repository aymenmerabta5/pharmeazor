"use client";
import * as React from "react";
import { ChevronDown } from "lucide-react";
import { useSurfaceTranslations } from "@/lib/translations";
import { cn } from "@/lib/utils";
import type { AgentEvidenceDocument } from "../evidence";
import { sourceDocumentActions } from "../document-viewer";
import { useAgentDocumentActions } from "../agent-document-viewer";
import { AgentSourceRow } from "./agent-source-row";

/**
 * The retrieved passages of one answer, behind a disclosure.
 *
 * The evidence panel is an audit view, not the answer: a turn with several
 * searches can carry dozens of passages and push the conversation away. The
 * parent keeps the summary and the conflicts visible; this component owns the
 * passage rows and their open/closed state.
 */
export function AgentSourcePassages({
  documents,
}: {
  documents: readonly AgentEvidenceDocument[];
}): React.JSX.Element | null {
  const t = useSurfaceTranslations("agent");
  const documentViewer = useAgentDocumentActions();
  const actionGroups = React.useMemo(() => sourceDocumentActions(documents), [documents]);
  const [expanded, setExpanded] = React.useState(false);
  const listId = React.useId();

  if (documents.length === 0) return null;

  return (
    <>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        onClick={() => setExpanded((open) => !open)}
        className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-border/70 px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <ChevronDown
          className={cn("size-3.5 transition-transform", expanded && "rotate-180")}
          aria-hidden
        />
        {expanded ? t("sourceHide") : t("sourceShow", { count: documents.length })}
      </button>
      {expanded ? (
        <ul id={listId} className="mt-2 divide-y divide-border/70 border-y border-border/70">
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
      ) : null}
    </>
  );
}
