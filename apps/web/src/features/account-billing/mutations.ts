"use client";
import { createPortalAction } from "@/app/checkout/actions";
import type { CheckoutFailure } from "@/app/checkout/actions";
import { useAuthOwnedMutation } from "@/hooks/use-auth-owned-mutation";
import { orpcClient } from "@/lib/orpc";

export type BillingPortalResult = { url: string } | { failure: CheckoutFailure };

/**
 * Open the Stripe customer portal.
 *
 * The portal URL is created for the signed-in customer on the server, so the
 * browser cannot name another customer or another return page.
 */
export function useOpenBillingPortal() {
  return useAuthOwnedMutation<{ origin: string }, BillingPortalResult>((input) =>
    createPortalAction(input),
  );
}

export interface CreatePaymentLinkInput {
  planId: string;
  name: string;
  afterCompletionMessage?: string;
}

/**
 * Create a Chargily payment link for a plan.
 *
 * The procedure is administrator-only on the server, so the browser only
 * names the plan and the link name; the price is resolved server-side.
 */
export function useCreatePaymentLink() {
  const mutation = useAuthOwnedMutation<CreatePaymentLinkInput, { id: string; url: string }>(
    (input) =>
      orpcClient.billing.createPaymentLink({
        provider: "chargily",
        planId: input.planId,
        name: input.name,
        afterCompletionMessage: input.afterCompletionMessage,
      }),
  );
  return {
    create: mutation.run,
    data: mutation.data,
    error: mutation.error,
    isPending: mutation.isPending,
    reset: mutation.reset,
  };
}
