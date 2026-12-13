"use client";

import type * as React from "react";
import type { AdminOverview, AdminOverviewDays } from "@repo/contracts";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import { compactNumber, currencyTotalLabel, exactNumber, revenueKpi, usdAmount } from "../../model";
import { StatTile } from "./stat-tile";

/** The twelve headline numbers above the charts. */
export function OverviewStats({
  overview,
  days,
  rangeLabels,
}: {
  overview: AdminOverview;
  days: AdminOverviewDays;
  rangeLabels: Record<AdminOverviewDays, string>;
}): React.JSX.Element {
  const t = useSurfaceTranslations("dashboard");
  const locale = useSurfaceLocale();
  const revenue = revenueKpi(overview.revenue);
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatTile
        label={t("overview.users.total")}
        value={exactNumber(overview.users.total, locale)}
        hint={t("overview.users.bannedHint", {
          count: exactNumber(overview.users.banned, locale),
        })}
      />
      <StatTile
        label={t("overview.users.newInRange")}
        value={exactNumber(overview.users.newInRange, locale)}
        hint={rangeLabels[days]}
      />
      <StatTile
        label={t("overview.users.activeSessions")}
        value={exactNumber(overview.users.activeSessions, locale)}
      />
      <StatTile
        label={t("overview.users.admins")}
        value={exactNumber(overview.users.admins, locale)}
      />
      <StatTile
        label={t("overview.subscriptions.total")}
        value={exactNumber(overview.subscriptions.total, locale)}
      />
      <StatTile
        label={t("overview.subscriptions.active")}
        value={exactNumber(overview.subscriptions.active, locale)}
        hint={t("overview.subscriptions.expiringHint", {
          count: exactNumber(overview.subscriptions.expiringSoon, locale),
        })}
      />
      <StatTile
        label={t("overview.revenue.inRange")}
        value={revenue.primary ? currencyTotalLabel(revenue.primary, locale) : "—"}
        hint={
          revenue.secondary.length > 0
            ? revenue.secondary.map((total) => currencyTotalLabel(total, locale)).join(" · ")
            : revenue.allTime
              ? t("overview.revenue.allTimeHint", {
                  value: currencyTotalLabel(revenue.allTime, locale),
                })
              : undefined
        }
      />
      <StatTile
        label={t("overview.ai.calls")}
        value={exactNumber(overview.ai.calls, locale)}
        hint={rangeLabels[days]}
      />
      <StatTile
        label={t("overview.ai.tokens")}
        value={compactNumber(overview.ai.inputTokens + overview.ai.outputTokens, locale)}
        hint={t("overview.ai.tokensHint", {
          input: compactNumber(overview.ai.inputTokens, locale),
          output: compactNumber(overview.ai.outputTokens, locale),
        })}
      />
      <StatTile
        label={t("overview.ai.estimatedCost")}
        value={usdAmount(overview.ai.estimatedCostUsd, locale)}
        hint={t("overview.ai.costHint")}
      />
      <StatTile
        label={t("overview.ai.providerReported")}
        value={usdAmount(overview.ai.providerReportedCostUsd, locale)}
        hint={t("overview.ai.providerHint")}
      />
    </div>
  );
}
