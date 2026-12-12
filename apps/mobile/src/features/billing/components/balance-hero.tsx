import type * as React from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";

/**
 * The balance, first.
 *
 * A wallet customer needs the number they can spend before anything else, so
 * the amount is the largest element in the panel and the two useful actions
 * sit right below it. The panel keeps the web balance hero's language: a
 * primary-tinted card with one eyebrow badge, a large tabular amount, and one
 * line of context - no second bold surface on the tab.
 *
 * This is the former wallet hero, kept mobile-native in the consolidated
 * billing screen: stacked cards, scrolling to the top-up and plan sections
 * instead of opening another screen.
 */
export function BalanceHero({
  balanceLabel,
  amount,
  pending,
  unavailable,
  error,
  description,
  topUpLabel,
  browsePlansLabel,
  onTopUp,
  onBrowsePlans,
}: {
  balanceLabel: string;
  amount: string | null;
  pending: boolean;
  unavailable: string;
  error: boolean;
  description: string;
  topUpLabel: string;
  browsePlansLabel: string;
  onTopUp: () => void;
  onBrowsePlans: () => void;
}): React.JSX.Element {
  return (
    <View className="overflow-hidden rounded-2xl border border-primary/25 bg-card p-6">
      <View
        pointerEvents="none"
        className="absolute -end-16 -top-20 size-56 rounded-full bg-primary/10"
      />
      <View className="gap-3">
        <View className="self-start rounded-full border border-primary/20 bg-primary/10 px-3 py-1">
          <Text className="text-xs font-medium text-primary">{balanceLabel}</Text>
        </View>
        {pending ? (
          <View className="h-10 w-48 rounded-lg bg-muted" />
        ) : (
          <Text className="text-4xl font-semibold tracking-tight text-foreground tabular-nums">
            {amount ?? "—"}
          </Text>
        )}
        <Text className="text-sm leading-6 text-muted-foreground">
          {error ? unavailable : description}
        </Text>
        <View className="mt-1 flex-row flex-wrap gap-2">
          <Button onPress={onTopUp}>
            <Text>{topUpLabel}</Text>
          </Button>
          <Button variant="outline" onPress={onBrowsePlans}>
            <Text>{browsePlansLabel}</Text>
          </Button>
        </View>
      </View>
    </View>
  );
}
