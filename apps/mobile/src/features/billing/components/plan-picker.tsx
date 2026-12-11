import * as React from "react";
import { Pressable, View } from "react-native";
import { Text } from "@/components/ui/text";
import type { CheckoutProviderName, PlanView } from "../model";

/**
 * The plan picker.
 *
 * Each rail prices the same plans differently, so the picker shows the price
 * of the rail the customer is about to pay with. The rows follow the web
 * checkout options: a selectable card with the plan on the start, its price in
 * tabular figures, and a radio mark at the end.
 */
export function PlanPicker({
  plans,
  provider,
  selectedPlanId,
  onSelect,
  disabled,
  label,
}: {
  plans: PlanView[];
  provider: CheckoutProviderName;
  selectedPlanId: string | null;
  onSelect: (planId: string) => void;
  disabled: boolean;
  label: string;
}): React.JSX.Element | null {
  const available = plans.filter((plan) =>
    plan.prices.some((price) => price.provider === provider),
  );
  if (available.length === 0) return null;
  return (
    <View className="gap-2" accessibilityLabel={label}>
      <Text className="text-sm font-medium">{label}</Text>
      <View className="gap-2">
        {available.map((plan) => {
          const price = plan.prices.find((entry) => entry.provider === provider);
          const selected = plan.id === selectedPlanId;
          return (
            <Pressable
              key={plan.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected, disabled }}
              disabled={disabled}
              onPress={() => onSelect(plan.id)}
              className={`min-h-11 flex-row items-center justify-between gap-3 rounded-xl border px-4 py-3 active:bg-accent/40 ${
                selected ? "border-primary bg-primary/5" : "border-border/70 bg-card"
              }`}
            >
              <View className="min-w-0 flex-1 gap-0.5">
                <Text className="text-sm font-medium">{plan.name}</Text>
                {price ? (
                  <Text className="text-xs text-muted-foreground tabular-nums">
                    {`${(price.amountMinor / 100).toFixed(2)} ${price.currency}`}
                  </Text>
                ) : null}
              </View>
              <View
                className={`size-5 items-center justify-center rounded-full border ${
                  selected ? "border-primary" : "border-border"
                }`}
              >
                {selected ? <View className="size-2.5 rounded-full bg-primary" /> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
