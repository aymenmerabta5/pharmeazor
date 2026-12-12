"use client";
import type * as React from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { BillingPlan } from "@/lib/billing-catalog";
import { formatBillingPriceAmount } from "@/lib/billing-money";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import { PaymentLinkFormView, type PaymentLinkPlanOption } from "./components/payment-link-form";
import { usePaymentLinkForm } from "./use-payment-link-form";

/**
 * The administrator Chargily payment-link card.
 *
 * The admin layout already requires an administrator, and the procedure
 * enforces the same rule, so this card simply creates one hosted link for
 * the chosen plan. Only plans with a Chargily price can be sold this way.
 */
export function PaymentLinkSection({
  plans,
}: {
  plans: readonly BillingPlan[];
}): React.JSX.Element {
  const t = useSurfaceTranslations("billing");
  const locale = useSurfaceLocale();
  const form = usePaymentLinkForm(plans);
  const planOptions: PaymentLinkPlanOption[] = plans.flatMap((plan) => {
    const price = plan.prices.find((entry) => entry.provider === "chargily");
    return price
      ? [
          {
            label: `${plan.name} — ${formatBillingPriceAmount(price.amountMinor, price.currency, locale)}`,
            value: plan.id,
          },
        ]
      : [];
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2">{t("createPaymentLink")}</CardTitle>
        <CardDescription className="max-w-[65ch]">{t("adminPaymentLinks")}</CardDescription>
      </CardHeader>
      <CardContent>
        <PaymentLinkFormView
          state={form}
          planOptions={planOptions}
          disabled={!planOptions.length}
        />
      </CardContent>
    </Card>
  );
}
