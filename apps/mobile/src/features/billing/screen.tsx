import * as React from "react";
import { View } from "react-native";
import { BillingView } from "./components/billing-view";
import { BillingSkeleton } from "./components/billing-skeleton";
import { ProviderSection } from "./provider-section";
import { useBillingSnapshot } from "./use-billing-snapshot";
import { useBillingActions } from "./use-billing-actions";
import { useBillingPlanSelection } from "./use-billing-plan";
import { useBillingReturn } from "./use-billing-return";
import { ManualMobilePayments } from "@/features/manual-payments/screen";
import { useManualPayments } from "@/features/manual-payments/use-manual-payments";
import { formatBillingBalanceAmount } from "@/lib/billing-money";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

/**
 * The single mobile billing destination.
 *
 * This is the former wallet and billing screens consolidated: the balance
 * hero leads, then the transfer top-up, the provider rails, subscriptions,
 * and invoices on the same stacked mobile cards. The embedded manual panel
 * hides its own balance copy because the hero already shows that number.
 */
export function BillingScreen(): React.JSX.Element {
  const t = useTranslations("billing");
  const walletT = useTranslations("wallet");
  const locale = usePlatformI18n().locale;
  const snapshot = useBillingSnapshot();
  const payments = useManualPayments();
  const actions = useBillingActions(snapshot.refresh);
  const planSelection = useBillingPlanSelection(snapshot.plans);
  const returnBanner = useBillingReturn(snapshot.refresh);
  const balanceMinor = payments.summary.data?.balanceMinor;
  function refresh(): void {
    snapshot.refresh();
    payments.refresh();
  }
  // First load only: a refresh keeps the current snapshot on screen.
  if (snapshot.isPending) return <BillingSkeleton />;
  return (
    <View className="flex-1">
      {returnBanner ? (
        <View className="px-5 pt-5">
          <Alert accessibilityRole="alert">
            <AlertTitle>{returnBanner.title}</AlertTitle>
            <AlertDescription>{returnBanner.description}</AlertDescription>
          </Alert>
        </View>
      ) : null}
      <View className="flex-1">
        <BillingView
          {...snapshot}
          plans={snapshot.plans}
          locale={locale}
          onRefresh={refresh}
          actionError={actions.error ? t("checkoutError") : null}
          balanceAmount={
            balanceMinor === undefined ? null : formatBillingBalanceAmount(balanceMinor, locale)
          }
          balancePending={payments.summary.isPending}
          balanceError={Boolean(payments.summary.error)}
          balanceLabel={walletT("balanceLabel")}
          balanceDescription={walletT("balanceDescription")}
          balanceUnavailable={walletT("dataUnavailable")}
          topUpLabel={walletT("topUp")}
          browsePlansLabel={walletT("browsePlans")}
          providerControls={
            <ProviderSection
              snapshot={snapshot}
              actions={actions}
              planSelection={planSelection}
              t={t}
            />
          }
          manualPayments={<ManualMobilePayments showBalance={false} />}
          t={t}
        />
      </View>
    </View>
  );
}
