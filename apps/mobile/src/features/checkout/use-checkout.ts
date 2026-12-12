import * as React from "react";
import { useAuthOwnedMutation } from "@/hooks/use-auth-owned-mutation";
import type { CheckoutOrder, CheckoutRail } from "./model";
import {
  newCheckoutRequestKey,
  payWithBalancePurchase,
  startRailCheckout,
  type PayWithBalanceInput,
  type StartCheckoutInput,
} from "./mutations";

/** Why the last attempt did not complete, in the customer's words. */
export type CheckoutFailure =
  | "railUnavailable"
  | "checkoutFailed"
  | "balanceShort"
  | "balanceUnavailable";

export interface CheckoutState {
  start(rail: CheckoutRail): Promise<void>;
  payWithBalance(): Promise<void>;
  failure: CheckoutFailure | null;
  pendingRail: CheckoutRail | "balance" | null;
}

/**
 * Checkout workflow.
 *
 * One attempt is in flight at a time. The balance replay key is created before
 * the first submit and kept until it succeeds, so a retry after a dropped
 * response settles the same purchase instead of starting another one. This
 * mirrors `useCheckout` on the web, with the hosted-rail URL opened in the
 * in-app browser (the billing feature's pattern) instead of a navigation.
 */
export function useCheckout(
  order: CheckoutOrder,
  callbacks: { onBalanceSuccess(): void; onSettled(): void },
): CheckoutState {
  const checkout = useAuthOwnedMutation<
    StartCheckoutInput,
    Awaited<ReturnType<typeof startRailCheckout>>
  >((input, isCurrent) => startRailCheckout(input, isCurrent));
  const wallet = useAuthOwnedMutation<
    PayWithBalanceInput,
    Awaited<ReturnType<typeof payWithBalancePurchase>>
  >((input) => payWithBalancePurchase(input));
  const [failure, setFailure] = React.useState<CheckoutFailure | null>(null);
  const busy = React.useRef(false);
  const balanceKey = React.useRef<string | null>(null);
  const callbacksRef = React.useRef(callbacks);
  React.useEffect(() => {
    callbacksRef.current = callbacks;
  });

  const start = React.useCallback(
    async (rail: CheckoutRail): Promise<void> => {
      if (busy.current) return;
      busy.current = true;
      setFailure(null);
      try {
        const result = await checkout.run({
          rail,
          planId: order.planId,
          requestKey: newCheckoutRequestKey(),
        });
        if (result.status === "success" && result.isCurrent()) {
          if ("failure" in result.data) {
            setFailure(
              result.data.failure === "RAIL_UNAVAILABLE" ? "railUnavailable" : "checkoutFailed",
            );
          } else {
            callbacksRef.current.onSettled();
          }
        } else if (result.status === "error" && result.isCurrent()) {
          setFailure("checkoutFailed");
        }
      } finally {
        busy.current = false;
      }
    },
    [checkout, order.planId],
  );

  const payWithBalance = React.useCallback(async (): Promise<void> => {
    if (busy.current || !order.balance?.canPay) return;
    busy.current = true;
    setFailure(null);
    balanceKey.current ??= newCheckoutRequestKey();
    try {
      const result = await wallet.run({
        planId: order.planId,
        requestKey: balanceKey.current,
      });
      if (result.status === "success" && result.isCurrent()) {
        if ("periodEnd" in result.data) {
          balanceKey.current = null;
          callbacksRef.current.onBalanceSuccess();
          callbacksRef.current.onSettled();
          return;
        }
        setFailure(
          result.data.failure === "INSUFFICIENT_FUNDS"
            ? "balanceShort"
            : result.data.failure === "PLAN_UNAVAILABLE"
              ? "balanceUnavailable"
              : "checkoutFailed",
        );
      } else if (result.status === "error" && result.isCurrent()) {
        setFailure("checkoutFailed");
      }
    } finally {
      busy.current = false;
    }
  }, [order.balance?.canPay, order.planId, wallet]);

  const pending: CheckoutRail | "balance" | null = wallet.isPending
    ? "balance"
    : checkout.isPending
      ? (checkout.variables?.rail ?? null)
      : null;

  return { start, payWithBalance, failure, pendingRail: pending };
}
