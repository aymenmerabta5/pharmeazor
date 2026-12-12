import { describe, expect, it } from "bun:test";

import {
  billingTierOfferings,
  billingTierOf,
  formatPricingPrice,
  headlinePrice,
  isCurrentTier,
  isYearlyPlan,
  liveCurrentPlanIds,
  normalizePricingPlans,
  pricingAction,
  type PricingCatalogPlan,
} from "../src/features/pricing/model";

/**
 * The pricing model is the phone's copy of the web billing catalog rules:
 * rows a screen cannot render are dropped, the period comes from the plan
 * row, and the card action never promises a checkout the catalog refused.
 */

function plan(overrides: Partial<PricingCatalogPlan> = {}): PricingCatalogPlan {
  return {
    id: "basic",
    name: "Basic",
    description: null,
    tier: 1,
    interval: "month",
    intervalCount: 1,
    prices: [{ provider: "manual", amountMinor: 150000, currency: "DZD", configured: true }],
    ...overrides,
  };
}

describe("normalizePricingPlans", () => {
  it("keeps well-formed rows and uppercases the currency", () => {
    const plans = normalizePricingPlans([
      {
        id: "basic",
        name: "Basic",
        tier: 1,
        interval: "month",
        prices: [{ provider: "manual", amountMinor: 150000, currency: "dzd", configured: true }],
      },
    ]);
    expect(plans).toHaveLength(1);
    expect(plans[0]?.prices[0]).toEqual({
      provider: "manual",
      amountMinor: 150000,
      currency: "DZD",
      configured: true,
    });
    expect(plans[0]?.intervalCount).toBe(1);
  });

  it("drops rows a screen cannot render", () => {
    const plans = normalizePricingPlans([
      null,
      "basic",
      { name: "No id" },
      { id: "x", name: "" },
      {
        id: "y",
        name: "Bad prices",
        prices: [
          { provider: "other", amountMinor: 100, currency: "DZD" },
          { provider: "stripe", amountMinor: -1, currency: "DZD" },
          { provider: "stripe", amountMinor: 10.5, currency: "DZD" },
          { provider: "stripe", amountMinor: 100, currency: "DZ" },
          null,
        ],
      },
    ]);
    expect(plans.map((entry) => entry.id)).toEqual(["y"]);
    expect(plans[0]?.prices).toEqual([]);
  });

  it("sorts by tier then id and clamps the interval count", () => {
    const plans = normalizePricingPlans([
      { id: "pro", name: "Pro", tier: 3, intervalCount: 0 },
      { id: "basic-yearly", name: "Basic yearly", tier: 1, intervalCount: 3 },
      { id: "basic", name: "Basic", tier: 1 },
    ]);
    expect(plans.map((entry) => entry.id)).toEqual(["basic", "basic-yearly", "pro"]);
    expect(plans[1]?.intervalCount).toBe(3);
    expect(plans[2]?.intervalCount).toBe(1);
  });

  it("returns nothing for a non-array catalog", () => {
    expect(normalizePricingPlans(undefined)).toEqual([]);
    expect(normalizePricingPlans({})).toEqual([]);
  });
});

describe("billingTierOf", () => {
  it("reads the tier from the id, with or without the yearly suffix", () => {
    expect(billingTierOf("basic")).toBe("basic");
    expect(billingTierOf("standard-yearly")).toBe("standard");
    expect(billingTierOf("pro")).toBe("pro");
  });

  it("leaves ids the page does not sell out", () => {
    expect(billingTierOf("enterprise")).toBeNull();
    expect(billingTierOf("basic-monthly")).toBeNull();
    expect(billingTierOf("")).toBeNull();
  });
});

describe("billingTierOfferings", () => {
  it("groups each tier into its monthly and yearly rows by the interval field", () => {
    const offerings = billingTierOfferings([
      plan({ id: "basic" }),
      plan({ id: "basic-yearly", interval: "year", intervalCount: 12 }),
      plan({ id: "pro-yearly", interval: "year", intervalCount: 12 }),
      plan({ id: "enterprise", interval: "month" }),
      plan({ id: "standard", interval: "week" }),
    ]);
    expect(offerings.map((offering) => offering.tier)).toEqual(["basic", "standard", "pro"]);
    expect(offerings[0]?.monthly?.id).toBe("basic");
    expect(offerings[0]?.yearly?.id).toBe("basic-yearly");
    expect(offerings[1]?.monthly).toBeNull();
    expect(offerings[2]?.monthly).toBeNull();
    expect(offerings[2]?.yearly?.id).toBe("pro-yearly");
  });

  it("keeps the first row when a tier is sold twice for one period", () => {
    const offerings = billingTierOfferings([
      plan({ id: "basic" }),
      plan({ id: "basic", name: "Basic duplicate" }),
    ]);
    expect(offerings[0]?.monthly?.name).toBe("Basic");
  });

  it("reports the yearly row from its interval, not its id", () => {
    expect(isYearlyPlan(plan({ interval: "year" }))).toBe(true);
    expect(isYearlyPlan(plan({ interval: "month" }))).toBe(false);
    expect(isYearlyPlan(plan({ interval: null }))).toBe(false);
  });
});

describe("headlinePrice", () => {
  it("prefers the manual rail, which quotes in dinars", () => {
    const entry = plan({
      prices: [
        { provider: "stripe", amountMinor: 999, currency: "EUR", configured: true },
        { provider: "manual", amountMinor: 150000, currency: "DZD", configured: true },
      ],
    });
    expect(headlinePrice(entry)?.provider).toBe("manual");
  });

  it("falls back to the first quoted price, and to nothing", () => {
    expect(headlinePrice(plan({ prices: [] }))).toBeNull();
    expect(
      headlinePrice(
        plan({
          prices: [{ provider: "stripe", amountMinor: 999, currency: "EUR", configured: true }],
        }),
      )?.provider,
    ).toBe("stripe");
  });
});

describe("formatPricingPrice", () => {
  it("formats two-decimal currencies with their code", () => {
    expect(formatPricingPrice(150050, "DZD", "en")).toContain("1,500.50");
    expect(formatPricingPrice(150050, "DZD", "en")).toContain("DZD");
  });

  it("formats zero-decimal currencies without fraction digits", () => {
    expect(formatPricingPrice(1200, "JPY", "en")).toContain("1,200");
    expect(formatPricingPrice(1200, "JPY", "en")).not.toContain(".");
  });

  it("renders an em dash for amounts or currencies it cannot quote", () => {
    expect(formatPricingPrice(-1, "DZD")).toBe("—");
    expect(formatPricingPrice(10.5, "DZD")).toBe("—");
    expect(formatPricingPrice(100, "XXX")).toBe("—");
  });
});

describe("liveCurrentPlanIds", () => {
  const now = Date.parse("2026-06-01T00:00:00Z");

  it("keeps only live subscriptions whose period has not run out", () => {
    const ids = liveCurrentPlanIds(
      [
        { planId: "basic", status: "active", currentPeriodEnd: "2026-07-01T00:00:00Z" },
        { planId: "pro", status: "trialing", currentPeriodEnd: "2026-06-15T00:00:00Z" },
        { planId: "standard", status: "on_trial", currentPeriodEnd: "2026-06-02T00:00:00Z" },
        { planId: "basic-yearly", status: "active", currentPeriodEnd: "2026-05-01T00:00:00Z" },
        { planId: "pro-yearly", status: "canceled", currentPeriodEnd: "2026-07-01T00:00:00Z" },
        { planId: "", status: "active", currentPeriodEnd: "2026-07-01T00:00:00Z" },
        { status: "active", currentPeriodEnd: "2026-07-01T00:00:00Z" },
        null,
      ],
      now,
    );
    expect(ids).toEqual(["basic", "pro", "standard"]);
  });

  it("marks the owned tier, whichever period carries it", () => {
    expect(isCurrentTier(["basic-yearly"], "basic")).toBe(true);
    expect(isCurrentTier(["basic"], "pro")).toBe(false);
    expect(isCurrentTier([], "standard")).toBe(false);
  });
});

describe("pricingAction", () => {
  it("sends signed-out visitors to sign-up, with or without a loaded plan", () => {
    expect(pricingAction({ plan: plan(), signedIn: false, current: false })).toEqual({
      kind: "createAccount",
      href: "/auth/sign-up",
    });
    expect(pricingAction({ plan: null, signedIn: false, current: false })).toEqual({
      kind: "createAccount",
      href: "/auth/sign-up",
    });
  });

  it("sends signed-in visitors to the checkout for the exact plan row", () => {
    expect(
      pricingAction({ plan: plan({ id: "pro-yearly" }), signedIn: true, current: false }),
    ).toEqual({
      kind: "checkout",
      href: "/checkout?plan=pro-yearly",
    });
  });

  it("sends the current tier to billing, and a missing row nowhere", () => {
    expect(pricingAction({ plan: plan(), signedIn: true, current: true })).toEqual({
      kind: "current",
      href: "/billing",
    });
    expect(pricingAction({ plan: null, signedIn: true, current: true })).toEqual({
      kind: "unavailable",
      href: null,
    });
  });
});
