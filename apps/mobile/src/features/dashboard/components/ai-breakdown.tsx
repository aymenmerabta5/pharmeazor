import * as React from "react";
import { View } from "react-native";
import type { AdminOverviewAiModel, AdminOverviewAiUser } from "@repo/contracts";
import { Text } from "@/components/ui/text";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { compactNumber, exactNumber, modelLabel, usdAmount } from "../model";

/** Token and cost detail behind the assistant usage chart. */
export function AiBreakdown({
  models,
  topUsers,
}: {
  models: readonly AdminOverviewAiModel[];
  topUsers: readonly AdminOverviewAiUser[];
}): React.JSX.Element {
  const t = useTranslations("dashboard");
  const { locale } = usePlatformI18n();
  const empty = models.length === 0 && topUsers.length === 0;
  if (empty) {
    return (
      <Text className="py-4 text-center text-sm text-muted-foreground">
        {t("overview.ai.empty")}
      </Text>
    );
  }
  return (
    <View className="gap-5">
      <View className="gap-2">
        <Text className="text-sm font-semibold">{t("overview.ai.byModel")}</Text>
        {models.map((model) => (
          <View
            key={model.provider + "\u0000" + model.model}
            className="gap-1 rounded-lg border border-border bg-muted/40 px-3 py-2"
          >
            <Text className="text-sm font-medium" numberOfLines={1}>
              {modelLabel(model)}
            </Text>
            <View className="flex-row flex-wrap gap-x-4 gap-y-1">
              <Text className="text-xs text-muted-foreground">
                {t("overview.ai.calls")}:{" "}
                <Text className="text-xs font-medium text-foreground">
                  {exactNumber(model.calls, locale)}
                </Text>
              </Text>
              <Text className="text-xs text-muted-foreground">
                {t("overview.ai.tokens")}:{" "}
                <Text className="text-xs font-medium text-foreground">
                  {compactNumber(model.inputTokens + model.outputTokens, locale)}
                </Text>
              </Text>
              <Text className="text-xs text-muted-foreground">
                {t("overview.ai.estimatedCost")}:{" "}
                <Text className="text-xs font-medium text-foreground">
                  {usdAmount(model.estimatedCostUsd, locale)}
                </Text>
              </Text>
            </View>
          </View>
        ))}
      </View>

      {topUsers.length > 0 ? (
        <View className="gap-1">
          <Text className="text-sm font-semibold">{t("overview.ai.topUsers")}</Text>
          {topUsers.map((user) => (
            <View
              key={user.userId ?? "anonymous"}
              className="flex-row items-center gap-2 border-b border-border py-2"
            >
              <Text className="min-w-0 flex-1 text-sm" numberOfLines={1}>
                {user.name?.trim() || user.email?.trim() || t("overview.ai.anonymous")}
              </Text>
              <Text className="text-xs text-muted-foreground">
                {exactNumber(user.calls, locale)}
              </Text>
              <Text className="text-sm font-medium tabular-nums">
                {compactNumber(user.totalTokens, locale)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
