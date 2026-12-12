import type * as React from "react";
import { View } from "react-native";
import { Link } from "expo-router";
import { CheckCircle2, XCircle, RotateCcw } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import type { CheckoutReturn } from "../model";

/**
 * What the customer sees after leaving a payment rail.
 *
 * A card checkout confirms at the provider, so success means the payment was
 * submitted, not that access is already granted. A balance purchase completes
 * here, so its copy says the plan is active. Mirrors the web return page,
 * with the portal `return` outcome added for the billing deep link.
 */
export function CheckoutReturnView({
  outcome,
}: {
  outcome: NonNullable<CheckoutReturn>;
}): React.JSX.Element {
  const t = useTranslations("checkout");
  const bt = useTranslations("billing");
  const primaryColor = useResolveClassNames("text-primary").color;
  const mutedColor = useResolveClassNames("text-muted-foreground").color;
  const succeeded = outcome.kind === "success";
  const byBalance = succeeded && outcome.byBalance;
  return (
    <Card>
      <CardHeader className="items-start gap-3">
        <View
          className={`size-11 items-center justify-center rounded-full ${
            succeeded ? "bg-primary/10" : "bg-muted"
          }`}
        >
          {succeeded ? (
            <CheckCircle2 size={20} strokeWidth={2} color={primaryColor} />
          ) : outcome.kind === "returned" ? (
            <RotateCcw size={20} strokeWidth={2} color={mutedColor} />
          ) : (
            <XCircle size={20} strokeWidth={2} color={mutedColor} />
          )}
        </View>
        <CardTitle className="text-xl">
          {succeeded
            ? byBalance
              ? t("successBalanceTitle")
              : t("successTitle")
            : outcome.kind === "returned"
              ? bt("checkoutReturnTitle")
              : t("cancelTitle")}
        </CardTitle>
        <CardDescription>
          {succeeded
            ? byBalance
              ? t("successBalanceDescription")
              : t("successDescription")
            : outcome.kind === "returned"
              ? bt("checkoutReturnDescription")
              : t("cancelDescription")}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex-row flex-wrap gap-3">
        <Link href={succeeded ? "/agent" : "/billing"} asChild>
          <Button>
            <Text>{succeeded ? t("startChatting") : t("backToPricing")}</Text>
          </Button>
        </Link>
        {succeeded ? (
          <Link href="/billing" asChild>
            <Button variant="outline">
              <Text>{t("viewBilling")}</Text>
            </Button>
          </Link>
        ) : null}
      </CardContent>
    </Card>
  );
}
