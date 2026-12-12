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
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

export function BillingScreen(): React.JSX.Element {
  const t = useTranslations("billing");
  const locale = usePlatformI18n().locale;
  const snapshot = useBillingSnapshot();
  const actions = useBillingActions(snapshot.refresh);
  const planSelection = useBillingPlanSelection(snapshot.plans);
  const returnBanner = useBillingReturn(snapshot.refresh);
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
          locale={locale}
          onRefresh={snapshot.refresh}
          actionError={actions.error ? t("checkoutError") : null}
          providerControls={
            <ProviderSection
              snapshot={snapshot}
              actions={actions}
              planSelection={planSelection}
              t={t}
            />
          }
          manualPayments={<ManualMobilePayments />}
          t={t}
        />
      </View>
    </View>
  );
}
