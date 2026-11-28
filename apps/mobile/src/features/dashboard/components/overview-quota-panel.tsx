import * as React from "react";
import { View } from "react-native";
import {
  AGENT_QUOTA_WINDOWS,
  type AdminOverviewPlanQuota,
  type AgentQuotaWindow,
} from "@repo/contracts";
import { Text } from "@/components/ui/text";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { compactNumber, quotaPercent } from "../model";
import { OverviewPanel } from "./overview-panels";

/** Per-plan token budgets and what each plan's active subscribers consumed. */
export function OverviewQuotaPanel({
  quotas,
}: {
  quotas: readonly AdminOverviewPlanQuota[];
}): React.JSX.Element {
  const t = useTranslations("dashboard");
  const { locale } = usePlatformI18n();
  const labels: Record<AgentQuotaWindow, string> = {
    fiveHours: t("overview.quota.fiveHours"),
    weekly: t("overview.quota.weekly"),
    monthly: t("overview.quota.monthly"),
  };
  return (
    <OverviewPanel title={t("overview.quota.title")} description={t("overview.quota.description")}>
      {quotas.length === 0 ? (
        <Text className="py-4 text-center text-sm text-muted-foreground">
          {t("overview.subscriptions.empty")}
        </Text>
      ) : (
        <View className="gap-4">
          {quotas.map((plan) => (
            <View key={plan.planId} className="gap-3 rounded-[14px] border border-border/60 p-3">
              <View className="flex-row flex-wrap items-baseline justify-between gap-2">
                <Text className="text-sm font-semibold">{plan.planName || plan.planId}</Text>
                <Text className="text-xs text-muted-foreground">
                  {t("overview.quota.subscribers", { count: plan.subscribers })}
                </Text>
              </View>
              {AGENT_QUOTA_WINDOWS.map((window) => {
                const usage = plan.windows.find((entry) => entry.window === window);
                const used = usage?.tokensUsed ?? 0;
                const limit = usage?.tokenLimit ?? null;
                const percent = quotaPercent(used, limit);
                const exhausted = limit !== null && used >= limit;
                return (
                  <View key={window} className="gap-1">
                    <View className="flex-row flex-wrap items-baseline justify-between gap-2">
                      <Text className="text-xs text-muted-foreground">{labels[window]}</Text>
                      <Text className="text-xs tabular-nums">
                        {limit === null
                          ? t("overview.quota.unlimited")
                          : compactNumber(used, locale) + " / " + compactNumber(limit, locale)}
                      </Text>
                    </View>
                    <View className="h-1.5 overflow-hidden rounded-full bg-muted">
                      <View
                        className={
                          exhausted
                            ? "h-full rounded-full bg-destructive"
                            : "h-full rounded-full bg-primary"
                        }
                        style={{ width: `${percent}%` }}
                      />
                    </View>
                  </View>
                );
              })}
            </View>
          ))}
        </View>
      )}
    </OverviewPanel>
  );
}
