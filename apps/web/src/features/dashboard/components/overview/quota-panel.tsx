"use client";

import type * as React from "react";
import {
  AGENT_QUOTA_WINDOWS,
  type AdminOverviewPlanQuota,
  type AgentQuotaWindow,
} from "@repo/contracts";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import { ChartCard } from "./chart-card";
import { compactNumber, quotaShare } from "../../model";

/** Per-plan token budgets and what each plan's active subscribers consumed. */
export function QuotaPanel({
  quotas,
}: {
  quotas: readonly AdminOverviewPlanQuota[];
}): React.JSX.Element {
  const t = useSurfaceTranslations("dashboard");
  const locale = useSurfaceLocale();
  const labels: Record<AgentQuotaWindow, string> = {
    fiveHours: t("overview.quota.fiveHours"),
    weekly: t("overview.quota.weekly"),
    monthly: t("overview.quota.monthly"),
  };
  return (
    <ChartCard
      title={t("overview.quota.title")}
      description={t("overview.quota.description")}
      className="lg:col-span-12"
    >
      {quotas.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          {t("overview.subscriptions.empty")}
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {quotas.map((plan) => (
            <li key={plan.planId} className="rounded-lg border border-border/60 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-sm font-semibold">{plan.planName || plan.planId}</span>
                <span className="text-xs text-muted-foreground">
                  {t("overview.quota.subscribers", { count: plan.subscribers })}
                </span>
              </div>
              <ul className="mt-3 flex flex-col gap-3">
                {AGENT_QUOTA_WINDOWS.map((window) => {
                  const usage = plan.windows.find((entry) => entry.window === window);
                  const used = usage?.tokensUsed ?? 0;
                  const limit = usage?.tokenLimit ?? null;
                  const percent = quotaShare(used, limit);
                  const exhausted = limit !== null && used >= limit;
                  return (
                    <li key={window} className="flex flex-col gap-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="text-xs text-muted-foreground">{labels[window]}</span>
                        <span className="text-xs tabular-nums">
                          {limit === null
                            ? t("overview.quota.unlimited")
                            : compactNumber(used, locale) + " / " + compactNumber(limit, locale)}
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        aria-label={plan.planName + " " + labels[window]}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={percent}
                        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                      >
                        <div
                          className={
                            exhausted
                              ? "h-full rounded-full bg-destructive"
                              : "h-full rounded-full bg-primary"
                          }
                          style={{ inlineSize: percent + "%" }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </ChartCard>
  );
}
