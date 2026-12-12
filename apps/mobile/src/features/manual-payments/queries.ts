import { useQuery } from "@tanstack/react-query";
import { orpc, orpcClient } from "@/lib/orpc";

export const manualSummaryOptions = (enabled: boolean) =>
  orpc.billing.manual.summary.queryOptions({ enabled });
export const manualHistoryOptions = (enabled: boolean) =>
  orpc.billing.manual.list.queryOptions({ enabled });
export function useManualSummaryQuery(enabled: boolean) {
  return useQuery(manualSummaryOptions(enabled));
}
export function useManualHistoryQuery(enabled: boolean) {
  return useQuery(manualHistoryOptions(enabled));
}

export function useManualReviewQueueQuery(enabled: boolean) {
  const options = orpc.billing.manual.reviewQueue.queryOptions({ enabled });
  return useQuery({
    ...options,
    // The review page has no manual refresh control; poll while it is open.
    refetchInterval: enabled ? 30_000 : false,
  });
}

/**
 * One receipt's bytes, fetched only when its preview is opened and never
 * kept in the cache: a receipt is sensitive and each preview reads it fresh.
 */
export function useManualReceiptQuery(id: string, instanceId: string, requested: boolean) {
  return useQuery({
    queryKey: ["manual-receipt", id, instanceId],
    queryFn: () => orpcClient.billing.manual.receipt({ id }),
    enabled: requested,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}
