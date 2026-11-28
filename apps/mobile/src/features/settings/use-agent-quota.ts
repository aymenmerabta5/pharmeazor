import type { AgentQuotaWindow } from "@repo/contracts";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { useAgentQuotaQuery } from "./queries";
import { quotaRows, type QuotaWindowRow } from "./quota-model";

export interface AgentQuotaWorkflow {
  readonly planLabel: string | null;
  readonly unlimited: boolean;
  readonly windows: readonly QuotaWindowRow[];
  readonly pending: boolean;
  readonly failed: boolean;
  readonly onRetry: () => void;
}

/** Owns the quota query and the window vocabulary for the settings card. */
export function useAgentQuota(): AgentQuotaWorkflow {
  const t = useTranslations("settings");
  const { locale } = usePlatformI18n();
  const query = useAgentQuotaQuery();
  const snapshot = query.data;
  const labels: Record<AgentQuotaWindow, string> = {
    fiveHours: t("quota.fiveHours"),
    weekly: t("quota.weekly"),
    monthly: t("quota.monthly"),
  };
  return {
    planLabel: snapshot ? (snapshot.planName ?? snapshot.planId) : null,
    unlimited: snapshot?.unlimited ?? false,
    windows: snapshot
      ? quotaRows(snapshot.windows, labels, (count) => t("quota.calls", { count }), locale)
      : [],
    pending: query.isPending,
    failed: query.isError && !snapshot,
    onRetry: () => void query.refetch(),
  };
}
