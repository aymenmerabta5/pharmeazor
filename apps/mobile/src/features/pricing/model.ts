/**
 * Pricing surface model: the billed catalog as the phone renders it.
 *
 * The rules mirror the web catalog in `apps/web/src/lib/billing-catalog.ts`
 * and `apps/web/src/lib/billing-money.ts`: the server sends plain JSON
 * records, every value is checked before a card uses it, and the period comes
 * from the plan row rather than its id. This module is pure — no React, no
 * network — so the grouping, the headline price, and the card action can be
 * unit tested without a screen.
 */
import type { NamespaceTranslationKey } from "@/lib/i18n";

/** The period switch the pricing page shows. */
export type PricingInterval = "monthly" | "yearly";

/** The tiers a plan belongs to, independent of the period it is sold for. */
export const BILLING_TIERS = ["basic", "standard", "pro"] as const;
export type BillingTier = (typeof BILLING_TIERS)[number];

/** The copy keys a tier card reads. */
export type PricingCopyKey = NamespaceTranslationKey<"pricing">;

export const TIER_NAMES: Readonly<Record<BillingTier, PricingCopyKey>> = {
  basic: "tierBasicName",
  standard: "tierStandardName",
  pro: "tierProName",
};

export const TIER_DESCRIPTIONS: Readonly<Record<BillingTier, PricingCopyKey>> = {
  basic: "tierBasicDescription",
  standard: "tierStandardDescription",
  pro: "tierProDescription",
};

export const TIER_FEATURES: Readonly<Record<BillingTier, readonly PricingCopyKey[]>> = {
  basic: ["tierBasicFeature1", "tierBasicFeature2", "tierBasicFeature3", "tierBasicFeature4"],
  standard: [
    "tierStandardFeature1",
    "tierStandardFeature2",
    "tierStandardFeature3",
    "tierStandardFeature4",
  ],
  pro: ["tierProFeature1", "tierProFeature2", "tierProFeature3", "tierProFeature4"],
};

/** The rails this application can charge. Manual settles by transfer. */
export type PricingRail = "stripe" | "chargily" | "manual";

export interface PricingPlanPrice {
  provider: PricingRail;
  /** Price in the minor units of `currency`. */
  amountMinor: number;
  currency: string;
  /** True when the rail has the key and the provider price it needs. */
  configured: boolean;
}

export interface PricingCatalogPlan {
  id: string;
  name: string;
  description: string | null;
  tier: number;
  interval: string | null;
  intervalCount: number;
  prices: PricingPlanPrice[];
}

/** One tier on the page, with the plan row for each period it is sold for. */
export interface BillingTierOffering {
  tier: BillingTier;
  monthly: PricingCatalogPlan | null;
  yearly: PricingCatalogPlan | null;
}

/** What a card's call to action does. */
export type PricingCtaKind = "current" | "checkout" | "createAccount" | "unavailable";

/**
 * One card as it is rendered.
 *
 * `planId` is null when the catalog sells no plan of this tier for the chosen
 * period; the card then says so instead of inventing a price.
 */
export interface PricingCard {
  tier: BillingTier;
  planId: string | null;
  name: string;
  description: string;
  /** The formatted price, empty when the tier has no plan for the period. */
  price: string;
  period: string;
  features: { key: string; label: string }[];
  cta: string;
  ctaKind: PricingCtaKind;
  /** Null when the card cannot be acted on. */
  href: string | null;
  popular: boolean;
  current: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function railName(value: unknown): PricingRail | null {
  return value === "stripe" || value === "chargily" || value === "manual" ? value : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function toPricingPrice(value: unknown): PricingPlanPrice | null {
  if (!isRecord(value)) return null;
  const provider = railName(value.provider);
  if (
    !provider ||
    typeof value.amountMinor !== "number" ||
    !Number.isSafeInteger(value.amountMinor) ||
    value.amountMinor < 0 ||
    typeof value.currency !== "string" ||
    value.currency.length !== 3
  ) {
    return null;
  }
  return {
    provider,
    amountMinor: value.amountMinor,
    currency: value.currency.toUpperCase(),
    configured: value.configured === true,
  };
}

function toPricingPlan(value: unknown): PricingCatalogPlan | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === "string" ? value.id : null;
  if (!id || typeof value.name !== "string" || value.name.length === 0) return null;
  const prices = Array.isArray(value.prices)
    ? value.prices.flatMap((entry) => {
        const price = toPricingPrice(entry);
        return price ? [price] : [];
      })
    : [];
  return {
    id,
    name: value.name,
    description: stringOrNull(value.description),
    tier: typeof value.tier === "number" && Number.isSafeInteger(value.tier) ? value.tier : 0,
    interval: stringOrNull(value.interval),
    intervalCount:
      typeof value.intervalCount === "number" && Number.isSafeInteger(value.intervalCount)
        ? Math.max(1, value.intervalCount)
        : 1,
    prices,
  };
}

/** Read the sellable catalog, dropping rows a screen cannot render. */
export function normalizePricingPlans(value: unknown): PricingCatalogPlan[] {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((entry) => {
      const plan = toPricingPlan(entry);
      return plan ? [plan] : [];
    })
    .sort((left, right) => left.tier - right.tier || left.id.localeCompare(right.id));
}

/**
 * The tier a plan belongs to.
 *
 * The catalog sells each tier twice, once monthly and once yearly, and the
 * yearly row carries a `-yearly` suffix. A plan an operator added under
 * another id is not a tier this page knows, so it is left out rather than
 * guessed at.
 */
export function billingTierOf(planId: string): BillingTier | null {
  const tier = planId.endsWith("-yearly") ? planId.slice(0, -"-yearly".length) : planId;
  return (BILLING_TIERS as readonly string[]).includes(tier) ? (tier as BillingTier) : null;
}

/** True when the plan is the yearly row of its tier. */
export function isYearlyPlan(plan: Pick<PricingCatalogPlan, "interval">): boolean {
  return plan.interval === "year";
}

/**
 * Group the catalog into the three tiers the page sells.
 *
 * The period comes from the plan row, not from its id, so the grouping still
 * works if an operator edits the catalog and keeps the ids.
 */
export function billingTierOfferings(plans: readonly PricingCatalogPlan[]): BillingTierOffering[] {
  const byTier = new Map<BillingTier, BillingTierOffering>();
  for (const tier of BILLING_TIERS) byTier.set(tier, { tier, monthly: null, yearly: null });
  for (const plan of plans) {
    const tier = billingTierOf(plan.id);
    if (!tier) continue;
    const offering = byTier.get(tier);
    if (!offering) continue;
    if (plan.interval === "year") offering.yearly ??= plan;
    else if (plan.interval === "month") offering.monthly ??= plan;
  }
  return BILLING_TIERS.flatMap((tier) => {
    const offering = byTier.get(tier);
    return offering ? [offering] : [];
  });
}

/**
 * The price shown before a rail is chosen.
 *
 * Algerian customers pay in DZD, so the manual price is the reference amount.
 * The card rails quote their own price beside it when they differ.
 */
export function headlinePrice(plan: PricingCatalogPlan): PricingPlanPrice | null {
  return plan.prices.find((price) => price.provider === "manual") ?? plan.prices[0] ?? null;
}

/**
 * The plan ids a signed-in user already owns a live subscription for.
 *
 * The stored status is written when a payment lands and is not rewritten when
 * the period ends, so a live status whose period has run out does not count.
 */
export function liveCurrentPlanIds(value: unknown, now = Date.now()): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    if (typeof entry.planId !== "string" || entry.planId.length === 0) return [];
    if (entry.status !== "active" && entry.status !== "trialing" && entry.status !== "on_trial") {
      return [];
    }
    const end =
      typeof entry.currentPeriodEnd === "string" ? Date.parse(entry.currentPeriodEnd) : NaN;
    return Number.isFinite(end) && end > now ? [entry.planId] : [];
  });
}

/** True when one of the owned plans belongs to this tier. */
export function isCurrentTier(currentPlanIds: readonly string[], tier: BillingTier): boolean {
  return currentPlanIds.some((id) => billingTierOf(id) === tier);
}

/**
 * What a card's call to action does, and where it goes.
 *
 * A signed-out visitor goes to sign-up — the phone has no public catalog
 * read, so the card never promises a price it did not load. A signed-in
 * visitor goes to the checkout for the exact plan row shown; the current
 * tier goes to billing, where the plan is managed.
 */
export function pricingAction({
  plan,
  signedIn,
  current,
}: {
  plan: PricingCatalogPlan | null;
  signedIn: boolean;
  current: boolean;
}): { kind: PricingCtaKind; href: string | null } {
  if (!signedIn) return { kind: "createAccount", href: "/auth/sign-up" };
  if (!plan) return { kind: "unavailable", href: null };
  if (current) return { kind: "current", href: "/billing" };
  return { kind: "checkout", href: `/checkout?plan=${encodeURIComponent(plan.id)}` };
}

// Numeric minor units from SIX ISO 4217 List One, published 2026-01-01.
// Kept beside the formatter so a price renders the same on every agent.
const PRICING_ISO_CURRENCIES = new Set(
  "AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BOV BRL BSD BTN BWP BYN BZD CAD CDF CHE CHF CHW CLF CLP CNY COP COU CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MXV MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD USN UYI UYU UYW UZS VED VES VND VUV WST XAD XAF XCD XCG XOF XPF YER ZAR ZMW ZWG".split(
    " ",
  ),
);
const PRICING_ISO_ZERO_DIGITS = new Set(
  "BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX UYI VND VUV XAF XOF XPF".split(" "),
);
const PRICING_ISO_THREE_DIGITS = new Set("BHD IQD JOD KWD LYD OMR TND".split(" "));
const PRICING_ISO_FOUR_DIGITS = new Set(["CLF", "UYW"]);

/**
 * Format a catalog price.
 *
 * The price is stored in the minor units of its currency, so the exponent of
 * the currency decides how many decimals the amount carries.
 */
export function formatPricingPrice(amountMinor: number, currency: string, locale = "en"): string {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) return "—";
  const code = currency.toUpperCase();
  if (!PRICING_ISO_CURRENCIES.has(code)) return "—";
  const exponent = PRICING_ISO_ZERO_DIGITS.has(code)
    ? 0
    : PRICING_ISO_THREE_DIGITS.has(code)
      ? 3
      : PRICING_ISO_FOUR_DIGITS.has(code)
        ? 4
        : 2;
  try {
    const format = new Intl.NumberFormat(locale, {
      style: "currency",
      currency: code,
      currencyDisplay: "code",
      minimumFractionDigits: exponent,
      maximumFractionDigits: exponent,
    });
    return format.format(amountMinor / 10 ** exponent);
  } catch {
    return "—";
  }
}
