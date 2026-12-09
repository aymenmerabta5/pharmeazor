import { useQuery } from "@tanstack/react-query";
import { useMeQuery } from "@/hooks/use-me";
import { orpc } from "@/lib/orpc";
export function useBillingIdentityQuery(enabled: boolean) {
  return useMeQuery(enabled);
}
export function useBillingSnapshotQuery(enabled: boolean) {
  return useQuery(orpc.billing.subscriptions.queryOptions({ enabled }));
}
