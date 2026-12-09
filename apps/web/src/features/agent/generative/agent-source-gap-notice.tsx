"use client";
import type * as React from "react";
import { ShieldAlert } from "lucide-react";
import { useSurfaceTranslations } from "@/lib/translations";

/**
 * The block that says the answer has no retrieved source behind it.
 *
 * It distinguishes "the corpus was searched and returned nothing" from "no
 * search happened", and it lists cited ids the search never returned instead of
 * dropping them from view.
 */
export function AgentSourceGapNotice({
  props,
}: {
  props: { unknownCitations: readonly string[]; searched: boolean };
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  return (
    <div className="flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning/5 px-3.5 py-3 text-xs leading-5 text-muted-foreground">
      <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      <div className="min-w-0">
        <p className="font-medium text-foreground">{t("sourceGapTitle")}</p>
        {props.unknownCitations.length > 0 ? (
          <p className="mt-1" dir="auto">
            {t("sourceGapUnknown", { values: props.unknownCitations.join(", ") })}
          </p>
        ) : (
          <p className="mt-1">{props.searched ? t("sourceGapSearched") : t("sourceGapNone")}</p>
        )}
      </div>
    </div>
  );
}
