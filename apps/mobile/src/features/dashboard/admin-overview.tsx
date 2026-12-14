import * as React from "react";
import { ActivityIndicator, View } from "react-native";
import { Link } from "expo-router";
import { useResolveClassNames } from "uniwind";
import type { AdminOverviewDays } from "@repo/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Text } from "@/components/ui/text";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import type { AdminOverviewWorkflow } from "./use-admin-overview";
import { timeLabel } from "./model";
import { AiUsagePanel } from "./components/ai-usage-panel";
import { OverviewCharts } from "./components/overview-charts";
import { OverviewQuotaPanel } from "./components/overview-quota-panel";
import { OverviewStats } from "./components/overview-stats";

const RANGES: readonly AdminOverviewDays[] = [7, 30, 90];

/** Feature container: composes the overview workflow into panels. */
export function AdminOverview({
  workflow,
}: {
  workflow: AdminOverviewWorkflow;
}): React.JSX.Element {
  const t = useTranslations("dashboard");
  const common = useTranslations("common");
  const { locale } = usePlatformI18n();
  const {
    overview,
    days,
    statusLabel,
    pending,
    failed,
    refreshFailed,
    errorKind,
    onDaysChange,
    onRetry,
  } = workflow;
  const indicatorColor = useResolveClassNames("text-muted-foreground").color;
  const rangeLabels: Record<AdminOverviewDays, string> = {
    7: t("overview.range7"),
    30: t("overview.range30"),
    90: t("overview.range90"),
  };
  // The route's body is never shown: the status decides the action only.
  const errorAction =
    errorKind === "unauthorized" ? (
      <Link href="/auth/sign-in" asChild>
        <Button variant="outline" size="sm">
          <Text>{t("signIn")}</Text>
        </Button>
      </Link>
    ) : errorKind === "forbidden" ? null : (
      <Button variant="outline" size="sm" onPress={onRetry}>
        <Text>{t("overview.retry")}</Text>
      </Button>
    );

  return (
    <View className="gap-4">
      <View className="gap-2">
        <View className="flex-row items-center gap-2">
          <Text className="text-xl font-bold tracking-tight">{t("overview.title")}</Text>
          <Badge>
            <Text>{t("overview.badge")}</Text>
          </Badge>
        </View>
        <Text className="text-sm text-muted-foreground">{t("overview.description")}</Text>
        {overview ? (
          <Text className="text-xs text-muted-foreground">
            {t("overview.updated", { time: timeLabel(overview.generatedAt, locale) })}
          </Text>
        ) : null}
        <Tabs
          value={String(days)}
          onValueChange={(value) => onDaysChange(Number(value) as AdminOverviewDays)}
        >
          <TabsList className="mt-1 self-start">
            {RANGES.map((candidate) => (
              <TabsTrigger key={candidate} value={String(candidate)}>
                {rangeLabels[candidate]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </View>

      {pending ? (
        <View className="items-center gap-2 py-8">
          <ActivityIndicator color={indicatorColor} />
          <Text className="text-sm text-muted-foreground">{common("loading")}</Text>
        </View>
      ) : null}

      {failed ? (
        <View className="gap-3 rounded-[14px] border border-destructive/30 bg-destructive/5 p-4">
          <Text className="text-sm text-destructive">{t("overview.error")}</Text>
          {errorAction}
        </View>
      ) : null}

      {refreshFailed ? (
        <View
          accessibilityRole="alert"
          className="flex-row flex-wrap items-center justify-between gap-3 rounded-[14px] border border-border bg-muted/40 p-3"
        >
          <Text className="text-sm text-muted-foreground">{t("overview.error")}</Text>
          {errorAction}
        </View>
      ) : null}

      {overview ? (
        <View className="gap-4">
          <OverviewStats overview={overview} days={days} rangeLabels={rangeLabels} />
          <OverviewCharts overview={overview} statusLabel={statusLabel} />
          <OverviewQuotaPanel quotas={overview.subscriptions.quota} />
          <AiUsagePanel overview={overview} />
        </View>
      ) : null}
    </View>
  );
}
