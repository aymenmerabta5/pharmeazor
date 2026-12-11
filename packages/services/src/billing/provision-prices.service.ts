import "server-only";
import type { BillingInterval, BillingProviderName } from "@repo/billing";
import { BILLING_PROVIDER_DEFAULT_CURRENCY } from "@repo/billing";

/**
 * Plans and prices the provisioner works from.
 *
 * The catalog row is the source of truth: the command creates the provider
 * price that matches the amount an operator stored, not the other way around.
 */
export interface ProvisionPlan {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly interval: BillingInterval;
  readonly intervalCount: number;
}

export interface ProvisionPrice {
  readonly planId: string;
  readonly provider: BillingProviderName;
  readonly amountMinor: number;
  readonly currency: string;
  readonly providerPriceId: string | null;
}

/**
 * The provider operations price provisioning needs.
 *
 * A product groups the prices of one plan; a price is what a checkout points
 * at. Every provider exposes both, but not the same way, so the adapters keep
 * the SDK details and this port keeps the policy.
 */
export interface ProvisionProviderPort {
  /**
   * The largest amount the rail can charge, in minor units.
   *
   * A rail with a hard provider-side ceiling reports it here so the
   * provisioner fails before making a call the provider would reject.
   */
  readonly maxAmountMinor?: number;
  findProduct(plan: ProvisionPlan): Promise<string | null>;
  createProduct(plan: ProvisionPlan): Promise<string>;
  createPrice(input: {
    plan: ProvisionPlan;
    productId: string;
    amountMinor: number;
    currency: string;
  }): Promise<string>;
  /**
   * Read a provider price.
   *
   * Returns null when the provider does not know the id, so a stale stored id
   * is replaced instead of failing the whole run. Network and authentication
   * failures still throw: they must not look like a missing price.
   */
  readPrice(providerPriceId: string): Promise<{ amountMinor: number; currency: string } | null>;
}

export interface ProvisionRepositoryPort {
  listPlans(): Promise<ProvisionPlan[]>;
  listPrices(planId: string): Promise<ProvisionPrice[]>;
  storeProviderPriceId(input: {
    planId: string;
    provider: BillingProviderName;
    currency: string;
    providerPriceId: string;
  }): Promise<void>;
}

export interface ProvisionOptions {
  /** When false, every provider call is a read and nothing is written. */
  readonly apply: boolean;
  /** Create a new price even when the current one still matches. */
  readonly force?: boolean;
  readonly provider?: BillingProviderName;
  readonly planId?: string;
  readonly readEnvironment: (name: string) => string | undefined;
  readonly providerPriceEnvironmentName: (provider: BillingProviderName, planId: string) => string;
}

export type ProvisionAction = "unchanged" | "adopt" | "create" | "replace" | "skip" | "failed";

export interface ProvisionOutcome {
  readonly planId: string;
  readonly provider: BillingProviderName;
  readonly currency: string;
  readonly amountMinor: number;
  readonly action: ProvisionAction;
  /** True only when the provider and the catalog were actually changed. */
  readonly applied: boolean;
  readonly providerPriceId: string | null;
  readonly previousProviderPriceId: string | null;
  readonly detail: string | null;
}

export interface ProvisionResult {
  readonly outcomes: readonly ProvisionOutcome[];
  /** True when the run was a dry run (no writes were attempted). */
  readonly dryRun: boolean;
  readonly failed: boolean;
}

function configuredPriceId(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith("REPLACE_WITH")) return null;
  return trimmed;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function matchesCatalogPrice(
  actual: { amountMinor: number; currency: string },
  price: ProvisionPrice,
): boolean {
  return (
    actual.amountMinor === price.amountMinor &&
    actual.currency.toUpperCase() === price.currency.toUpperCase()
  );
}

/**
 * Bring every provider price in line with the stored catalog.
 *
 * Idempotent by construction: a matching provider price is left alone; an id
 * that only exists in the environment is adopted into the price row; a changed
 * amount creates a new provider price and points the row at it. The previous
 * provider price stays active, so an existing subscription keeps the price it
 * bought.
 *
 * A rail that declares a maximum amount rejects a larger catalog price before
 * any provider call, because the provider would otherwise fail with an opaque
 * error (Chargily rejects amounts above 214,748.36 DZD). That is reported as
 * a failed outcome: the catalog is asking for a price the rail cannot charge.
 *
 * `apply: false` performs the same reads and reports the same actions, but it
 * never creates a product or a price and never writes the catalog.
 */
export async function provisionPricesService(
  deps: {
    repository: ProvisionRepositoryPort;
    providers: Partial<Record<BillingProviderName, ProvisionProviderPort>>;
  },
  options: ProvisionOptions,
): Promise<ProvisionResult> {
  const plans = (await deps.repository.listPlans()).filter(
    (plan) => !options.planId || plan.id === options.planId,
  );
  if (options.planId && plans.length === 0) {
    throw new Error(`BILLING_PROVISION_PLAN_NOT_FOUND: ${options.planId}`);
  }

  const outcomes: ProvisionOutcome[] = [];
  const providers = (Object.keys(deps.providers) as BillingProviderName[]).filter(
    (provider) => !options.provider || provider === options.provider,
  );
  if (options.provider && providers.length === 0) {
    throw new Error(`BILLING_PROVISION_PROVIDER_NOT_FOUND: ${options.provider}`);
  }

  for (const provider of providers) {
    const port = deps.providers[provider];
    if (!port) continue;

    for (const plan of plans) {
      const currency = BILLING_PROVIDER_DEFAULT_CURRENCY[provider];
      const prices = await deps.repository.listPrices(plan.id);
      const price = prices.find(
        (candidate) =>
          candidate.provider === provider &&
          candidate.currency.toUpperCase() === currency.toUpperCase(),
      );
      const base = {
        planId: plan.id,
        provider,
        currency,
        amountMinor: price?.amountMinor ?? 0,
      };
      if (!price) {
        outcomes.push({
          ...base,
          action: "skip",
          applied: false,
          providerPriceId: null,
          previousProviderPriceId: null,
          detail: `The catalog has no ${provider} price row for this plan.`,
        });
        continue;
      }

      if (port.maxAmountMinor !== undefined && price.amountMinor > port.maxAmountMinor) {
        outcomes.push({
          ...base,
          action: "failed",
          applied: false,
          providerPriceId: null,
          previousProviderPriceId: null,
          detail:
            `The catalog amount (${price.amountMinor} ${price.currency} minor units) ` +
            `exceeds the ${provider} maximum (${port.maxAmountMinor}). ` +
            "Lower the amount or remove this provider price row.",
        });
        continue;
      }

      const storedPriceId = configuredPriceId(price.providerPriceId);
      const environmentPriceId = configuredPriceId(
        options.readEnvironment(options.providerPriceEnvironmentName(provider, plan.id)),
      );
      const candidate = storedPriceId ?? environmentPriceId;

      let current: { amountMinor: number; currency: string } | null = null;
      if (candidate) {
        try {
          current = await port.readPrice(candidate);
        } catch (error) {
          outcomes.push({
            ...base,
            action: "failed",
            applied: false,
            providerPriceId: candidate,
            previousProviderPriceId: candidate,
            detail: `Could not read ${provider} price ${candidate}: ${describeError(error)}`,
          });
          continue;
        }
      }

      if (candidate && current && matchesCatalogPrice(current, price) && !options.force) {
        if (storedPriceId) {
          outcomes.push({
            ...base,
            action: "unchanged",
            applied: false,
            providerPriceId: candidate,
            previousProviderPriceId: null,
            detail: null,
          });
        } else if (options.apply) {
          try {
            await deps.repository.storeProviderPriceId({
              planId: plan.id,
              provider,
              currency: price.currency,
              providerPriceId: candidate,
            });
            outcomes.push({
              ...base,
              action: "adopt",
              applied: true,
              providerPriceId: candidate,
              previousProviderPriceId: null,
              detail: "Stored the price id configured in the environment.",
            });
          } catch (error) {
            outcomes.push({
              ...base,
              action: "failed",
              applied: false,
              providerPriceId: candidate,
              previousProviderPriceId: null,
              detail: `Could not store the adopted price id: ${describeError(error)}`,
            });
          }
        } else {
          outcomes.push({
            ...base,
            action: "adopt",
            applied: false,
            providerPriceId: candidate,
            previousProviderPriceId: null,
            detail: "The environment price id matches and would be stored.",
          });
        }
        continue;
      }

      const action: ProvisionAction = candidate ? "replace" : "create";
      const previousProviderPriceId = candidate;
      if (!options.apply) {
        let productId: string | null = null;
        try {
          productId = await port.findProduct(plan);
        } catch (error) {
          outcomes.push({
            ...base,
            action: "failed",
            applied: false,
            providerPriceId: null,
            previousProviderPriceId,
            detail: `Could not look up the ${provider} product: ${describeError(error)}`,
          });
          continue;
        }
        outcomes.push({
          ...base,
          action,
          applied: false,
          providerPriceId: null,
          previousProviderPriceId,
          detail: productId
            ? "A provider price would be created under the existing product."
            : "A provider product and price would be created.",
        });
        continue;
      }

      try {
        let productId = await port.findProduct(plan);
        if (!productId) productId = await port.createProduct(plan);
        const providerPriceId = await port.createPrice({
          plan,
          productId,
          amountMinor: price.amountMinor,
          currency: price.currency,
        });
        await deps.repository.storeProviderPriceId({
          planId: plan.id,
          provider,
          currency: price.currency,
          providerPriceId,
        });
        outcomes.push({
          ...base,
          action,
          applied: true,
          providerPriceId,
          previousProviderPriceId,
          detail: null,
        });
      } catch (error) {
        outcomes.push({
          ...base,
          action: "failed",
          applied: false,
          providerPriceId: null,
          previousProviderPriceId,
          detail: `Could not provision the ${provider} price: ${describeError(error)}`,
        });
      }
    }
  }

  return {
    outcomes,
    dryRun: !options.apply,
    failed: outcomes.some((outcome) => outcome.action === "failed"),
  };
}
