"use client";
import type * as React from "react";
import { ShieldAlert } from "lucide-react";
import { useSurfaceTranslations } from "@/lib/translations";

/**
 * The Thesaurus listed no interaction for this pair.
 *
 * This block exists so "not listed" is never rendered as a clearance: the
 * server-rendered absence notice is mandatory, and the component has no success
 * tone to fall back on.
 */
export function AgentInteractionAbsence({
  props,
}: {
  props: { a: string; b: string | null; absenceNotice: string; disclaimer: string };
}): React.JSX.Element {
  const t = useSurfaceTranslations("agent");
  const pair = props.b
    ? t("interactionPair", { a: props.a, b: props.b })
    : t("interactionSingle", { a: props.a });

  return (
    <section className="rounded-xl border border-border bg-muted/40 p-4">
      <div className="flex items-center gap-2 text-[0.6875rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        <ShieldAlert className="size-4" aria-hidden />
        {t("interactionAbsenceTitle")}
      </div>
      <p className="mt-1 text-sm font-medium text-foreground">{pair}</p>
      <p className="mt-2 text-xs leading-5 text-muted-foreground" dir="auto">
        {props.absenceNotice}
      </p>
      <p className="mt-1 text-xs leading-5 text-muted-foreground" dir="auto">
        {props.disclaimer}
      </p>
    </section>
  );
}
