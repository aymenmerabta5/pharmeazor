import { z } from "zod";
import { manualAmountMinor, manualReceiptAllowed, type ManualReceiptAsset } from "./model";

export function createManualPaymentSchema(messages: { amount: string; receipt: string }) {
  return z.object({
    amount: z
      .string()
      .trim()
      .refine((value) => manualAmountMinor(value) !== null, messages.amount),
    method: z.string().min(1),
    reference: z.string().trim().max(160),
    receipt: z.custom<ManualReceiptAsset | null>(
      (value) =>
        value !== null &&
        typeof value === "object" &&
        manualReceiptAllowed(value as ManualReceiptAsset),
      messages.receipt,
    ),
  });
}

export function createManualReviewSchema(
  decision: "approved" | "rejected" | null,
  reasonRequired: string,
) {
  return z.object({
    reason: z
      .string()
      .trim()
      .max(500)
      .refine((value) => decision !== "rejected" || value.length > 0, reasonRequired),
  });
}
