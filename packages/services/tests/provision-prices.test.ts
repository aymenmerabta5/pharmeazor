import { describe, it, expect } from "bun:test";
import { billing } from "@repo/services";

type ProvisionProviderPort = billing.ProvisionProviderPort;
type ProvisionRepositoryPort = billing.ProvisionRepositoryPort;

const PLAN = {
  id: "pro",
  name: "Pro",
  description: "Every capability",
  interval: "month" as const,
  intervalCount: 1,
};

const PRICE = {
  planId: "pro",
  provider: "stripe" as const,
  amountMinor: 10_000,
  currency: "USD",
  providerPriceId: null,
};

function createDeps(
  overrides: {
    provider?: Partial<ProvisionProviderPort>;
    prices?: billing.ProvisionPrice[];
  } = {},
) {
  const writes: Array<{ planId: string; providerPriceId: string }> = [];
  const calls: string[] = [];

  const provider: ProvisionProviderPort = {
    async findProduct() {
      calls.push("findProduct");
      return null;
    },
    async createProduct() {
      calls.push("createProduct");
      return "prod_new";
    },
    async createPrice(input) {
      calls.push("createPrice");
      return `${input.plan.id}_price_new`;
    },
    async readPrice() {
      calls.push("readPrice");
      return null;
    },
    ...overrides.provider,
  };

  const repository: ProvisionRepositoryPort = {
    async listPlans() {
      return [PLAN];
    },
    async listPrices() {
      return overrides.prices ?? [PRICE];
    },
    async storeProviderPriceId(input) {
      writes.push({ planId: input.planId, providerPriceId: input.providerPriceId });
    },
  };

  return {
    deps: {
      repository,
      providers: { stripe: provider },
    },
    writes,
    calls,
  };
}

function options(overrides: Partial<billing.ProvisionOptions> = {}): billing.ProvisionOptions {
  return {
    apply: true,
    readEnvironment: () => undefined,
    providerPriceEnvironmentName: (provider, planId) =>
      `BILLING_${provider.toUpperCase()}_${planId.toUpperCase()}_PRICE_ID`,
    ...overrides,
  };
}

describe("price provisioning", () => {
  it("leaves a matching stored price alone", async () => {
    const { deps, writes } = createDeps({
      prices: [{ ...PRICE, providerPriceId: "price_current" }],
      provider: {
        async readPrice() {
          return { amountMinor: 10_000, currency: "USD" };
        },
      },
    });

    const result = await billing.provisionPricesService(deps, options());

    expect(result.failed).toBe(false);
    expect(result.outcomes[0]?.action).toBe("unchanged");
    expect(writes).toEqual([]);
  });

  it("adopts an environment price id into the catalog", async () => {
    const { deps, writes } = createDeps({
      provider: {
        async readPrice() {
          return { amountMinor: 10_000, currency: "USD" };
        },
      },
    });

    const result = await billing.provisionPricesService(
      deps,
      options({
        readEnvironment: (name) =>
          name === "BILLING_STRIPE_PRO_PRICE_ID" ? "price_from_env" : undefined,
      }),
    );

    expect(result.outcomes[0]?.action).toBe("adopt");
    expect(result.outcomes[0]?.applied).toBe(true);
    expect(writes).toEqual([{ planId: "pro", providerPriceId: "price_from_env" }]);
  });

  it("does not adopt during a dry run", async () => {
    const { deps, writes } = createDeps({
      provider: {
        async readPrice() {
          return { amountMinor: 10_000, currency: "USD" };
        },
      },
    });

    const result = await billing.provisionPricesService(
      deps,
      options({
        apply: false,
        readEnvironment: () => "price_from_env",
      }),
    );

    expect(result.outcomes[0]?.action).toBe("adopt");
    expect(result.outcomes[0]?.applied).toBe(false);
    expect(writes).toEqual([]);
  });

  it("creates a product and a price when the plan has none", async () => {
    const { deps, writes, calls } = createDeps();

    const result = await billing.provisionPricesService(deps, options());

    expect(result.outcomes[0]?.action).toBe("create");
    expect(result.outcomes[0]?.providerPriceId).toBe("pro_price_new");
    expect(calls).toEqual(["findProduct", "createProduct", "createPrice"]);
    expect(writes).toEqual([{ planId: "pro", providerPriceId: "pro_price_new" }]);
  });

  it("replaces a price whose amount no longer matches the catalog", async () => {
    const { deps, writes } = createDeps({
      prices: [{ ...PRICE, providerPriceId: "price_old", amountMinor: 12_000 }],
      provider: {
        async findProduct() {
          return "prod_existing";
        },
        async readPrice() {
          return { amountMinor: 10_000, currency: "USD" };
        },
      },
    });

    const result = await billing.provisionPricesService(deps, options());

    expect(result.outcomes[0]?.action).toBe("replace");
    expect(result.outcomes[0]?.previousProviderPriceId).toBe("price_old");
    expect(result.outcomes[0]?.providerPriceId).toBe("pro_price_new");
    expect(writes).toEqual([{ planId: "pro", providerPriceId: "pro_price_new" }]);
  });

  it("creates nothing in a dry run", async () => {
    const { deps, writes, calls } = createDeps();

    const result = await billing.provisionPricesService(deps, options({ apply: false }));

    expect(result.dryRun).toBe(true);
    expect(result.outcomes[0]?.action).toBe("create");
    expect(result.outcomes[0]?.applied).toBe(false);
    expect(writes).toEqual([]);
    expect(calls).toEqual(["findProduct"]);
  });

  it("fails without writing when the provider price cannot be read", async () => {
    const { deps, writes } = createDeps({
      prices: [{ ...PRICE, providerPriceId: "price_current" }],
      provider: {
        async readPrice() {
          throw new Error("network down");
        },
      },
    });

    const result = await billing.provisionPricesService(deps, options());

    expect(result.failed).toBe(true);
    expect(result.outcomes[0]?.action).toBe("failed");
    expect(writes).toEqual([]);
  });

  it("fails before calling the provider when the amount exceeds the rail maximum", async () => {
    const { deps, writes, calls } = createDeps({
      provider: {
        maxAmountMinor: 10_000,
      },
      prices: [{ ...PRICE, amountMinor: 10_001 }],
    });

    const result = await billing.provisionPricesService(deps, options());

    expect(result.failed).toBe(true);
    expect(result.outcomes[0]?.action).toBe("failed");
    expect(result.outcomes[0]?.detail).toContain("exceeds the stripe maximum");
    expect(calls).toEqual([]);
    expect(writes).toEqual([]);
  });

  it("skips a provider that has no catalog row", async () => {
    const { deps } = createDeps({ prices: [] });

    const result = await billing.provisionPricesService(deps, options());

    expect(result.failed).toBe(false);
    expect(result.outcomes[0]?.action).toBe("skip");
  });
});
