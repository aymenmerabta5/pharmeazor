"use client";
import * as React from "react";
import { useAppForm } from "@/components/ui/form";
import { useAuthOwnedEffect } from "@/hooks/use-auth-owned-effect";
import { useSurfaceTranslations } from "@/lib/translations";
import { useCreatePaymentLink } from "./mutations";
import { createPaymentLinkSchema } from "./schema";
import type { BillingPlan } from "@/lib/billing-catalog";

/**
 * The administrator payment-link workflow.
 *
 * The plan list comes from the server catalog; the form owns the link name
 * and the chosen plan, and a finished creation keeps its URL on screen so
 * the administrator can copy or open the hosted link. The completion message
 * is the rail's own "payment received" notice for the customer.
 */
export function usePaymentLinkForm(plans: readonly BillingPlan[]) {
  const t = useSurfaceTranslations("billing");
  const mutation = useCreatePaymentLink();
  const captureOwner = useAuthOwnedEffect();
  const busy = React.useRef(false);
  const defaultPlanId =
    plans.find((plan) => plan.prices.some((price) => price.provider === "chargily"))?.id ??
    plans[0]?.id ??
    "";
  const form = useAppForm({
    defaultValues: { name: t("defaultLinkName"), planId: defaultPlanId },
    validators: {
      onSubmit: createPaymentLinkSchema({ required: t("paymentLinkRequired") }),
    },
    onSubmit: async ({ value }) => {
      if (busy.current || !value.planId) return;
      const isCurrent = captureOwner();
      if (!isCurrent()) return;
      busy.current = true;
      try {
        const result = await mutation.create({
          planId: value.planId,
          name: value.name.trim(),
          afterCompletionMessage: t("paymentReceived"),
        });
        if (result.status !== "success" || !isCurrent() || !result.isCurrent()) return;
        form.reset({ name: t("defaultLinkName"), planId: value.planId });
      } catch {
        /* Mutation owns the error; the form stays for a retry. */
      } finally {
        busy.current = false;
      }
    },
  });
  return {
    form,
    error: mutation.error ? t("paymentLinkError") : null,
    resultUrl: mutation.data?.url ?? null,
    pending: mutation.isPending,
  };
}

export type PaymentLinkFormState = ReturnType<typeof usePaymentLinkForm>;
