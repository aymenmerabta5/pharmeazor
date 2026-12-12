import * as React from "react";
import { Link, useLocalSearchParams, useRouter } from "expo-router";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import { parseCheckoutReturn } from "./model";
import { useCheckoutData, useCheckoutIdentity } from "./queries";
import { useCheckout } from "./use-checkout";
import { useCheckoutReturnRefresh } from "./use-checkout-return";
import { CheckoutIncluded } from "./components/checkout-included";
import { CheckoutOrderSummary } from "./components/order-summary";
import { CheckoutPaymentOptions } from "./components/payment-options";
import { CheckoutPrompt } from "./components/checkout-prompt";
import { CheckoutReturnView } from "./components/return-view";
import { CheckoutShell } from "./components/checkout-shell";
import { CheckoutSkeleton } from "./components/skeletons";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * The checkout screen.
 *
 * The link only names a plan; the order is resolved from the catalog, exactly
 * as the web page resolves it server-side. Signed-out and unverified visitors
 * get the prompts the web page redirects to, as screens. A provider return
 * (`?checkout=success|cancel|return`) renders its confirmation here and
 * refreshes the billing snapshot.
 */
export function CheckoutScreen(): React.JSX.Element {
  const params = useLocalSearchParams<{
    plan?: string | string[];
    checkout?: string | string[];
    rail?: string | string[];
  }>();
  const planId = first(params.plan) ?? "";
  const outcome = parseCheckoutReturn(first(params.checkout), first(params.rail));
  const t = useTranslations("checkout");
  const bt = useTranslations("billing");
  const wt = useTranslations("wallet");
  const at = useTranslations("auth");
  const router = useRouter();
  const identity = useCheckoutIdentity();
  const data = useCheckoutData(planId);

  const refreshOnSettled = useCheckoutReturnRefresh(data.refresh, outcome);

  const state = useCheckout(
    data.order ?? { planId, tier: null, interval: "month", rails: [], balance: null },
    {
      onBalanceSuccess: () => {
        router.replace({
          pathname: "/checkout",
          params: { plan: planId, checkout: "success", rail: "balance" },
        });
      },
      onSettled: refreshOnSettled,
    },
  );

  if (outcome) {
    return (
      <CheckoutShell showHeader={false}>
        <CheckoutReturnView outcome={outcome} />
      </CheckoutShell>
    );
  }

  if (identity.isPending || (identity.isAuthenticated && data.isPending)) {
    return <CheckoutSkeleton />;
  }

  if (!identity.isAuthenticated) {
    return (
      <CheckoutShell>
        <CheckoutPrompt
          title={bt("signInRequired")}
          description={bt("signInDescription")}
          href="/auth/sign-in"
          label={wt("signIn")}
        />
      </CheckoutShell>
    );
  }

  if (identity.isUnverified) {
    return (
      <CheckoutShell>
        <CheckoutPrompt
          title={at("emailFlow.verifyEmail.title")}
          description={at("emailFlow.verifyEmail.description")}
          href="/auth/verify-email"
          label={at("signIn.verifyEmail")}
        />
      </CheckoutShell>
    );
  }

  if (data.readError) {
    return (
      <CheckoutShell>
        <Alert variant="destructive" accessibilityRole="alert">
          <AlertDescription>{bt("dataUnavailable")}</AlertDescription>
        </Alert>
        <Button variant="outline" onPress={() => data.refresh()}>
          <Text>{bt("refresh")}</Text>
        </Button>
      </CheckoutShell>
    );
  }

  if (!data.plan || !data.order) {
    return (
      <CheckoutShell>
        <CheckoutPrompt
          title={t("title")}
          description={t("description")}
          href="/pricing"
          label={t("backToPricing")}
          outline
        />
      </CheckoutShell>
    );
  }

  return (
    <CheckoutShell spacious>
      <CheckoutPaymentOptions order={data.order} state={state} />
      <CheckoutOrderSummary order={data.order} planName={data.plan.name} />
      <CheckoutIncluded />
      <Link href="/pricing" asChild>
        <Button variant="link" className="self-start px-0">
          <Text>{t("backToPricing")}</Text>
        </Button>
      </Link>
    </CheckoutShell>
  );
}
