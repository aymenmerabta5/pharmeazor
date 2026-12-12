import * as React from "react";
import { useRef } from "react";
import { ScrollView, View } from "react-native";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { BalanceHero } from "./balance-hero";
import { BillingHeader } from "./billing-header";
import { SubscriptionsCard } from "./subscriptions-card";
import { InvoicesCard } from "./invoices-card";
import type { InvoiceView, PlanView, SubscriptionView } from "../model";
import type { NamespaceTranslate } from "@/lib/i18n";
export interface BillingViewProps {
  readonly subscriptions: readonly SubscriptionView[];
  readonly invoices: readonly InvoiceView[];
  readonly plans: readonly PlanView[];
  readonly locale: string;
  readonly isAuthenticated: boolean;
  readonly isPending: boolean;
  readonly isRefreshing: boolean;
  readonly readError: Error | null;
  readonly actionError: string | null;
  readonly balanceAmount: string | null;
  readonly balancePending: boolean;
  readonly balanceError: boolean;
  readonly balanceLabel: string;
  readonly balanceDescription: string;
  readonly balanceUnavailable: string;
  readonly topUpLabel: string;
  readonly browsePlansLabel: string;
  readonly onRefresh: () => void;
  readonly providerControls: React.ReactNode;
  readonly manualPayments: React.ReactNode;
  readonly t: NamespaceTranslate<"billing">;
}
export function BillingView({
  subscriptions,
  invoices,
  plans,
  locale,
  isAuthenticated,
  isPending,
  isRefreshing,
  readError,
  actionError,
  balanceAmount,
  balancePending,
  balanceError,
  balanceLabel,
  balanceDescription,
  balanceUnavailable,
  topUpLabel,
  browsePlansLabel,
  onRefresh,
  providerControls,
  manualPayments,
  t,
}: BillingViewProps): React.JSX.Element {
  const scrollRef = useRef<ScrollView | null>(null);
  const topUpOffset = useRef(0);
  const plansOffset = useRef(0);

  function scrollTo(offset: number): void {
    scrollRef.current?.scrollTo({ y: offset, animated: true });
  }

  return (
    <ScrollView
      ref={scrollRef}
      className="flex-1 bg-background"
      keyboardShouldPersistTaps="handled"
    >
      <View className="w-full max-w-[960px] self-center gap-6 p-5">
        <BillingHeader t={t} actionError={actionError} hasReadError={readError !== null} />
        {!isAuthenticated ? (
          <Card>
            <CardHeader>
              <CardTitle>{t("signInRequired")}</CardTitle>
              <CardDescription>{t("signInDescription")}</CardDescription>
            </CardHeader>
          </Card>
        ) : (
          <BalanceHero
            balanceLabel={balanceLabel}
            amount={balanceAmount}
            pending={balancePending}
            unavailable={balanceUnavailable}
            error={balanceError}
            description={balanceDescription}
            topUpLabel={topUpLabel}
            browsePlansLabel={browsePlansLabel}
            onTopUp={() => scrollTo(topUpOffset.current)}
            onBrowsePlans={() => scrollTo(plansOffset.current)}
          />
        )}
        <View
          onLayout={(event) => {
            topUpOffset.current = event.nativeEvent.layout.y;
          }}
        >
          {manualPayments}
        </View>
        <View
          className="gap-3"
          onLayout={(event) => {
            plansOffset.current = event.nativeEvent.layout.y;
          }}
        >
          {providerControls}
        </View>
        <SubscriptionsCard
          subscriptions={subscriptions}
          plans={plans}
          isPending={isPending}
          readError={readError}
          t={t}
        />
        <InvoicesCard
          invoices={invoices}
          isPending={isPending}
          readError={readError}
          locale={locale}
          t={t}
        />
        <Button
          variant="outline"
          disabled={!isAuthenticated || isRefreshing}
          onPress={() => void onRefresh()}
        >
          <Text>{t("refresh")}</Text>
        </Button>
      </View>
    </ScrollView>
  );
}
