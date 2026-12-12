import type * as React from "react";
import { View } from "react-native";
import { Link } from "expo-router";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import type { CheckoutOrder } from "../model";
import type { CheckoutFailure, CheckoutState } from "../use-checkout";
import { CheckoutBalanceOption } from "./balance-option";
import { CheckoutRailOptions } from "./rail-options";

function failureMessage(
  failure: CheckoutFailure,
): Parameters<ReturnType<typeof useTranslations<"checkout">>>[0] {
  if (failure === "railUnavailable") return "railUnavailable";
  if (failure === "balanceShort") return "balanceShort";
  if (failure === "balanceUnavailable") return "balanceUnavailable";
  return "checkoutFailed";
}

/** Every way this order can be paid, in the order a customer should read them. */
export function CheckoutPaymentOptions({
  order,
  state,
}: {
  order: CheckoutOrder;
  state: CheckoutState;
}): React.JSX.Element {
  const t = useTranslations("checkout");
  return (
    <View className="gap-6">
      {state.failure ? (
        <Alert variant="destructive" accessibilityRole="alert">
          <AlertDescription>{t(failureMessage(state.failure))}</AlertDescription>
        </Alert>
      ) : null}
      {order.balance ? (
        <CheckoutBalanceOption
          balance={order.balance}
          pending={state.pendingRail === "balance"}
          anyPending={state.pendingRail !== null}
          onPay={() => void state.payWithBalance()}
        />
      ) : null}
      <CheckoutRailOptions
        rails={order.rails}
        pendingRail={state.pendingRail}
        onStart={(rail) => void state.start(rail)}
      />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("payByTransfer")}</CardTitle>
          <CardDescription>{t("payByTransferDescription")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Link href="/billing" asChild>
            <Button variant="link" className="self-start px-0">
              <Text>{t("goToTopup")}</Text>
            </Button>
          </Link>
        </CardContent>
      </Card>
    </View>
  );
}
