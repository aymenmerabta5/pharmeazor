"use client";
import * as React from "react";
import type { BillingPlan } from "@/lib/billing-catalog";
import { useSurfaceTranslations } from "@/lib/translations";
import { BillingIntervalToggle } from "./components/billing-interval-toggle";
import { PlanCard } from "./components/plan-card";
import { usePricingPlans } from "./use-pricing-plans";

/** The interactive part of the pricing page: interval toggle and plan cards. */
export function PricingPlans({
  plans,
  signedIn,
  currentPlanIds,
}: {
  plans: readonly BillingPlan[];
  signedIn: boolean;
  currentPlanIds: readonly string[];
}): React.JSX.Element {
  const t = useSurfaceTranslations("pricing");
  const { interval, cards, selectInterval } = usePricingPlans({
    plans,
    signedIn,
    currentPlanIds,
  });

  return (
    <>
      <BillingIntervalToggle interval={interval} onSelect={selectInterval} />
      <p className="ph-pricing-note">
        {interval === "yearly" ? t("yearlyNote") : t("monthlyNote")}
      </p>
      <div className="ph-pricing-grid">
        {cards.map((plan) => (
          <PlanCard key={plan.tier} plan={plan} />
        ))}
      </div>
    </>
  );
}
