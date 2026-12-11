/**
 * Provision provider prices from the stored billing catalog.
 *
 *   bun run billing:provision
 *   bun run billing:provision -- --provider stripe
 *   bun run billing:provision -- --plan pro --apply
 *
 * The command is a dry run unless `--apply` is passed. A dry run still reads
 * the provider and the catalog, so the report says exactly what would happen:
 * keep the current price, adopt an id configured in the environment, create a
 * missing price, or replace one whose amount no longer matches.
 *
 * Stripe prices are immutable, so a changed amount creates a new price and
 * points the catalog row at it. Chargily behaves the same way: a renewal is a
 * new checkout, never an automatic charge on the old price.
 *
 * Required for the selected rails:
 *   STRIPE_SECRET_KEY
 *   CHARGILY_API_KEY, CHARGILY_MODE
 */
import { pool } from "@repo/database";
import type { BillingInterval, BillingProviderName } from "@repo/billing";
import { BILLING_INTERVALS } from "@repo/billing";
import { createChargilyPriceProvisioner } from "@repo/billing/providers/chargily";
import { createStripePriceProvisioner } from "@repo/billing/providers/stripe";
import {
  billingPlanCatalog,
  billingPlanRepository,
  provisionPricesService,
  type ProvisionPlan,
  type ProvisionProviderPort,
  type ProvisionResult,
} from "@repo/services/billing/server";

interface Options {
  readonly apply: boolean;
  readonly force: boolean;
  readonly provider?: BillingProviderName;
  readonly planId?: string;
  readonly help: boolean;
}

function parseArgs(argv: readonly string[]): Options {
  let apply = false;
  let dryRun = false;
  let force = false;
  let provider: BillingProviderName | undefined;
  let planId: string | undefined;
  let help = false;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--apply") apply = true;
    else if (arg === "--dry-run") dryRun = true;
    else if (arg === "--force") force = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--provider") {
      const value = argv[++index];
      if (value !== "stripe" && value !== "chargily") {
        throw new Error(
          `--provider must be "stripe" or "chargily" (received ${value ?? "nothing"})`,
        );
      }
      provider = value;
    } else if (arg === "--plan" || arg === "-p") {
      const value = argv[++index];
      if (!value) throw new Error("--plan requires a plan id");
      planId = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (apply && dryRun) throw new Error("--apply and --dry-run cannot be combined");
  return { apply: apply && !dryRun, force, provider, planId, help };
}

function helpText(): string {
  return [
    "Provision the provider price for every billing plan.",
    "",
    "Usage:",
    "  bun run billing:provision                      # dry run, both rails",
    "  bun run billing:provision -- --apply           # create/update both rails",
    "  bun run billing:provision -- --provider stripe --apply",
    "  bun run billing:provision -- --plan pro --apply",
    "  bun run billing:provision -- --force --apply   # rotate matching prices too",
    "",
    "A changed catalog amount always creates a new provider price; --force",
    "does the same even when the current provider amount still matches.",
    "",
    "A price above a rail's ceiling (Chargily: 214,748.36 DZD) is reported",
    "as failed and nothing is created for it.",
  ].join("\n");
}

function asProvisionPlan(plan: {
  id: string;
  name: string;
  description: string | null;
  interval: string;
  intervalCount: number;
}): ProvisionPlan {
  if (!BILLING_INTERVALS.includes(plan.interval as BillingInterval)) {
    throw new Error(`BILLING_PLAN_INTERVAL_INVALID: plan ${plan.id} has "${plan.interval}"`);
  }
  return {
    id: plan.id,
    name: plan.name,
    description: plan.description,
    interval: plan.interval as BillingInterval,
    intervalCount: plan.intervalCount,
  };
}

function formatAmount(amountMinor: number, currency: string): string {
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amountMinor / 100);
}

function printResult(result: ProvisionResult, options: Options): void {
  console.log(
    result.dryRun
      ? "Billing price provisioning — DRY RUN (no provider writes)"
      : "Billing price provisioning — APPLY",
  );
  if (!result.dryRun) {
    console.log("Matching prices are left alone; changed amounts get a new provider price.\n");
  }

  for (const outcome of result.outcomes) {
    const price = formatAmount(outcome.amountMinor, outcome.currency);
    const target =
      outcome.action === "unchanged" || outcome.action === "adopt"
        ? `${outcome.providerPriceId ?? "missing"}`
        : outcome.action === "failed"
          ? "—"
          : outcome.providerPriceId
            ? `${outcome.providerPriceId}`
            : "pending";
    console.log(
      `  ${outcome.provider.padEnd(9)} ${outcome.planId.padEnd(16)} ${price.padStart(14)}  ` +
        `${outcome.action.padEnd(9)} ${target}${outcome.detail ? `  — ${outcome.detail}` : ""}`,
    );
  }

  const counts = result.outcomes.reduce<Record<string, number>>((accumulator, outcome) => {
    accumulator[outcome.action] = (accumulator[outcome.action] ?? 0) + 1;
    return accumulator;
  }, {});
  console.log(
    "\nSummary: " +
      ["unchanged", "adopt", "create", "replace", "skip", "failed"]
        .map((action) => `${counts[action] ?? 0} ${action}`)
        .join(", "),
  );

  if (result.dryRun) {
    console.log("Nothing was written. Re-run with --apply to provision these prices.");
  } else if (!options.provider) {
    console.log("Provider prices are stored on their catalog rows.");
  }
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(helpText());
    return;
  }

  const providers: Partial<Record<BillingProviderName, ProvisionProviderPort>> = {};
  if (!options.provider || options.provider === "stripe") {
    providers.stripe = createStripePriceProvisioner();
  }
  if (!options.provider || options.provider === "chargily") {
    providers.chargily = createChargilyPriceProvisioner();
  }

  const repository = {
    async listPlans(): Promise<ProvisionPlan[]> {
      return (await billingPlanCatalog.listPlans()).map(asProvisionPlan);
    },
    listPrices: (planId: string) => billingPlanCatalog.listPrices(planId),
    storeProviderPriceId: (input: {
      planId: string;
      provider: BillingProviderName;
      currency: string;
      providerPriceId: string;
    }) => billingPlanRepository.storeProviderPriceId(input),
  };

  const result = await provisionPricesService(
    { repository, providers },
    {
      apply: options.apply,
      force: options.force,
      provider: options.provider,
      planId: options.planId,
      readEnvironment: (name) => process.env[name],
      providerPriceEnvironmentName: (provider, planId) =>
        `BILLING_${provider.toUpperCase()}_${planId.toUpperCase().replace(/[^A-Z0-9]/g, "_")}_PRICE_ID`,
    },
  );

  printResult(result, options);
  if (result.failed) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await pool.end();
}
