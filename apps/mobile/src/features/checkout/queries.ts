import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { orpc } from "@/lib/orpc";
import { useManualSummaryQuery } from "@/features/manual-payments/queries";
import {
  checkoutOrder,
  normalizeCheckoutPlans,
  type CheckoutOrder,
  type CheckoutPlan,
} from "./model";

/**
 * Checkout reads.
 *
 * The page resolves the same facts the web page resolves server-side: the
 * catalog (from the billing subscriptions payload, normalized with the
 * interval and price-configuration flags the checkout screens need) and the
 * wallet balance the manual summary already exposes.
 */
export function useCheckoutPlansQuery(enabled: boolean) {
  return useQuery(orpc.billing.subscriptions.queryOptions({ enabled }));
}

/**
 * Whether the signed-in session user's email is verified.
 *
 * The `/me` payload does not carry the flag, so it is read from the Better
 * Auth session user. Only an explicit `false` blocks checkout: an absent flag
 * falls through to the server, which enforces verification itself.
 */
export function useCheckoutIdentity() {
  const { user, isAuthenticated, isPending } = useAuth();
  const emailVerified =
    user !== null && typeof user === "object" && "emailVerified" in user
      ? Reflect.get(user, "emailVerified") === true
      : null;
  return {
    isAuthenticated,
    isPending,
    /** True only when the session says the email is not verified. */
    isUnverified: isAuthenticated && emailVerified === false,
  };
}

export interface CheckoutData {
  /** The order for `planId`, or null once the catalog loaded without it. */
  order: CheckoutOrder | null;
  plan: CheckoutPlan | null;
  /** True while the catalog or the balance is still loading for a signed-in user. */
  isPending: boolean;
  /** The catalog or balance read failed; the order cannot be trusted. */
  readError: boolean;
  refresh(): void;
}

export function useCheckoutData(planId: string): CheckoutData {
  const { isAuthenticated, isPending: identityPending } = useCheckoutIdentity();
  const plansQuery = useCheckoutPlansQuery(isAuthenticated);
  const balanceQuery = useManualSummaryQuery(isAuthenticated);

  const plans = normalizeCheckoutPlans(plansQuery.data?.plans ?? []);
  const plan = plans.find((entry) => entry.id === planId) ?? null;
  const balanceMinor = balanceQuery.data?.balanceMinor;
  const order = plan && balanceMinor !== undefined ? checkoutOrder(plan, balanceMinor) : null;

  const refresh = (): void => {
    if (!isAuthenticated) return;
    void plansQuery.refetch();
    void balanceQuery.refetch();
  };

  return {
    order,
    plan,
    isPending:
      identityPending || (isAuthenticated && (plansQuery.isPending || balanceQuery.isPending)),
    readError: Boolean(plansQuery.error || balanceQuery.error),
    refresh,
  };
}
