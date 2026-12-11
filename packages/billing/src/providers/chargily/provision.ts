import "server-only";
import { CHARGILY_LIST_PAGE_SIZE, getChargilyClient, type ChargilyProviderConfig } from "./client";

/**
 * Price provisioning for the Chargily rail.
 *
 * Chargily has no recurring prices: a price is one amount for one product, and
 * a renewal is a new customer-authorized checkout. A changed amount therefore
 * creates a new price that later checkouts point at.
 */
export interface ChargilyProvisionPlan {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
}

export interface ChargilyPriceProvisioner {
  readonly maxAmountMinor?: number;
  findProduct(plan: ChargilyProvisionPlan): Promise<string | null>;
  createProduct(plan: ChargilyProvisionPlan): Promise<string>;
  createPrice(input: {
    plan: ChargilyProvisionPlan;
    productId: string;
    amountMinor: number;
    currency: string;
  }): Promise<string>;
  readPrice(providerPriceId: string): Promise<{ amountMinor: number; currency: string } | null>;
}

function isMissingResource(error: unknown): boolean {
  return error instanceof Error && /status 404|not found/i.test(error.message);
}

async function findChargilyProduct(
  planId: string,
  config?: ChargilyProviderConfig | Record<string, unknown>,
): Promise<string | null> {
  const client = getChargilyClient(config);
  const products = await client.listProducts(CHARGILY_LIST_PAGE_SIZE);
  const match = products.data.find(
    (product) => product.metadata?.planId === planId || product.metadata?.plan === planId,
  );
  return match?.id ?? null;
}

async function readChargilyPrice(
  providerPriceId: string,
  config?: ChargilyProviderConfig | Record<string, unknown>,
): Promise<{ amountMinor: number; currency: string } | null> {
  try {
    const price = await getChargilyClient(config).getPrice(providerPriceId);
    if (typeof price.amount !== "number") return null;
    return { amountMinor: price.amount, currency: price.currency.toUpperCase() };
  } catch (error) {
    if (isMissingResource(error)) return null;
    throw error;
  }
}

export function createChargilyPriceProvisioner(
  config?: ChargilyProviderConfig | Record<string, unknown>,
): ChargilyPriceProvisioner {
  return {
    // Chargily stores the amount in a signed 32-bit minor-unit field:
    // 21,474,836 minor units (214,748.36 DZD) is the largest charge it accepts.
    // A higher price is rejected with a 500.
    maxAmountMinor: 21_474_836,
    findProduct(plan) {
      return findChargilyProduct(plan.id, config);
    },
    async createProduct(plan) {
      const client = getChargilyClient(config);
      const product = await client.createProduct({
        name: plan.name,
        ...(plan.description ? { description: plan.description } : {}),
        metadata: { planId: plan.id, app: "pharmeazor" },
      });
      return product.id;
    },
    async createPrice(input) {
      const client = getChargilyClient(config);
      const price = await client.createPrice({
        amount: input.amountMinor,
        currency: input.currency.toLowerCase(),
        product_id: input.productId,
        metadata: { planId: input.plan.id, app: "pharmeazor" },
      });
      return price.id;
    },
    readPrice(providerPriceId) {
      return readChargilyPrice(providerPriceId, config);
    },
  };
}
