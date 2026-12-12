import * as React from "react";
import { ScrollView, View } from "react-native";
import { Link, useLocalSearchParams, useRouter } from "expo-router";
import { Check } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import { parseCheckoutReturn } from "./model";
import { useCheckoutData, useCheckoutIdentity } from "./queries";
import { useCheckout } from "./use-checkout";
import { useCheckoutReturnRefresh } from "./use-checkout-return";
import { CheckoutOrderSummary } from "./components/order-summary";
import { CheckoutPaymentOptions } from "./components/payment-options";
import { CheckoutReturnView } from "./components/return-view";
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
  const checkColor = useResolveClassNames("text-primary").color;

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
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled">
        <View className="w-full max-w-[960px] self-center gap-6 p-5">
          <CheckoutReturnView outcome={outcome} />
        </View>
      </ScrollView>
    );
  }

  if (identity.isPending || (identity.isAuthenticated && data.isPending)) {
    return <CheckoutSkeleton />;
  }

  if (!identity.isAuthenticated) {
    return (
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled">
        <View className="w-full max-w-[960px] self-center gap-6 p-5">
          <CheckoutHeader />
          <Card>
            <CardHeader>
              <CardTitle>{bt("signInRequired")}</CardTitle>
              <CardDescription>{bt("signInDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
              <Link href="/auth/sign-in" asChild>
                <Button>
                  <Text>{wt("signIn")}</Text>
                </Button>
              </Link>
            </CardContent>
          </Card>
        </View>
      </ScrollView>
    );
  }

  if (identity.isUnverified) {
    return (
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled">
        <View className="w-full max-w-[960px] self-center gap-6 p-5">
          <CheckoutHeader />
          <Card>
            <CardHeader>
              <CardTitle>{at("emailFlow.verifyEmail.title")}</CardTitle>
              <CardDescription>{at("emailFlow.verifyEmail.description")}</CardDescription>
            </CardHeader>
            <CardContent>
              <Link href="/auth/verify-email" asChild>
                <Button>
                  <Text>{at("signIn.verifyEmail")}</Text>
                </Button>
              </Link>
            </CardContent>
          </Card>
        </View>
      </ScrollView>
    );
  }

  if (data.readError) {
    return (
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled">
        <View className="w-full max-w-[960px] self-center gap-6 p-5">
          <CheckoutHeader />
          <Alert variant="destructive" accessibilityRole="alert">
            <AlertDescription>{bt("dataUnavailable")}</AlertDescription>
          </Alert>
          <Button variant="outline" onPress={() => data.refresh()}>
            <Text>{bt("refresh")}</Text>
          </Button>
        </View>
      </ScrollView>
    );
  }

  if (!data.plan || !data.order) {
    return (
      <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled">
        <View className="w-full max-w-[960px] self-center gap-6 p-5">
          <CheckoutHeader />
          <Card>
            <CardHeader>
              <CardTitle>{t("title")}</CardTitle>
              <CardDescription>{t("description")}</CardDescription>
            </CardHeader>
            <CardContent>
              <Link href="/pricing" asChild>
                <Button variant="outline">
                  <Text>{t("backToPricing")}</Text>
                </Button>
              </Link>
            </CardContent>
          </Card>
        </View>
      </ScrollView>
    );
  }

  return (
    <ScrollView className="flex-1 bg-background" keyboardShouldPersistTaps="handled">
      <View className="w-full max-w-[960px] self-center gap-8 px-5 py-8">
        <CheckoutHeader />
        <CheckoutPaymentOptions order={data.order} state={state} />
        <CheckoutOrderSummary order={data.order} planName={data.plan.name} />
        <View className="gap-2 rounded-lg border border-border bg-card p-5">
          <View className="flex-row items-start gap-2">
            <Check size={16} strokeWidth={2} color={checkColor} />
            <Text className="text-sm">{t("includedAssistant")}</Text>
          </View>
          <View className="flex-row items-start gap-2">
            <Check size={16} strokeWidth={2} color={checkColor} />
            <Text className="text-sm">{t("includedCancel")}</Text>
          </View>
        </View>
        <Link href="/pricing" asChild>
          <Button variant="link" className="self-start px-0">
            <Text>{t("backToPricing")}</Text>
          </Button>
        </Link>
      </View>
    </ScrollView>
  );
}

function CheckoutHeader(): React.JSX.Element {
  const t = useTranslations("checkout");
  return (
    <View className="gap-2">
      <Text className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
        {t("eyebrow")}
      </Text>
      <Text accessibilityRole="header" className="text-2xl font-semibold tracking-tight">
        {t("title")}
      </Text>
      <Text className="max-w-[65ch] text-sm leading-6 text-muted-foreground">
        {t("description")}
      </Text>
    </View>
  );
}
