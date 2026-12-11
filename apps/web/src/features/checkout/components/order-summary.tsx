"use client";
import type * as React from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatBillingPriceAmount } from "@/lib/billing-money";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import type { CheckoutOrder } from "../model";
import { tierNameKey } from "../model";

/** What the customer is buying: one plan, one period, one amount. */
export function CheckoutOrderSummary({ order }: { order: CheckoutOrder }): React.JSX.Element {
  const t = useSurfaceTranslations("checkout");
  const tp = useSurfaceTranslations("pricing");
  const locale = useSurfaceLocale();
  // One total per currency: the wallet and the Algerian rails settle in DZD,
  // Stripe settles in USD. A single "Total" line in DZD next to a Stripe
  // option that charges USD is what confused the customer.
  const totals = new Map<string, number>();
  if (order.balance) totals.set("DZD", order.balance.priceMinor);
  for (const rail of order.rails) {
    if (!totals.has(rail.currency)) totals.set(rail.currency, rail.amountMinor);
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle as="h2" className="text-lg">
          {t("orderSummary")}
        </CardTitle>
        <CardDescription>{t("secureNote")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <div className="flex items-baseline justify-between gap-4">
          <span className="text-muted-foreground">{t("plan")}</span>
          <span className="font-medium">
            {tp(tierNameKey(order.tier))} · {order.interval === "year" ? t("yearly") : t("monthly")}
          </span>
        </div>
        {totals.size === 0 ? (
          <div className="flex items-baseline justify-between gap-4 border-t pt-4">
            <span className="text-muted-foreground">{t("total")}</span>
            <span className="text-2xl font-semibold tabular-nums">—</span>
          </div>
        ) : (
          [...totals.entries()].map(([currency, amountMinor]) => (
            <div key={currency} className="flex items-baseline justify-between gap-4 border-t pt-4">
              <span className="text-muted-foreground">
                {t("total")} ({currency})
              </span>
              <span className="text-2xl font-semibold tabular-nums">
                {formatBillingPriceAmount(amountMinor, currency, locale)}
              </span>
            </div>
          ))
        )}
        <Link
          href="/pricing"
          className="text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          {t("changePlan")}
        </Link>
      </CardContent>
    </Card>
  );
}
