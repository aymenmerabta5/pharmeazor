import * as React from "react";
import { View } from "react-native";
import type { AdminOverview } from "@repo/contracts";
import { Text } from "@/components/ui/text";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { bucketSeries, currencyAmountLabel, dayLabel, type DatedValue } from "../model";
import { OverviewBarChart } from "./overview-bar-chart";
import { DistributionRows, OverviewPanel } from "./overview-panels";

/** Users, revenue, and subscription distribution panels. */
export function OverviewCharts({
  overview,
  statusLabel,
}: {
  overview: AdminOverview;
  statusLabel: (status: string) => string;
}): React.JSX.Element {
  const t = useTranslations("dashboard");
  const { locale } = usePlatformI18n();

  const userPoints: DatedValue[] = bucketSeries(
    overview.users.daily.map((point) => ({
      date: point.date,
      label: dayLabel(point.date, locale),
      value: point.count,
    })),
  );

  const revenueByCurrency = new Map<string, DatedValue[]>();
  for (const row of overview.revenue.daily) {
    const series = revenueByCurrency.get(row.currency) ?? [];
    series.push({ date: row.date, label: dayLabel(row.date, locale), value: row.amountMinor });
    revenueByCurrency.set(row.currency, series);
  }

  const statusRows = overview.subscriptions.byStatus.map((row) => ({
    key: row.status,
    label: statusLabel(row.status),
    value: row.count,
  }));
  const planRows = overview.subscriptions.byPlan.map((row) => ({
    key: row.planId,
    label: row.planName || row.planId,
    value: row.count,
  }));

  return (
    <View className="gap-4">
      <OverviewPanel
        title={t("overview.users.title")}
        description={t("overview.users.description")}
      >
        <OverviewBarChart
          points={userPoints}
          colorToken="--chart-1"
          emptyLabel={t("overview.users.empty")}
          ariaLabel={t("overview.users.series")}
        />
      </OverviewPanel>

      <OverviewPanel
        title={t("overview.revenue.title")}
        description={t("overview.revenue.description")}
      >
        {revenueByCurrency.size === 0 ? (
          <Text className="py-4 text-center text-sm text-muted-foreground">
            {t("overview.revenue.empty")}
          </Text>
        ) : (
          <View className="gap-5">
            {[...revenueByCurrency.entries()].map(([currency, series]) => {
              const total = series.reduce((sum, point) => sum + point.value, 0);
              return (
                <View key={currency} className="gap-2">
                  <View className="flex-row items-center justify-between gap-2">
                    <Text className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      {currency}
                    </Text>
                    <Text className="text-sm font-semibold tabular-nums">
                      {currencyAmountLabel(total, currency, locale)}
                    </Text>
                  </View>
                  <OverviewBarChart
                    points={bucketSeries(series)}
                    colorToken="--chart-2"
                    emptyLabel={t("overview.revenue.empty")}
                    ariaLabel={t("overview.revenue.series")}
                  />
                </View>
              );
            })}
          </View>
        )}
      </OverviewPanel>

      <OverviewPanel
        title={t("overview.subscriptions.byStatus")}
        description={t("overview.subscriptions.statusDescription")}
      >
        <DistributionRows
          rows={statusRows}
          emptyLabel={t("overview.subscriptions.empty")}
          valueLabel={t("overview.subscriptions.total")}
        />
      </OverviewPanel>

      <OverviewPanel
        title={t("overview.subscriptions.byPlan")}
        description={t("overview.subscriptions.planDescription")}
      >
        <DistributionRows
          rows={planRows}
          emptyLabel={t("overview.subscriptions.empty")}
          valueLabel={t("overview.subscriptions.active")}
        />
      </OverviewPanel>
    </View>
  );
}
