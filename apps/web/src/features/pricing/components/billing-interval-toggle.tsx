"use client";
import type * as React from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useSurfaceTranslations } from "@/lib/translations";
import type { PricingInterval } from "../model";

/**
 * Monthly/yearly choice.
 *
 * The toggle group owns roving focus and arrow-key selection; the visible
 * labels name each option and the group is labelled as the billing choice.
 */
export function BillingIntervalToggle({
  interval,
  onSelect,
}: {
  interval: PricingInterval;
  onSelect(interval: PricingInterval): void;
}): React.JSX.Element {
  const t = useSurfaceTranslations("pricing");
  const billing = useSurfaceTranslations("billing");
  const options: { id: PricingInterval; label: string }[] = [
    { id: "monthly", label: t("monthly") },
    { id: "yearly", label: t("yearly") },
  ];
  return (
    <ToggleGroup
      aria-label={billing("title")}
      className="ph-pricing-toggle p-0"
      spacing={0}
      value={[interval]}
      onValueChange={(value) => {
        const next = value[0];
        if (next === "monthly" || next === "yearly") onSelect(next);
      }}
    >
      {options.map((option) => (
        <ToggleGroupItem
          key={option.id}
          value={option.id}
          className={`ph-pricing-toggle-btn ${interval === option.id ? "ph-pricing-toggle-active" : ""}`}
        >
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
