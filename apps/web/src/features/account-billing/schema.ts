import { z } from "zod";

/** The Chargily payment-link form: a name the customer sees and the plan it sells. */
export function createPaymentLinkSchema(messages: { required: string }) {
  return z.object({
    name: z.string().trim().min(1, messages.required).max(120),
    planId: z.string().min(1, messages.required),
  });
}
