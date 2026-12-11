import "server-only";
import type Stripe from "stripe";
import { getStripeClient, resolveStripeConfig } from "./client";

/**
 * Price provisioning for the Stripe rail.
 *
 * A product groups the prices of one plan and carries the plan id in metadata,
 * so a later run finds it again instead of creating a duplicate. Prices are
 * immutable in Stripe: a changed amount creates a new price, and the old one
 * stays active for the subscriptions already on it.
 */
export interface StripeProvisionPlan {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly interval: "day" | "week" | "month" | "year";
  readonly intervalCount: number;
}

export interface StripePriceProvisioner {
  readonly maxAmountMinor?: number;
  findProduct(plan: StripeProvisionPlan): Promise<string | null>;
  createProduct(plan: StripeProvisionPlan): Promise<string>;
  createPrice(input: {
    plan: StripeProvisionPlan;
    productId: string;
    amountMinor: number;
    currency: string;
  }): Promise<string>;
  readPrice(providerPriceId: string): Promise<{ amountMinor: number; currency: string } | null>;
}

/** Stripe's standard tax code for software as a service. */
const STRIPE_TAX_CODE = "txcd_10103001";

function isMissingResource(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "resource_missing"
  );
}

async function findStripeProduct(stripe: Stripe, planId: string): Promise<string | null> {
  let startingAfter: string | undefined;
  for (;;) {
    const page = await stripe.products.list({
      limit: 100,
      active: true,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    const match = page.data.find((product) => product.metadata?.planId === planId);
    if (match) return match.id;
    if (!page.has_more || page.data.length === 0) return null;
    startingAfter = page.data[page.data.length - 1]?.id;
  }
}

async function readStripePrice(
  stripe: Stripe,
  providerPriceId: string,
): Promise<{ amountMinor: number; currency: string } | null> {
  try {
    const price = await stripe.prices.retrieve(providerPriceId);
    if (price.unit_amount === null) return null;
    return { amountMinor: price.unit_amount, currency: price.currency.toUpperCase() };
  } catch (error) {
    if (isMissingResource(error)) return null;
    throw error;
  }
}

export function createStripePriceProvisioner(
  config?: Record<string, unknown>,
): StripePriceProvisioner {
  const resolved = resolveStripeConfig(config);
  const stripe = getStripeClient(resolved.secretKey ?? "");

  return {
    maxAmountMinor: 99_999_999,
    findProduct(plan) {
      return findStripeProduct(stripe, plan.id);
    },
    async createProduct(plan) {
      const product = await stripe.products.create({
        name: plan.name,
        ...(plan.description ? { description: plan.description } : {}),
        tax_code: STRIPE_TAX_CODE,
        metadata: { planId: plan.id, app: "pharmeazor" },
      });
      return product.id;
    },
    async createPrice(input) {
      const price = await stripe.prices.create({
        product: input.productId,
        currency: input.currency.toLowerCase(),
        unit_amount: input.amountMinor,
        recurring: {
          interval: input.plan.interval,
          interval_count: input.plan.intervalCount,
        },
        tax_behavior: "exclusive",
        nickname: `${input.plan.name} (${input.currency.toUpperCase()})`,
        metadata: { planId: input.plan.id, app: "pharmeazor" },
      });
      return price.id;
    },
    readPrice(providerPriceId) {
      return readStripePrice(stripe, providerPriceId);
    },
  };
}
