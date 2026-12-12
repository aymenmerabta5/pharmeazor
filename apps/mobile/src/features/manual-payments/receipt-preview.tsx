import * as React from "react";
import { ManualReceiptView } from "./components/receipt-preview";
import { useReceiptPreview } from "./use-receipt-preview";

/** A receipt fetched on demand, with its image or PDF handling. */
export function ManualReceiptPreview({ id }: { id: string }): React.JSX.Element {
  const state = useReceiptPreview(id);
  return <ManualReceiptView state={state} />;
}
