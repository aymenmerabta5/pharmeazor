import type * as React from "react";
import { Pressable, View } from "react-native";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { PricingInterval } from "../model";

/**
 * Monthly/yearly choice.
 *
 * Two radio options in one labelled group, following the billing plan
 * picker's grammar: the selected option carries the primary border and fill,
 * and each option is a full touch target naming its own period.
 */
export function BillingIntervalToggle({
  interval,
  onSelect,
}: {
  interval: PricingInterval;
  onSelect(interval: PricingInterval): void;
}): React.JSX.Element {
  const pricing = useTranslations("pricing");
  const billing = useTranslations("billing");
  const options: { id: PricingInterval; label: string }[] = [
    { id: "monthly", label: pricing("monthly") },
    { id: "yearly", label: pricing("yearly") },
  ];
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={billing("title")}
      className="flex-row gap-2 self-start rounded-full border border-border bg-card p-1"
    >
      {options.map((option) => {
        const selected = interval === option.id;
        return (
          <Pressable
            key={option.id}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            accessibilityState={{ checked: selected }}
            onPress={() => onSelect(option.id)}
            className={cn(
              "min-h-11 items-center justify-center rounded-full px-5 active:bg-accent/40",
              selected ? "bg-primary" : "bg-transparent",
            )}
          >
            <Text
              className={cn(
                "text-sm font-semibold",
                selected ? "text-primary-foreground" : "text-muted-foreground",
              )}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
