"use client";
import type * as React from "react";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { useSurfaceTranslations } from "@/lib/translations";

export function ManualReviewQueue({
  empty,
  filtered = false,
  children,
}: {
  empty: boolean;
  /** The queue has items, but none match the account filter. */
  filtered?: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  const t = useSurfaceTranslations("billing");
  const common = useSurfaceTranslations("common");
  if (empty)
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{filtered ? common("noResults") : t("manualQueueEmpty")}</EmptyTitle>
          {filtered ? null : <EmptyDescription>{t("manualQueueEmptyHelp")}</EmptyDescription>}
        </EmptyHeader>
      </Empty>
    );
  return <ul className="divide-y">{children}</ul>;
}
