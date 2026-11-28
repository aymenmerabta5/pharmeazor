"use client";

import type * as React from "react";
import type { AdminOverview, AdminOverviewDays } from "@repo/contracts";
import { useSurfaceTranslations } from "@/lib/translations";
import { useAdminOverview } from "./use-admin-overview";
import { OverviewSection } from "./components/overview/overview-section";

/** Feature container: composes the overview workflow into the section. */
export function AdminOverviewSection({
  initialOverview,
}: {
  initialOverview: AdminOverview | null;
}): React.JSX.Element {
  const t = useSurfaceTranslations("dashboard");
  const workflow = useAdminOverview(initialOverview);
  const rangeLabels: Record<AdminOverviewDays, string> = {
    7: t("overview.range7"),
    30: t("overview.range30"),
    90: t("overview.range90"),
  };
  return <OverviewSection {...workflow} rangeLabels={rangeLabels} />;
}
