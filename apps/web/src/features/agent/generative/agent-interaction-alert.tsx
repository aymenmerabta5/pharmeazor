"use client";
import type * as React from "react";
import { TriangleAlert } from "lucide-react";
import type { AgentEvidenceInteractionRow } from "@repo/contracts";
import { Badge } from "@/components/ui/badge";
import { useSurfaceTranslations } from "@/lib/translations";

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

export interface AgentInteractionAlertProps {
  a: string;
  b: string | null;
  interactions: readonly AgentEvidenceInteractionRow[];
  total: number;
  truncated: boolean;
  disclaimer: string;
  absenceNotice: string;
}

/**
 * The ANSM Thesaurus rows behind an interaction answer.
 *
 * The level, its rank and the risk text are the tool's values, not a
 * paraphrase. The absence notice stays attached even when rows exist, because
 * a listed interaction does not clear the pair either.
 */
export function AgentInteractionAlert({
  props,
}: {
  props: AgentInteractionAlertProps;
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  const pair = props.b
    ? t("interactionPair", { a: props.a, b: props.b })
    : t("interactionSingle", { a: props.a });

  return (
    <section
      className="rounded-xl border border-warning/40 bg-warning/5 p-4"
      aria-label={t("interactionTitle")}
    >
      <div className="flex items-center gap-2 text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-warning">
        <TriangleAlert className="size-4" aria-hidden />
        {t("interactionTitle")}
      </div>
      <p className="mt-1 text-sm font-medium text-foreground">{pair}</p>
      <ul className="mt-3 space-y-3">
        {props.interactions.map((row) => (
          <li
            key={row.pairKey}
            className="border-t border-warning/20 pt-3 first:border-t-0 first:pt-0"
          >
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={row.severityRank <= 2 ? "destructive" : "outline"}>
                {t("interactionLevel", { rank: row.severityRank, label: row.severity })}
              </Badge>
              {row.severityLabels.length > 1 ? (
                <span className="text-xs text-muted-foreground">
                  {row.severityLabels.slice(1).join(" · ")}
                </span>
              ) : null}
            </div>
            {row.riskText ? (
              <p className="mt-1.5 text-sm leading-6 text-foreground/90" dir="auto">
                {row.riskText}
              </p>
            ) : null}
            <p className="mt-1 text-[0.6875rem] text-muted-foreground">
              {isHttpUrl(row.sourceUrl) ? (
                <a
                  href={row.sourceUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="underline-offset-2 hover:underline"
                >
                  {t("interactionSource", { id: row.sourceId })}
                </a>
              ) : (
                t("interactionSource", { id: row.sourceId })
              )}
              {" · "}
              {t("interactionEdition", { edition: row.edition })}
              {row.sourcePages.length > 0 ? ` · p. ${row.sourcePages.join(", ")}` : null}
            </p>
          </li>
        ))}
      </ul>
      {props.truncated ? (
        <p className="mt-2 text-xs text-muted-foreground">
          {t("interactionCount", { total: props.total })}
        </p>
      ) : null}
      {props.absenceNotice ? (
        <p className="mt-2 text-xs leading-5 text-muted-foreground" dir="auto">
          {props.absenceNotice}
        </p>
      ) : null}
      <p className="mt-1 text-xs leading-5 text-muted-foreground" dir="auto">
        {props.disclaimer}
      </p>
    </section>
  );
}
