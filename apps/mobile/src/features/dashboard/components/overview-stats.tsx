import * as React from "react";
import { View } from "react-native";
import type { AdminOverview, AdminOverviewDays } from "@repo/contracts";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { compactNumber, currencyAmountLabel, exactNumber, usdAmount } from "../model";
import { StatTile } from "./stat-tile";

/** The headline numbers above the charts. */
export function OverviewStats({
  overview,
  days,
  rangeLabels,
}: {
  overview: AdminOverview;
  days: AdminOverviewDays;
  rangeLabels: Record<AdminOverviewDays, string>;
}): React.JSX.Element {
  const t = useTranslations("dashboard");
  const { locale } = usePlatformI18n();
  return (
    <View className="flex-row flex-wrap gap-3">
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
        value={
          overview.revenue.inRange[0]
            ? currencyAmountLabel(
                overview.revenue.inRange[0].amountMinor,
                overview.revenue.inRange[0].currency,
                locale,
              )
            : "—"
        }
        hint={
          overview.revenue.inRange[1]
            ? currencyAmountLabel(
                overview.revenue.inRange[1].amountMinor,
                overview.revenue.inRange[1].currency,
                locale,
              )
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
    </View>
  );
}
