import type { useManualPaymentForm } from "./use-manual-payment-form";
import type { usePaymentReview } from "./use-payment-review";
import type { useReceiptPreview } from "./use-receipt-preview";

export interface ManualSummary {
  readonly enabled: boolean;
  readonly currency: "DZD";
  readonly balanceMinor: number;
  readonly receiverInstructions: string;
  readonly allowedMethods: readonly string[];
  readonly canReview: boolean;
}

export interface ManualPayment {
  readonly id: string;
  readonly ownerId: string;
  readonly ownerEmail: string | null;
  /** Null for a wallet top-up; a legacy payment keeps the plan it bought. */
  readonly planId: string | null;
  readonly amountMinor: number;
  readonly currency: "DZD";
  readonly status: "pending" | "approved" | "rejected";
  readonly method: string;
  readonly reference: string | null;
  readonly createdAt: string;
  readonly reviewedAt: string | null;
  readonly reviewerId: string | null;
  readonly reason: string | null;
}

export interface ManualPaymentCopy {
  readonly title: string;
  readonly description: string;
  readonly readFailed: string;
  readonly loading: string;
  readonly balance: string;
  readonly balanceHelp: string;
  readonly unavailable: string;
  readonly amount: string;
  readonly amountHelp: string;
  readonly amountInvalid: string;
  readonly amountPlaceholder: string;
  readonly method: string;
  readonly reference: string;
  readonly receipt: string;
  readonly receiptHelp: string;
  readonly receiptInvalid: string;
  readonly removeReceipt: string;
  readonly submit: string;
  readonly submitting: string;
  readonly submitted: string;
  readonly submitFailed: string;
  readonly history: string;
  readonly empty: string;
  readonly approved: string;
  readonly rejected: string;
  readonly pending: string;
  readonly pendingTopup: (amount: string) => string;
  readonly reviewNote: string;
  readonly refresh: string;
}

export type ManualPaymentFormState = ReturnType<typeof useManualPaymentForm>;
export type PaymentReviewState = ReturnType<typeof usePaymentReview>;
export type ReceiptPreviewState = ReturnType<typeof useReceiptPreview>;
