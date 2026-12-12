import { describe, expect, it } from "bun:test";
import {
  billingTierOf,
  checkoutOrder,
  normalizeCheckoutPlan,
  normalizeCheckoutPlans,
  parseCheckoutReturn,
  tierNameKey,
  type CheckoutPlan,
} from "../src/features/checkout/model";

/**
 * The mobile checkout order rules, mirroring the web model in
 * `apps/web/src/features/checkout/model.ts`: the link only names a plan, and
 * the price, period, rails, and wallet state are resolved from the catalog.
 */
function plan(overrides: Partial<CheckoutPlan> = {}): CheckoutPlan {
  return {
    id: "pro",
    name: "Pro",
    interval: "month",
    prices: [
      { provider: "manual", amountMinor: 300_000, currency: "DZD", configured: true },
      { provider: "chargily", amountMinor: 300_000, currency: "DZD", configured: true },
      { provider: "stripe", amountMinor: 1_500, currency: "USD", configured: true },
    ],
    ...overrides,
  };
}

describe("checkoutOrder", () => {
  it("lists only the provisioned card rails, with their own amounts", () => {
    const order = checkoutOrder(plan(), 0);
    expect(order.rails).toEqual([
      { rail: "stripe", amountMinor: 1_500, currency: "USD" },
      { rail: "chargily", amountMinor: 300_000, currency: "DZD" },
    ]);
  });

  it("drops a rail whose price is not configured", () => {
    const order = checkoutOrder(
      plan({
        prices: [
          { provider: "manual", amountMinor: 300_000, currency: "DZD", configured: true },
          { provider: "stripe", amountMinor: 1_500, currency: "USD", configured: false },
        ],
      }),
      0,
    );
    expect(order.rails).toEqual([]);
  });

  it("reads the period from the plan row, not its id", () => {
    expect(checkoutOrder(plan({ interval: "year" }), 0).interval).toBe("year");
    expect(checkoutOrder(plan({ interval: null }), 0).interval).toBe("month");
    expect(checkoutOrder(plan({ interval: "month" }), 0).interval).toBe("month");
  });

  it("settles the wallet in the manual DZD price", () => {
    expect(checkoutOrder(plan(), 300_000).balance).toEqual({
      balanceMinor: 300_000,
      priceMinor: 300_000,
      currency: "DZD",
      canPay: true,
      shortfallMinor: 0,
    });
  });

  it("names the exact shortfall instead of a disabled button state", () => {
    const balance = checkoutOrder(plan(), 120_000).balance;
    expect(balance?.canPay).toBe(false);
    expect(balance?.shortfallMinor).toBe(180_000);
  });

  it("has no balance option when the catalog has no DZD price", () => {
    const order = checkoutOrder(
      plan({
        prices: [{ provider: "stripe", amountMinor: 1_500, currency: "USD", configured: true }],
      }),
      500_000,
    );
    expect(order.balance).toBeNull();
  });

  it("ignores a non-DZD manual price for the wallet", () => {
    const order = checkoutOrder(
      plan({
        prices: [{ provider: "manual", amountMinor: 1_500, currency: "USD", configured: true }],
      }),
      500_000,
    );
    expect(order.balance).toBeNull();
  });
});

describe("billingTierOf and tierNameKey", () => {
  it("resolves monthly and yearly rows of a tier", () => {
    expect(billingTierOf("basic")).toBe("basic");
    expect(billingTierOf("pro-yearly")).toBe("pro");
    expect(billingTierOf("enterprise")).toBeNull();
    expect(billingTierOf("pro-monthly")).toBeNull();
  });

  it("names each tier with its pricing key, defaulting unknown tiers to pro", () => {
    expect(tierNameKey("basic")).toBe("tierBasicName");
    expect(tierNameKey("standard")).toBe("tierStandardName");
    expect(tierNameKey("pro")).toBe("tierProName");
    expect(tierNameKey(null)).toBe("tierProName");
  });
});

describe("normalizeCheckoutPlan", () => {
  it("keeps the interval and the configured flag the checkout needs", () => {
    const normalized = normalizeCheckoutPlan({
      id: "pro-yearly",
      name: "Pro",
      interval: "year",
      prices: [{ provider: "stripe", amountMinor: 15_000, currency: "usd", configured: true }],
    });
    expect(normalized).toEqual({
      id: "pro-yearly",
      name: "Pro",
      interval: "year",
      prices: [{ provider: "stripe", amountMinor: 15_000, currency: "USD", configured: true }],
    });
  });

  it("drops prices a screen cannot render and plans without identity", () => {
    expect(
      normalizeCheckoutPlan({
        id: "pro",
        name: "Pro",
        prices: [
          { provider: "stripe", amountMinor: -1, currency: "USD", configured: true },
          { provider: "stripe", amountMinor: 1.5, currency: "USD", configured: true },
          { provider: "paypal", amountMinor: 100, currency: "USD", configured: true },
          "nope",
        ],
      })?.prices,
    ).toEqual([]);
    expect(normalizeCheckoutPlan({ name: "Pro" })).toBeNull();
    expect(normalizeCheckoutPlan(null)).toBeNull();
    expect(normalizeCheckoutPlans("nope")).toEqual([]);
  });
});

describe("parseCheckoutReturn", () => {
  it("reads the provider outcomes the return URL carries", () => {
    expect(parseCheckoutReturn("success", "stripe")).toEqual({ kind: "success", byBalance: false });
    expect(parseCheckoutReturn("success", "balance")).toEqual({ kind: "success", byBalance: true });
    expect(parseCheckoutReturn("cancel", "stripe")).toEqual({ kind: "cancelled" });
    expect(parseCheckoutReturn("return", undefined)).toEqual({ kind: "returned" });
    expect(parseCheckoutReturn(undefined, undefined)).toBeNull();
    expect(parseCheckoutReturn("bogus", undefined)).toBeNull();
  });
});
