/**
 * The checkout order model.
 *
 * This mirrors `apps/web/src/features/checkout/model.ts` and the plan rules in
 * `apps/web/src/lib/billing-catalog.ts`: the link only names a plan, and its
 * price, period, and rails are read from the server catalog, so a tampered
 * query string cannot buy a plan at a price of the caller's choosing.
 */

export type CheckoutRail = "stripe" | "chargily";
export type BillingTier = "basic" | "standard" | "pro";
export type BillingInterval = "month" | "year";

export interface CheckoutPlanPrice {
  provider: CheckoutRail | "manual";
  amountMinor: number;
  currency: string;
  configured: boolean;
}

/** The slice of a catalog plan the checkout reads, after normalization. */
export interface CheckoutPlan {
  id: string;
  name: string;
  interval: string | null;
  prices: CheckoutPlanPrice[];
}

/** A card rail the checkout can start, with the amount it charges. */
export interface CheckoutRailOption {
  rail: CheckoutRail;
  amountMinor: number;
  currency: string;
}

/**
 * What the wallet can do for this order.
 *
 * The wallet settles in DZD, so its price is the plan's manual price. A
 * customer who does not hold enough sees the exact amount to transfer instead
 * of a disabled button.
 */
export interface CheckoutBalanceOption {
  balanceMinor: number;
  priceMinor: number;
  currency: "DZD";
  canPay: boolean;
  shortfallMinor: number;
}

/** Everything the checkout page needs to render one plan. */
export interface CheckoutOrder {
  planId: string;
  tier: BillingTier | null;
  interval: BillingInterval;
  /** The hosted-checkout rails that are provisioned for this plan. */
  rails: CheckoutRailOption[];
  /** Null when the catalog has no DZD price for the plan. */
  balance: CheckoutBalanceOption | null;
}

/** The category of prices a card shows: the price for one rail, if the plan has it. */
export function planPrice(
  plan: CheckoutPlan,
  provider: CheckoutRail | "manual",
): CheckoutPlanPrice | null {
  return plan.prices.find((price) => price.provider === provider) ?? null;
}

/**
 * The tier a plan belongs to.
 *
 * The catalog sells each tier twice, once monthly and once yearly, and the
 * yearly row carries a `-yearly` suffix. A plan an operator added under another
 * id is not a tier this page knows, so it is left out rather than guessed at.
 */
export function billingTierOf(planId: string): BillingTier | null {
  const tier = planId.endsWith("-yearly") ? planId.slice(0, -"-yearly".length) : planId;
  return tier === "basic" || tier === "standard" || tier === "pro" ? tier : null;
}

/** The plan a customer is checking out, with the rails and wallet state it allows. */
export function checkoutOrder(plan: CheckoutPlan, balanceMinor: number): CheckoutOrder {
  const manual = planPrice(plan, "manual");
  const priceMinor = manual?.currency === "DZD" ? manual.amountMinor : null;
  return {
    planId: plan.id,
    tier: billingTierOf(plan.id),
    interval: plan.interval === "year" ? "year" : "month",
    rails: (["stripe", "chargily"] as const).flatMap((rail) => {
      const price = planPrice(plan, rail);
      return price?.configured
        ? [{ rail, amountMinor: price.amountMinor, currency: price.currency }]
        : [];
    }),
    balance:
      priceMinor === null
        ? null
        : {
            balanceMinor,
            priceMinor,
            currency: "DZD",
            canPay: balanceMinor >= priceMinor,
            shortfallMinor: Math.max(0, priceMinor - balanceMinor),
          },
  };
}

/** The pricing translation key that names a tier (parity with the web model). */
export function tierNameKey(
  tier: BillingTier | null,
): "tierBasicName" | "tierStandardName" | "tierProName" {
  if (tier === "basic") return "tierBasicName";
  if (tier === "standard") return "tierStandardName";
  return "tierProName";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toCheckoutPrice(value: unknown): CheckoutPlanPrice | null {
  if (!isRecord(value)) return null;
  const provider = value.provider;
  if (provider !== "stripe" && provider !== "chargily" && provider !== "manual") return null;
  if (
    typeof value.amountMinor !== "number" ||
    !Number.isSafeInteger(value.amountMinor) ||
    value.amountMinor < 0 ||
    typeof value.currency !== "string" ||
    value.currency.length !== 3
  )
    return null;
  return {
    provider,
    amountMinor: value.amountMinor,
    currency: value.currency.toUpperCase(),
    configured: value.configured === true,
  };
}

/** Read one catalog plan, dropping rows a checkout screen cannot render. */
export function normalizeCheckoutPlan(value: unknown): CheckoutPlan | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === "string" ? value.id : null;
  if (!id || typeof value.name !== "string" || value.name.length === 0) return null;
  const prices = Array.isArray(value.prices)
    ? value.prices.flatMap((entry) => {
        const price = toCheckoutPrice(entry);
        return price ? [price] : [];
      })
    : [];
  return {
    id,
    name: value.name,
    interval: typeof value.interval === "string" ? value.interval : null,
    prices,
  };
}

/** Read the sellable catalog, dropping rows a screen cannot render. */
export function normalizeCheckoutPlans(value: unknown): CheckoutPlan[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const plan = normalizeCheckoutPlan(entry);
    return plan ? [plan] : [];
  });
}

/**
 * What `?checkout=` on the checkout route means.
 *
 * The provider return URLs land here with `success`, `cancel`, or `return`;
 * a balance purchase lands with `success` and `rail=balance`.
 */
export type CheckoutReturn =
  | { kind: "success"; byBalance: boolean }
  | { kind: "cancelled" }
  | { kind: "returned" }
  | null;

export function parseCheckoutReturn(
  checkout: string | undefined,
  rail: string | undefined,
): CheckoutReturn {
  if (checkout === "success") return { kind: "success", byBalance: rail === "balance" };
  if (checkout === "cancel") return { kind: "cancelled" };
  if (checkout === "return") return { kind: "returned" };
  return null;
}
