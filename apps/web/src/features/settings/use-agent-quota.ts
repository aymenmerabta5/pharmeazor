"use client";

import type { AgentQuotaSnapshot, AgentQuotaWindow } from "@repo/contracts";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import { quotaRows, quotaSummary, type QuotaWindowRow } from "./quota-model";

export interface AgentQuotaWorkflow {
  readonly planLabel: string | null;
  readonly unlimited: boolean;
  readonly windows: readonly QuotaWindowRow[];
  readonly failed: boolean;
}

/**
 * The account's own limits, as the settings card renders them.
 *
 * The server snapshot seeds the first render; this hook only shapes it. A null
 * snapshot means the page could not read it, which is different from an account
 * with no plan, so the card gets an explicit failure state.
 */
export function useAgentQuota(snapshot: AgentQuotaSnapshot | null): AgentQuotaWorkflow {
  const t = useSurfaceTranslations("settings");
  const locale = useSurfaceLocale();
  const labels: Record<AgentQuotaWindow, string> = {
    fiveHours: t("quota.fiveHours"),
    weekly: t("quota.weekly"),
    monthly: t("quota.monthly"),
  };
  if (!snapshot) {
    return { planLabel: null, unlimited: false, windows: [], failed: true };
  }
  const summary = quotaSummary(snapshot);
  return {
    planLabel: summary.planLabel,
    unlimited: summary.unlimited,
    windows: quotaRows(snapshot.windows, labels, (count) => t("quota.calls", { count }), locale),
    failed: false,
  };
}
