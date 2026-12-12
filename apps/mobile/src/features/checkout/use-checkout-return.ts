import * as React from "react";
import type { CheckoutReturn } from "./model";

/**
 * Refreshes the checkout reads once per provider-return outcome.
 *
 * A provider return means the billing snapshot is stale: refresh it once per
 * outcome so the confirmation reflects the settled state. The returned
 * callback always calls the latest refresh, so a settled attempt can reuse it
 * without tracking the reads' identity across renders.
 */
export function useCheckoutReturnRefresh(refresh: () => void, outcome: CheckoutReturn): () => void {
  const refreshRef = React.useRef(refresh);
  React.useEffect(() => {
    refreshRef.current = refresh;
  });
  const outcomeKey = outcome
    ? `${outcome.kind}:${outcome.kind === "success" ? outcome.byBalance : ""}`
    : null;
  React.useEffect(() => {
    if (outcomeKey) refreshRef.current();
  }, [outcomeKey]);
  return React.useCallback(() => refreshRef.current(), []);
}
