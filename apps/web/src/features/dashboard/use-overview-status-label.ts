"use client";

import { useSurfaceTranslations } from "@/lib/translations";

/**
 * Subscription status labels come from the billing catalog, so the overview
 * cannot drift from the wording used on the billing screens.
 */
export function useOverviewStatusLabel(): (status: string) => string {
  const billing = useSurfaceTranslations("billing");
  return (status) => {
    switch (status) {
      case "active":
        return billing("subscriptionStatusActive");
      case "trialing":
        return billing("subscriptionStatusTrialing");
      case "past_due":
        return billing("subscriptionStatusPastDue");
      case "canceled":
        return billing("subscriptionStatusCanceled");
      case "unpaid":
        return billing("subscriptionStatusUnpaid");
      case "incomplete":
        return billing("subscriptionStatusIncomplete");
      case "incomplete_expired":
        return billing("subscriptionStatusIncompleteExpired");
      case "paused":
        return billing("subscriptionStatusPaused");
      case "expired":
        return billing("subscriptionStatusExpired");
      case "on_trial":
        return billing("subscriptionStatusOnTrial");
      case "trial_ended":
        return billing("subscriptionStatusTrialEnded");
      default:
        return billing("subscriptionStatusUnknown");
    }
  };
}
