"use client";
import type * as React from "react";
import { TriangleAlert } from "lucide-react";
import type { RetrievalWireOverlap } from "@repo/contracts";
import { useSurfaceTranslations } from "@/lib/translations";
import { CONFLICT_TYPE_KEYS } from "./agent-source-conflicts";

/**
 * Where two sources disagree.
 *
 * The retrieval service reports an overlap when two returned passages cover the
 * same medicine and section at different authority levels. The reader sees both
 * sources, which one the authority policy retains, and the values that differ -
 * never only the winner. This is a display of the service's decision, not a new
 * decision: the preferred chunk comes from `preferredChunkId`. On a same-level
 * tie that id is null and no source is retained: the tied sources are labelled
 * as tied and no winner is invented here.
 */
export function AgentConflicts({
  overlaps,
}: {
  overlaps: readonly RetrievalWireOverlap[];
}): React.JSX.Element | null {
  const t = useSurfaceTranslations("agent");
  if (overlaps.length === 0) return null;
  return (
    <section className="mt-6 space-y-3" aria-label={t("sourceConflictTitle")}>
      {overlaps.map((overlap) => (
        <div
          key={`${overlap.preferredChunkId ?? overlap.tiedChunkIds.join("|")}:${[...overlap.sectionCodes].sort().join(",")}`}
          className="rounded-lg border border-warning/30 bg-warning/5 px-3.5 py-3"
        >
          <p className="flex items-center gap-2 text-xs font-semibold text-warning">
            <TriangleAlert className="size-4 shrink-0" aria-hidden />
            {t("sourceConflictTitle")}
          </p>
          <p className="mt-1 text-xs font-medium text-foreground">
            {t(CONFLICT_TYPE_KEYS[overlap.conflictType])}
          </p>
          <ul className="mt-2 space-y-1">
            {overlap.entries.map((entry) => (
              <li key={entry.chunkId} className="flex flex-wrap items-baseline gap-x-2 text-xs">
                <span className="font-medium text-foreground">{entry.sourceName}</span>
                <span className="text-muted-foreground">
                  {t("sourceConflictAuthority", { level: entry.authorityLevel })}
                </span>
                <span className="text-muted-foreground">
                  {overlap.preferredChunkId === null
                    ? overlap.tiedChunkIds.includes(entry.chunkId)
                      ? t("sourceConflictTied")
                      : t("sourceConflictFlagged")
                    : entry.chunkId === overlap.preferredChunkId
                      ? t("sourceConflictRetained")
                      : t("sourceConflictFlagged")}
                </span>
              </li>
            ))}
          </ul>
          {overlap.numericDivergence.length > 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">
              {t("sourceConflictValues")}: {overlap.numericDivergence.join(", ")}
            </p>
          ) : null}
        </div>
      ))}
    </section>
  );
}
