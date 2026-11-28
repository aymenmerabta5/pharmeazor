"use client";

import type * as React from "react";
import type { AgentQuotaSnapshot } from "@repo/contracts";
import { useAgentQuota } from "./use-agent-quota";
import { QuotaView } from "./components/quota-view";

/** Composition: the signed-in account's assistant limits in account settings. */
export function QuotaCard({
  snapshot,
}: {
  snapshot: AgentQuotaSnapshot | null;
}): React.JSX.Element {
  const state = useAgentQuota(snapshot);
  return <QuotaView state={state} />;
}
