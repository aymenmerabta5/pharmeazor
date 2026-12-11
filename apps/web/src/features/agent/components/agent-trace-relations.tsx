"use client";
import * as React from "react";
import type { AgentEvidenceRelation } from "@repo/contracts";
import { useSurfaceTranslations } from "@/lib/translations";

const KIND_ORDER: Readonly<Record<AgentEvidenceRelation["kind"], number>> = {
  graph_edge: 0,
  interaction: 1,
  source_overlap: 2,
};

/**
 * The directed relations behind an answer: validated graph edges first, then
 * deterministic interaction rows, then measured source overlaps.
 *
 * Every row names both endpoints and the relation type, so the trace states
 * what connects what instead of only counting overlaps. Nothing here is
 * interpreted: the labels and types are the ones the evidence tools returned.
 */
export function AgentTraceRelations({
  relations,
}: {
  relations: readonly AgentEvidenceRelation[];
}): React.JSX.Element | null {
  const t = useSurfaceTranslations("agent");
  if (relations.length === 0) return null;
  const ordered = [...relations].sort(
    (left, right) => KIND_ORDER[left.kind] - KIND_ORDER[right.kind],
  );
  const label =
    ordered.length === 1 ? t("traceRelationOne") : t("traceRelations", { count: ordered.length });

  return (
    <section className="mt-3 border-t border-border/60 pt-3" aria-label={label}>
      <p className="text-[0.6875rem] font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <ul className="mt-2 space-y-1.5">
        {ordered.map((relation) => (
          <li
            key={relation.key}
            className="rounded-md border border-border/60 bg-card/50 px-2.5 py-2"
          >
            <p
              className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-xs leading-5"
              title={relation.direction ?? undefined}
            >
              <span className="font-medium text-foreground/85">{relation.fromLabel}</span>
              <span aria-hidden className="text-muted-foreground">
                {relation.direction === "reverse" ? "↩" : "→"}
              </span>
              <span className="break-all font-mono text-[0.6875rem] text-primary">
                {relation.type}
              </span>
              <span aria-hidden className="text-muted-foreground">
                →
              </span>
              <span className="font-medium text-foreground/85">{relation.toLabel}</span>
            </p>
            {relation.detail ? (
              <p
                dir="auto"
                className="mt-0.5 break-words text-[0.6875rem] leading-4 text-muted-foreground"
              >
                {relation.detail}
              </p>
            ) : null}
            {relation.sourceName ? (
              <p className="mt-0.5 break-words text-[0.6875rem] leading-4 text-muted-foreground">
                {relation.sourceName}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
