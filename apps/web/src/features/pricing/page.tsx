import type * as React from "react";
import type { BillingPlan } from "@/lib/billing-catalog";
import { getSurfaceTranslations } from "@/lib/translations.server";
import { PricingHeaderConnected } from "./pricing-header-connected";
import { PricingPlans } from "./pricing-plans";

/**
 * Pricing shell: the billed tiers with a monthly/yearly toggle.
 *
 * The copy is rendered on the server and only the interval control, the plan
 * cards and the header's account controls are client components.
 */
export async function PricingPage({
  plans,
  signedIn,
  currentPlanIds,
}: {
  plans: readonly BillingPlan[];
  signedIn: boolean;
  currentPlanIds: readonly string[];
}): Promise<React.JSX.Element> {
  const t = await getSurfaceTranslations("pricing");

  return (
    <div className="ph-surface">
      <PricingHeaderConnected />

      <main className="ph-pricing-main">
        <span className="ph-pricing-eyebrow">{t("eyebrow")}</span>
        <h1 className="ph-pricing-title">{t("title")}</h1>
        <p className="ph-pricing-description">{t("description")}</p>

        <PricingPlans plans={plans} signedIn={signedIn} currentPlanIds={currentPlanIds} />
      </main>

      <footer className="ph-pricing-footer">
        <p>{t("disclaimer")}</p>
      </footer>
    </div>
  );
}
