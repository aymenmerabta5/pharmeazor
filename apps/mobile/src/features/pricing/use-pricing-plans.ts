import * as React from "react";
import { useAuth } from "@/hooks/use-auth";
import { usePlatformI18n, useTranslations } from "@/lib/i18n";
import {
  TIER_DESCRIPTIONS,
  TIER_FEATURES,
  TIER_NAMES,
  billingTierOfferings,
  formatPricingPrice,
  headlinePrice,
  isCurrentTier,
  liveCurrentPlanIds,
  normalizePricingPlans,
  pricingAction,
  type PricingCard,
  type PricingInterval,
} from "./model";
import { usePricingSnapshotQuery, usePublicPricingPlansQuery } from "./queries";

/**
 * Pricing workflow.
 *
 * The page reads the same catalog the checkout charges from, so a card can
 * never advertise a plan or a price the checkout would then refuse. The
 * interval only selects which row of a tier is shown; the tier itself owns
 * the copy. Signed-in visitors read the snapshot (it also carries their
 * live plan); signed-out visitors read the public catalog route and get
 * the same tier cards with prices, with the sign-up action.
 */
export function usePricingPlans() {
  const pricing = useTranslations("pricing");
  const billing = useTranslations("billing");
  const locale = usePlatformI18n().locale;
  const { isAuthenticated } = useAuth();
  const snapshot = usePricingSnapshotQuery(isAuthenticated);
  const publicCatalog = usePublicPricingPlansQuery(!isAuthenticated);
  const [interval, setInterval] = React.useState<PricingInterval>("monthly");

  const plans = React.useMemo(
    () =>
      normalizePricingPlans(
        isAuthenticated ? (snapshot.data?.plans ?? []) : (publicCatalog.data?.plans ?? []),
      ),
    [isAuthenticated, snapshot.data, publicCatalog.data],
  );
  const currentPlanIds = React.useMemo(
    () => liveCurrentPlanIds(snapshot.data?.subscriptions ?? []),
    [snapshot.data],
  );

  const cards: PricingCard[] = billingTierOfferings(plans).map((offering) => {
    const plan = interval === "yearly" ? offering.yearly : offering.monthly;
    const price = plan ? headlinePrice(plan) : null;
    const current = isAuthenticated && isCurrentTier(currentPlanIds, offering.tier);
    const action = pricingAction({ plan, signedIn: isAuthenticated, current });
    return {
      tier: offering.tier,
      planId: plan?.id ?? null,
      name: pricing(TIER_NAMES[offering.tier]),
      description: pricing(TIER_DESCRIPTIONS[offering.tier]),
      price: price ? formatPricingPrice(price.amountMinor, price.currency, locale) : "",
      period: plan ? (interval === "yearly" ? pricing("perYear") : pricing("perMonth")) : "",
      features: TIER_FEATURES[offering.tier].map((key) => ({ key, label: pricing(key) })),
      cta:
        action.kind === "current"
          ? billing("managePlan")
          : action.kind === "unavailable"
            ? pricing("unavailable")
            : action.kind === "checkout"
              ? pricing("choosePlan")
              : pricing("createAccount"),
      ctaKind: action.kind,
      href: action.href,
      popular: offering.tier === "standard",
      current,
    };
  });

  return {
    interval,
    selectInterval: setInterval,
    cards,
    signedIn: isAuthenticated,
    isPending: isAuthenticated ? snapshot.isPending : publicCatalog.isPending,
    readError: isAuthenticated ? snapshot.error : publicCatalog.error,
  };
}
