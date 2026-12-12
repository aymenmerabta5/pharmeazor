import type * as React from "react";
import { View } from "react-native";
import { Plus } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import type { PlanView, SubscriptionView } from "@/features/billing/model";

/**
 * The plan strip under the balance.
 *
 * It answers "what am I on?" and "when does it end?" without repeating the
 * provider checkout table. The card follows the web plan card: a title with
 * the status badge, the plan name and period, the access-until row, one line
 * about renewal, and the action that changes the plan.
 */
export function WalletPlanCard({
  title,
  description,
  plan,
  subscription,
  statusLabel,
  periodEnd,
  renewsLabel,
  noRenewalLabel,
  noPlanTitle,
  noPlanDescription,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  plan: PlanView | null;
  subscription: SubscriptionView | null;
  statusLabel: string | null;
  periodEnd: string | null;
  renewsLabel: string;
  noRenewalLabel: string;
  noPlanTitle: string;
  noPlanDescription: string;
  actionLabel: string;
  onAction: () => void;
}): React.JSX.Element {
  const mutedColor = useResolveClassNames("text-muted-foreground").color;
  return (
    <View className="gap-4 rounded-2xl border border-border/80 bg-card p-5">
      <View className="flex-row flex-wrap items-start justify-between gap-3">
        <View className="min-w-0 flex-1 gap-1">
          <Text className="text-lg font-semibold leading-tight tracking-tight">{title}</Text>
          <Text className="text-sm text-muted-foreground">{description}</Text>
        </View>
        {subscription && statusLabel ? (
          <Badge variant={subscription.status === "past_due" ? "destructive" : "secondary"}>
            <Text>{statusLabel}</Text>
          </Badge>
        ) : null}
      </View>
      {plan ? (
        <View className="gap-3">
          <View className="gap-1">
            <Text className="text-lg font-semibold tracking-tight text-foreground">
              {plan.name}
            </Text>
          </View>
          {periodEnd ? (
            <Text className="rounded-lg border border-border/70 bg-muted/40 px-3 py-2 text-sm text-foreground">
              {periodEnd}
            </Text>
          ) : null}
          <Text className="text-sm leading-6 text-muted-foreground">
            {subscription?.autoRenew ? renewsLabel : noRenewalLabel}
          </Text>
        </View>
      ) : (
        <View className="gap-3 rounded-lg border border-dashed border-border px-4 py-5">
          <View className="size-9 items-center justify-center rounded-lg bg-muted">
            <Plus size={16} strokeWidth={2} color={mutedColor} />
          </View>
          <View className="gap-1">
            <Text className="text-sm font-medium text-foreground">{noPlanTitle}</Text>
            <Text className="text-sm leading-6 text-muted-foreground">{noPlanDescription}</Text>
          </View>
        </View>
      )}
      <Button variant="outline" className="self-start" onPress={onAction}>
        <Text>{actionLabel}</Text>
      </Button>
    </View>
  );
}
