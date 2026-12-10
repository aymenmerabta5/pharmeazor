import * as React from "react";
import { View } from "react-native";
import type { AdminOverview } from "@repo/contracts";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { bucketSeries, dayLabel, type DatedValue } from "../model";
import { AiBreakdown } from "./ai-breakdown";
import { OverviewBarChart } from "./overview-bar-chart";
import { OverviewPanel } from "./overview-panels";

/** Assistant usage: calls per day plus the model and user breakdown. */
export function AiUsagePanel({ overview }: { overview: AdminOverview }): React.JSX.Element {
  const t = useTranslations("dashboard");
  const { locale } = usePlatformI18n();
  const points: DatedValue[] = bucketSeries(
    overview.ai.daily.map((point) => ({
      date: point.date,
      label: dayLabel(point.date, locale),
      value: point.calls,
    })),
  );
  return (
    <OverviewPanel title={t("overview.ai.title")} description={t("overview.ai.description")}>
      <View className="gap-5">
        <OverviewBarChart
          points={points}
          colorToken="--chart-4"
          emptyLabel={t("overview.ai.empty")}
          ariaLabel={t("overview.ai.calls")}
        />
        <AiBreakdown models={overview.ai.byModel} topUsers={overview.ai.topUsers} />
      </View>
    </OverviewPanel>
  );
}
