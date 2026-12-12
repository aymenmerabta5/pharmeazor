import type * as React from "react";
import { View } from "react-native";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { PlanView, SubscriptionView } from "../model";
import { formatBillingSubscriptionStatus } from "../status-labels";

import type { NamespaceTranslate } from "@/lib/i18n";
export function SubscriptionsCard({
  subscriptions,
  plans = [],
  isPending,
  readError,
  t,
}: {
  subscriptions: readonly SubscriptionView[];
  plans?: readonly PlanView[];
  isPending: boolean;
  readError: Error | null;
  t: NamespaceTranslate<"billing">;
}): React.JSX.Element {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("subscriptions")}</CardTitle>
        <CardDescription>{t("subscriptionDescription")}</CardDescription>
      </CardHeader>
      <CardContent>
        {isPending ? (
          <View className="divide-y divide-border/70">
            {[0, 1].map((index) => (
              <View
                key={index}
                className="flex-row items-center justify-between gap-3 py-3 first:pt-0"
              >
                <View className="gap-1.5">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-3 w-32" />
                </View>
                <Skeleton className="h-6 w-16 rounded-full" />
              </View>
            ))}
          </View>
        ) : subscriptions.length === 0 ? (
          readError ? null : (
            <View className="rounded-xl border border-dashed border-border px-4 py-5">
              <Text className="text-sm font-medium text-foreground">
                {t("noSubscriptionsTitle")}
              </Text>
              <Text className="mt-1 text-sm leading-6 text-muted-foreground">
                {t("noSubscriptionsDescription")}
              </Text>
            </View>
          )
        ) : (
          <View className="divide-y divide-border/70">
            {subscriptions.map((item) => (
              <View
                key={item.id}
                className="flex-row items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text className="text-sm font-medium" numberOfLines={1}>
                    {plans.find((plan) => plan.id === item.planId)?.name ?? item.provider}
                  </Text>
                  {plans.some((plan) => plan.id === item.planId) ? (
                    <Text className="text-xs text-muted-foreground" numberOfLines={1}>
                      {item.provider}
                    </Text>
                  ) : null}
                  {item.currentPeriodEnd ? (
                    <Text className="text-xs text-muted-foreground">
                      {t("renews", { date: item.currentPeriodEnd })}
                    </Text>
                  ) : null}
                </View>
                <Badge variant={item.status === "past_due" ? "destructive" : "secondary"}>
                  <Text className="text-xs">{formatBillingSubscriptionStatus(item.status, t)}</Text>
                </Badge>
              </View>
            ))}
          </View>
        )}
      </CardContent>
    </Card>
  );
}
