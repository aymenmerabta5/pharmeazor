import * as React from "react";
import { ManualReceiptPreview } from "./receipt-preview";
import { ManualReviewRowView } from "./components/review-row";
import type { ManualPayment } from "./types";
import { usePaymentReview } from "./use-payment-review";

/** One review-queue row: its review workflow composed into the row view. */
export function ManualReviewRow({ item }: { item: ManualPayment }): React.JSX.Element {
  const state = usePaymentReview(item.id);
  return (
    <ManualReviewRowView
      item={item}
      state={state}
      receipt={<ManualReceiptPreview id={item.id} />}
    />
  );
}
