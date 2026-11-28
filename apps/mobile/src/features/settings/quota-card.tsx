import * as React from "react";
import { useAgentQuota } from "./use-agent-quota";
import { QuotaView } from "./components/quota-view";

/** Composition: the signed-in account's assistant limits in account settings. */
export function QuotaCard(): React.JSX.Element {
  const state = useAgentQuota();
  return <QuotaView state={state} />;
}
