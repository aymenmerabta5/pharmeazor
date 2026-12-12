"use client";
import type * as React from "react";
import { TriangleAlert } from "lucide-react";
import type { SurfaceTranslate } from "@/lib/translations";
import type { AgentConflictType, AgentEvidenceConflict } from "../evidence";

/** The localized label of each conflict rule, shared by every conflict view. */
export const CONFLICT_TYPE_KEYS: Readonly<
  Record<
    AgentConflictType,
    | "conflictAuthority"
    | "conflictComplementary"
    | "conflictFreshness"
    | "conflictNumeric"
    | "conflictOpinion"
  >
> = {
  authority: "conflictAuthority",
  complementary: "conflictComplementary",
  freshness: "conflictFreshness",
  numeric: "conflictNumeric",
  opinion: "conflictOpinion",
};

/**
 * The measured overlaps between the passages behind one answer.
 *
 * The application classified each overlap before the model saw it, so the
 * banner names the rule that decided it instead of presenting a disagreement
 * the reader has to adjudicate alone.
 */
export function AgentSourceConflicts({
  conflicts,
  t,
}: {
  conflicts: readonly AgentEvidenceConflict[];
  t: SurfaceTranslate<"agent">;
}): React.JSX.Element {
  return (
    <div className="mb-4 rounded-lg border border-warning/30 bg-warning/5 px-3.5 py-3">
      <p className="flex items-center gap-2 text-xs font-semibold text-foreground">
        <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden />
        {t("sourceConflictTitle")}
      </p>
      <ul className="mt-2 space-y-2">
        {conflicts.map((conflict) => (
          <li key={conflict.key} className="text-xs leading-5 text-muted-foreground" dir="auto">
            <span className="font-medium text-foreground">
              {t(CONFLICT_TYPE_KEYS[conflict.conflictType])}
            </span>
            {" · "}
            {conflict.sectionCodes.join(", ")}
            {" · "}
            {conflict.preferredChunkId === null || conflict.preferredSourceName === null
              ? t("sourceConflictTied")
              : t("sourceConflictBody", {
                  source: conflict.preferredSourceName,
                  level: conflict.preferredAuthorityLevel,
                })}
            {conflict.numericDivergence.length > 0 ? (
              <span className="block">({conflict.numericDivergence.join(", ")})</span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
