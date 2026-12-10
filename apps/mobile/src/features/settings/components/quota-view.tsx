import * as React from "react";
import { ActivityIndicator, View } from "react-native";
import { useResolveClassNames } from "uniwind";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import type { AgentQuotaWorkflow } from "../use-agent-quota";

/** Presentational card for the account's assistant limits. */
export function QuotaView({ state }: { state: AgentQuotaWorkflow }): React.JSX.Element {
  const t = useTranslations("settings");
  const common = useTranslations("common");
  const indicatorColor = useResolveClassNames("text-muted-foreground").color;
  return (
    <Card>
      <CardHeader>
        <View className="flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>{t("quota.title")}</CardTitle>
          {state.planLabel ? (
            <Badge variant="secondary">
              <Text>{t("quota.plan", { plan: state.planLabel })}</Text>
            </Badge>
          ) : state.unlimited ? null : (
            <Badge variant="outline">
              <Text>{t("quota.noPlan")}</Text>
            </Badge>
          )}
        </View>
        <CardDescription>{t("quota.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        {state.pending ? (
          <View className="items-center gap-2 py-4">
            <ActivityIndicator color={indicatorColor} />
            <Text className="text-sm text-muted-foreground">{common("loading")}</Text>
          </View>
        ) : null}
        {state.failed ? (
          <View className="gap-3">
            <Text className="text-sm text-destructive">{t("quota.error")}</Text>
            <Button variant="outline" size="sm" onPress={state.onRetry}>
              <Text>{common("retry")}</Text>
            </Button>
          </View>
        ) : null}
        {!state.pending && !state.failed && state.unlimited ? (
          <Text className="text-sm text-muted-foreground">{t("quota.unlimitedHint")}</Text>
        ) : null}
        {!state.pending && !state.failed && !state.unlimited && !state.planLabel ? (
          <Text className="text-sm text-muted-foreground">{t("quota.noPlanHint")}</Text>
        ) : null}
        {state.windows.length > 0 ? (
          <View className="gap-4">
            {state.windows.map((row) => (
              <View key={row.window} className="gap-1.5">
                <View className="flex-row flex-wrap items-baseline justify-between gap-2">
                  <Text className="text-sm font-medium">{row.label}</Text>
                  <Text className="text-sm tabular-nums text-muted-foreground">
                    {row.limit === null
                      ? t("quota.usedUnlimited", { used: row.used })
                      : t("quota.usedOf", { used: row.used, limit: row.limit })}
                  </Text>
                </View>
                <View
                  accessibilityRole="progressbar"
                  accessibilityLabel={row.label}
                  accessibilityValue={{ min: 0, max: 100, now: row.percent }}
                  className="h-2 overflow-hidden rounded-full bg-muted"
                >
                  <View
                    className={
                      row.exhausted
                        ? "h-full rounded-full bg-destructive"
                        : "h-full rounded-full bg-primary"
                    }
                    style={{ width: `${row.percent}%` }}
                  />
                </View>
                <View className="flex-row flex-wrap items-center justify-between gap-2">
                  <Text className="text-xs text-muted-foreground">{row.calls}</Text>
                  {row.exhausted ? (
                    <Text className="text-xs font-medium text-destructive">
                      {t("quota.exhausted")}
                    </Text>
                  ) : null}
                </View>
              </View>
            ))}
          </View>
        ) : null}
      </CardContent>
    </Card>
  );
}
