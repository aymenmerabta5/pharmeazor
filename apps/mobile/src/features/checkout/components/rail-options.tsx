import type * as React from "react";
import { View } from "react-native";
import { CreditCard } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { formatBillingInvoiceAmount } from "@/lib/billing-money";
import type { CheckoutRail, CheckoutRailOption } from "../model";

/** A hosted card checkout, one row per provisioned rail. Mirrors the web rail options. */
export function CheckoutRailOptions({
  rails,
  pendingRail,
  onStart,
}: {
  rails: readonly CheckoutRailOption[];
  pendingRail: CheckoutRail | "balance" | null;
  onStart(rail: CheckoutRail): void;
}): React.JSX.Element {
  const t = useTranslations("checkout");
  const locale = usePlatformI18n().locale;
  const iconColor = useResolveClassNames("text-muted-foreground").color;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("payWithCard")}</CardTitle>
        <CardDescription>{t("payWithCardDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        {rails.length === 0 ? (
          <Text className="rounded-lg border border-dashed border-border px-4 py-3 text-sm leading-6 text-muted-foreground">
            {t("cardUnavailable")}
          </Text>
        ) : (
          rails.map((option) => (
            <View
              key={option.rail}
              className="flex-row flex-wrap items-center justify-between gap-3 rounded-lg border border-border/70 px-4 py-3"
            >
              <View className="min-w-0 flex-1 flex-row items-center gap-3">
                <View className="size-9 items-center justify-center rounded-lg bg-muted">
                  <CreditCard size={16} strokeWidth={2} color={iconColor} />
                </View>
                <View className="min-w-0 gap-0.5">
                  <Text className="text-sm font-medium">
                    {option.rail === "stripe" ? t("railStripe") : t("railChargily")}
                  </Text>
                  <Text className="text-xs text-muted-foreground tabular-nums">
                    {formatBillingInvoiceAmount(
                      {
                        provider: option.rail,
                        amount: option.amountMinor,
                        currency: option.currency,
                      },
                      locale,
                    )}
                  </Text>
                </View>
              </View>
              <Button
                variant="outline"
                onPress={() => onStart(option.rail)}
                disabled={pendingRail !== null}
                isLoading={pendingRail === option.rail}
              >
                <Text>{pendingRail === option.rail ? t("starting") : t("continue")}</Text>
              </Button>
            </View>
          ))
        )}
      </CardContent>
    </Card>
  );
}
