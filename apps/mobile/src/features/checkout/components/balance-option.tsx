import type * as React from "react";
import { View } from "react-native";
import { Link } from "expo-router";
import { Wallet } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { formatWalletAmount } from "@/features/wallet/model";
import type { CheckoutBalanceOption } from "../model";

/**
 * Paying with credit the customer already holds.
 *
 * A short balance is not a wall: it shows the exact amount still missing and
 * sends the customer to the top-up form, so the path forward is one tap.
 * Mirrors the web balance option.
 */
export function CheckoutBalanceOption({
  balance,
  pending,
  anyPending,
  onPay,
}: {
  balance: CheckoutBalanceOption;
  pending: boolean;
  anyPending: boolean;
  onPay(): void;
}): React.JSX.Element {
  const t = useTranslations("checkout");
  const locale = usePlatformI18n().locale;
  const iconColor = useResolveClassNames("text-primary").color;
  const money = (amountMinor: number): string => formatWalletAmount(amountMinor, locale);
  return (
    <Card className="border-primary/30">
      <CardHeader className="gap-3 pb-5">
        <View className="flex-row flex-wrap items-center justify-between gap-3">
          <View className="flex-row items-center gap-2.5">
            <View className="size-9 items-center justify-center rounded-lg bg-primary/10">
              <Wallet size={16} strokeWidth={2} color={iconColor} />
            </View>
            <CardTitle className="text-base">{t("payWithBalance")}</CardTitle>
          </View>
          <Badge variant={balance.canPay ? "default" : "outline"}>
            {balance.canPay ? t("balanceCovered") : t("balanceNeedsTopup")}
          </Badge>
        </View>
        <CardDescription>{t("balanceDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="gap-4">
        <View className="flex-row items-baseline justify-between gap-4 rounded-lg border border-border/70 bg-card px-4 py-3">
          <Text className="text-sm text-muted-foreground">{t("balanceLabel")}</Text>
          <Text className="text-xl font-semibold tabular-nums">{money(balance.balanceMinor)}</Text>
        </View>
        {balance.canPay ? (
          <View className="gap-2">
            <Button onPress={onPay} disabled={pending || anyPending} isLoading={pending}>
              <Text>
                {pending
                  ? t("payingWithBalance")
                  : t("payWithBalanceAction", { amount: money(balance.priceMinor) })}
              </Text>
            </Button>
            <Text className="text-xs leading-5 text-muted-foreground">
              {t("balanceAfter", { amount: money(balance.balanceMinor - balance.priceMinor) })}
            </Text>
          </View>
        ) : (
          <View className="gap-3 rounded-lg border border-dashed border-border bg-card px-4 py-3">
            <Text className="text-sm leading-6">
              {t("balanceShort", { amount: money(balance.shortfallMinor) })}
            </Text>
            <Link href="/billing" asChild>
              <Button variant="outline" className="self-start">
                <Text>{t("topUpBalance")}</Text>
              </Button>
            </Link>
          </View>
        )}
      </CardContent>
    </Card>
  );
}
