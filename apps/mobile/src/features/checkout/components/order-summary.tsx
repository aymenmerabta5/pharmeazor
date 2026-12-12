import type * as React from "react";
import { Pressable, View } from "react-native";
import { Link } from "expo-router";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { formatBillingInvoiceAmount } from "@/lib/billing-money";
import { formatWalletAmount } from "@/features/wallet/model";
import type { CheckoutOrder } from "../model";

/**
 * What the customer is buying: one plan, one period, one amount.
 *
 * One total per currency: the wallet and the Algerian rails settle in DZD,
 * Stripe settles in USD. Mirrors the web order summary.
 */
export function CheckoutOrderSummary({
  order,
  planName,
}: {
  order: CheckoutOrder;
  planName: string;
}): React.JSX.Element {
  const t = useTranslations("checkout");
  const locale = usePlatformI18n().locale;
  const totals = new Map<string, number>();
  if (order.balance) totals.set("DZD", order.balance.priceMinor);
  for (const rail of order.rails) {
    if (!totals.has(rail.currency)) totals.set(rail.currency, rail.amountMinor);
  }
  const money = (amountMinor: number, currency: string): string =>
    currency === "DZD"
      ? formatWalletAmount(amountMinor, locale)
      : formatBillingInvoiceAmount({ provider: "stripe", amount: amountMinor, currency }, locale);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("orderSummary")}</CardTitle>
        <CardDescription>{t("secureNote")}</CardDescription>
      </CardHeader>
      <CardContent className="gap-4">
        <View className="flex-row items-baseline justify-between gap-4">
          <Text className="text-sm text-muted-foreground">{t("plan")}</Text>
          <Text className="text-sm font-medium">
            {planName} · {order.interval === "year" ? t("yearly") : t("monthly")}
          </Text>
        </View>
        {totals.size === 0 ? (
          <View className="flex-row items-baseline justify-between gap-4 border-t border-border pt-4">
            <Text className="text-sm text-muted-foreground">{t("total")}</Text>
            <Text className="text-2xl font-semibold tabular-nums">—</Text>
          </View>
        ) : (
          [...totals.entries()].map(([currency, amountMinor]) => (
            <View
              key={currency}
              className="flex-row items-baseline justify-between gap-4 border-t border-border pt-4"
            >
              <Text className="text-sm text-muted-foreground">
                {t("total")} ({currency})
              </Text>
              <Text className="text-2xl font-semibold tabular-nums">
                {money(amountMinor, currency)}
              </Text>
            </View>
          ))
        )}
        <Link href="/pricing" asChild>
          <Pressable accessibilityRole="button" className="min-h-11 justify-center self-start">
            <Text className="text-sm font-medium text-primary underline-offset-4">
              {t("changePlan")}
            </Text>
          </Pressable>
        </Link>
      </CardContent>
    </Card>
  );
}
